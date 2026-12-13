import os

import httpx
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.auth import attempts
from app.core.accounts import restore, workspaces
from app.core.workspace import using
from app.execution.paper_engine import PaperExecutionEngine
from app.models.domain import Order, OrderSide, OrderType
from app.main import app
from app.models import database


async def test_private_accounts_survive_restart(tmp_path, monkeypatch):
    # Optional dedicated empty PostgreSQL database exercises the production dialect.
    url = os.environ.get("NQ_TEST_DATABASE_URL") or f"sqlite+aiosqlite:///{tmp_path}/catalog.db"
    engine = create_async_engine(url)
    monkeypatch.setattr(database, "engine", engine)
    monkeypatch.setattr(database, "CatalogSession", async_sessionmaker(engine, expire_on_commit=False))
    attempts.clear()
    workspaces.clear()
    await restore()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="https://desk.test") as a, httpx.AsyncClient(
        transport=transport, base_url="https://desk.test") as b:
        alice = {"username": "Alice", "password": "distinct-account-password"}
        assert (await a.get("/api/v1/settings")).status_code == 401
        assert (await a.post("/auth/signup", json=alice, headers={"origin": "https://other.test"})).status_code == 403
        new = await a.post("/auth/signup", json=alice)
        assert new.status_code == 201 and "HttpOnly" in new.headers["set-cookie"]
        assert (await b.post("/auth/signup", json=alice)).status_code == 409
        assert (await b.post("/auth/signup", json={**alice, "username": "Bob"})).status_code == 201
        assert (await a.get("/api/v1/summary")).json()["available_cash"] == 500000
        assert (await a.post("/api/v1/capital/deposit", json={"amount":1000})).is_success
        assert (await a.post("/api/v1/engine/pause")).is_success
        assert not (await b.get("/api/v1/engine/status")).json()["entries_paused"]
        assert (await b.get("/api/v1/ledger")).json() == []
        assert (await b.get("/api/v1/summary")).json()["available_cash"] == 500000
        workspaces.clear()
        await restore()
        assert (await a.get("/api/v1/engine/status")).json()["entries_paused"]
        cookie = a.cookies.get("nq_session")
        assert (await a.delete("/auth/session")).is_success
        assert (await a.get("/api/v1/settings", headers={"cookie": "nq_session="+cookie})).status_code == 401
        assert (await a.post("/auth/session", json={**alice,"password":"wrong"})).status_code == 401
        assert (await a.post("/auth/session", json=alice)).is_success
        assert (await a.get("/api/v1/summary")).json()["available_cash"] == 501000
        # Execute a priced order in A's actual engine session and exercise both dashboards.
        a_id = (await a.get("/auth/session")).json()["username"]
        from sqlalchemy import select
        from app.core.accounts import User
        async with database.CatalogSession() as catalog:
            workspace = workspaces[await catalog.scalar(select(User.id).where(User.username == a_id))]
        with using(workspace):
            async with workspace.sessions() as db:
                pos, _ = await PaperExecutionEngine(db).execute_entry_order(
                    Order(instrument="NIFTY_2026-12-31_26000_CE", side=OrderSide.BUY,
                          order_type=OrderType.MARKET, price=101, quantity=25),
                    100, 101, 90, 140, "NIFTY")
        assert (await a.get("/api/v1/positions/active")).json()[0]["id"] == pos.id
        assert (await b.get("/api/v1/positions/active")).json() == []
        assert (await b.get("/api/v1/orders")).json() == []
        assert (await b.post(f"/api/v1/positions/{pos.id}/exit", json={})).status_code == 404
    workspaces.clear()
    await engine.dispose()

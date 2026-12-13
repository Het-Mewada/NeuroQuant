import asyncio
from dataclasses import dataclass, field
from pathlib import Path
from uuid import UUID

from sqlalchemy import Column, DateTime, ForeignKey, String, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import declarative_base
from sqlalchemy.pool import NullPool
from sqlalchemy.schema import CreateSchema

from app.core.config import server_settings, Settings
from app.core.engine_state import EngineRuntimeState
from app.core.workspace import using
from app.decision.calibration import ProbabilityCalibrator
from app.memory.vector_store import VectorMemoryStore
from app.models import database
from app.models.database import Base, AccountDB

Catalog = declarative_base()


class User(Catalog):
    __tablename__ = "nq_users"
    id = Column(String(32), primary_key=True)
    username = Column(String(64), nullable=False, unique=True)
    password_hash = Column(String(200), nullable=False)


class LoginSession(Catalog):
    __tablename__ = "nq_sessions"
    digest = Column(String(64), primary_key=True)
    user_id = Column(String(32), ForeignKey("nq_users.id"), nullable=False, index=True)
    expires = Column(DateTime, nullable=False, index=True)


@dataclass
class Workspace:
    id: str
    sessions: async_sessionmaker
    settings: Settings
    state: EngineRuntimeState = field(default_factory=EngineRuntimeState)
    memory: VectorMemoryStore = field(default_factory=VectorMemoryStore)
    calibrator: ProbabilityCalibrator = field(default_factory=ProbabilityCalibrator)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    managed_symbols: set = field(default_factory=set)
    last_snapshot: object = None


workspaces = {}


def bind_workspace(user_id):
    # Only canonical server-generated UUIDs can become schema or file names.
    name = "nq_" + UUID(hex=user_id).hex
    engine = database.engine
    if engine.dialect.name == "postgresql":
        bind = engine.execution_options(schema_translate_map={None: name})
    else:
        parent = Path(engine.url.database).resolve().parent / "nq-workspaces"
        parent.mkdir(parents=True, exist_ok=True)
        bind = create_async_engine(engine.url.set(database=str(parent / (name + ".db"))), poolclass=NullPool)
    config = server_settings.model_copy(update={
        "INITIAL_VIRTUAL_CAPITAL": 500000.0, "TELEGRAM_ENABLED": False,
        "TELEGRAM_BOT_TOKEN": "", "TELEGRAM_CHAT_ID": "", "RESEARCH_RECORDING_DIR": str(Path(server_settings.RESEARCH_RECORDING_DIR) / name) if server_settings.RESEARCH_RECORDING_DIR else "",
    })
    return Workspace(user_id, async_sessionmaker(bind, expire_on_commit=False), config)


async def provision(workspace, catalog):
    bind = workspace.sessions.kw["bind"]
    async def create(conn):
        await conn.run_sync(Base.metadata.create_all)
        await conn.execute(AccountDB.__table__.insert().values(id="default_user", total_equity=500000,
                           available_cash=500000, reserved_margin=0, currency="INR"))
    if bind.dialect.name == "postgresql":
        conn = await catalog.connection()
        name = "nq_" + workspace.id
        await conn.execute(CreateSchema(name))
        await conn.execution_options(schema_translate_map={None: name})
        try:
            await create(conn)
        finally:
            await conn.execution_options(schema_translate_map=None)
    else:
        async with bind.begin() as conn:
            await create(conn)


async def restore():
    from app.main import hydrate_runtime_state
    async with database.engine.begin() as conn:
        await conn.run_sync(Catalog.metadata.create_all)
    async with database.CatalogSession() as session:
        ids = list(await session.scalars(select(User.id)))
    for user_id in ids:
        workspace = bind_workspace(user_id)
        with using(workspace):
            # Fail visibly if a provisioned workspace is missing.
            async with workspace.sessions() as session:
                if await session.get(AccountDB, "default_user") is None:
                    raise RuntimeError("Missing provisioned trading account")
            await hydrate_runtime_state()
        workspaces[user_id] = workspace

import asyncio
import hashlib
import hmac
import os
import secrets
import time
from datetime import timedelta
from uuid import uuid4
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from app.core.accounts import LoginSession, User, bind_workspace, provision, workspaces
from app.core.clock import utc_now
from app.models import database

router = APIRouter(prefix="/auth")
COOKIE = "nq_session"
DURATION = 8 * 60 * 60
attempts = {}
hash_slots = asyncio.Semaphore(2)


def same_origin(conn):
    origin = conn.headers.get("origin")
    if origin is None:
        return True
    try:
        url = urlsplit(origin)
    except ValueError:
        return False
    public = os.getenv("PUBLIC_ORIGIN") or os.getenv("RENDER_EXTERNAL_URL")
    if public:
        expected = urlsplit(public)
        return (url.scheme, url.netloc) == (expected.scheme, expected.netloc)
    scheme = {"ws": "http", "wss": "https"}.get(conn.url.scheme, conn.url.scheme)
    return url.netloc == conn.headers.get("host") and url.scheme == scheme


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


async def identity(conn):
    token = conn.cookies.get(COOKIE)
    if not token or len(token) > 128 or not same_origin(conn):
        return None
    async with database.CatalogSession() as db:
        return await db.scalar(select(User).join(LoginSession).where(
            LoginSession.digest == digest(token), LoginSession.expires > utc_now()))


class Credentials(BaseModel):
    username: str = Field(min_length=3, max_length=64, pattern=r"^[a-zA-Z0-9_.-]+$")
    password: str = Field(min_length=1, max_length=256)


def throttle(request):
    if not same_origin(request):
        raise HTTPException(403, "Origin rejected")
    peer = request.client.host if request.client else "local"
    now = time.monotonic()
    for key, (_, until) in list(attempts.items()):
        if until <= now:
            del attempts[key]
    count, until = attempts.get(peer, (0, now + 60))
    if count >= 12:
        raise HTTPException(429, "Try again in one minute")
    attempts[peer] = count + 1, until


async def password_hash(password, salt):
    async with hash_slots:
        key = await asyncio.to_thread(hashlib.scrypt, password.encode(), salt=bytes.fromhex(salt),
                                      n=2**15, r=8, p=3, dklen=32, maxmem=64*1024*1024)
    return salt + "." + key.hex()


async def issue(db, user, request, response):
    token = secrets.token_urlsafe(32)
    await db.execute(delete(LoginSession).where(LoginSession.expires <= utc_now()))
    db.add(LoginSession(digest=digest(token), user_id=user.id, expires=utc_now() + timedelta(seconds=DURATION)))
    await db.commit()
    public = os.getenv("PUBLIC_ORIGIN") or os.getenv("RENDER_EXTERNAL_URL", "")
    response.set_cookie(COOKIE, token, httponly=True, secure=request.url.scheme == "https" or public.startswith("https://"),
                        samesite="strict", max_age=DURATION)
    response.headers["Cache-Control"] = "no-store"
    return {"authenticated": True, "username": user.username}


@router.get("/session")
async def status(request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    user = await identity(request)
    return {"authenticated": bool(user), "username": user.username if user else None}


@router.post("/signup", status_code=201)
async def signup(form: Credentials, request: Request, response: Response):
    throttle(request)
    if len(form.password) < 12:
        raise HTTPException(422, "Use at least 12 characters for your password")
    user = User(id=uuid4().hex, username=form.username.lower(),
                password_hash=await password_hash(form.password, secrets.token_hex(16)))
    async with database.CatalogSession() as db:
        db.add(user)
        try:
            await db.flush()
        except IntegrityError:
            raise HTTPException(409, "Username unavailable")
        workspace = bind_workspace(user.id)
        await provision(workspace, db)
        result = await issue(db, user, request, response)
        workspaces[user.id] = workspace
        return result


@router.post("/session")
async def login(form: Credentials, request: Request, response: Response):
    throttle(request)
    async with database.CatalogSession() as db:
        user = await db.scalar(select(User).where(User.username == form.username.lower()))
        saved = user.password_hash if user else "0"*32 + "." + "0"*64
        if not hmac.compare_digest(await password_hash(form.password, saved.split(".")[0]), saved) or not user:
            raise HTTPException(401, "Incorrect username or password")
        return await issue(db, user, request, response)


@router.delete("/session")
async def logout(request: Request, response: Response):
    if not same_origin(request):
        raise HTTPException(403, "Origin rejected")
    async with database.CatalogSession() as db:
        await db.execute(delete(LoginSession).where(LoginSession.digest == digest(request.cookies.get(COOKIE, ""))))
        await db.commit()
    response.delete_cookie(COOKIE)
    return {"authenticated": False}

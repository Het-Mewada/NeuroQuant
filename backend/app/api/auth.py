import hashlib
import hmac
import secrets
import time
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field
from starlette.requests import HTTPConnection

from app.core.config import settings

router = APIRouter(prefix="/auth")
COOKIE = "nq_session"
DURATION = 8 * 60 * 60
failures = {}


def same_origin(conn):
    origin = conn.headers.get("origin")
    return origin is None or urlsplit(origin).netloc == conn.headers.get("host")


def signature(value):
    return hmac.new(settings.OPERATOR_PASSWORD.encode(), ("nq-session:" + value).encode(), hashlib.sha256).hexdigest()


def authorized(conn: HTTPConnection):
    if not settings.OPERATOR_PASSWORD or not same_origin(conn):
        return False
    raw = conn.cookies.get(COOKIE, "")
    try:
        expires, nonce, mac = raw.split(".")
        return int(expires) > time.time() and hmac.compare_digest(mac.encode(), signature(expires + "." + nonce).encode())
    except (ValueError, TypeError):
        return False


class Login(BaseModel):
    password: str = Field(min_length=1, max_length=1024)


@router.get("/session")
async def status(request: Request):
    return {"authenticated": authorized(request), "configured": bool(settings.OPERATOR_PASSWORD)}


@router.post("/session")
async def login(form: Login, request: Request, response: Response):
    if not same_origin(request):
        raise HTTPException(403, "Origin rejected")
    if not settings.OPERATOR_PASSWORD:
        raise HTTPException(503, "Set OPERATOR_PASSWORD on the server")
    peer = request.client.host if request.client else "local"
    now = time.monotonic()
    for key in list(failures):
        if failures[key][1] <= now:
            del failures[key]
    count, until = failures.get(peer, (0, now + 60))
    if count >= 8:
        raise HTTPException(429, "Try again in one minute")
    if not secrets.compare_digest(form.password.encode(), settings.OPERATOR_PASSWORD.encode()):
        failures[peer] = (count + 1, until)
        raise HTTPException(401, "Incorrect password")
    failures.pop(peer, None)
    value = f"{int(time.time()) + DURATION}.{secrets.token_hex(16)}"
    response.set_cookie(COOKIE, value + "." + signature(value), max_age=DURATION, httponly=True,
                        secure=request.url.scheme == "https", samesite="strict")
    response.headers["Cache-Control"] = "no-store"
    return {"authenticated": True}


@router.delete("/session")
async def logout(response: Response):
    response.delete_cookie(COOKIE)
    return {"authenticated": False}

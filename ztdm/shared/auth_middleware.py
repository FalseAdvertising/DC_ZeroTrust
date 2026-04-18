"""
shared/auth_middleware.py

Zero Trust JWT verification middleware.
Every microservice imports and uses this — no service ever trusts a request
without running it through here first. This embodies "never trust, always verify".

Usage in any FastAPI service:
    from shared.auth_middleware import require_auth, TokenData

    @router.get("/protected")
    async def my_route(token_data: TokenData = Depends(require_auth)):
        return {"user": token_data.username}
"""

import asyncio
import os
import random
import httpx
from datetime import datetime
from typing import Optional

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from jose import JWTError, jwt
from pydantic import BaseModel

JWT_SECRET    = os.getenv("JWT_SECRET", "dev-secret-change-in-production")
JWT_ALGORITHM = os.getenv("JWT_ALGORITHM", "HS256")
POLICY_ENGINE_URL = os.getenv("POLICY_ENGINE_URL", "http://policy-engine:8005")
SERVICE_NAME = os.getenv("SERVICE_NAME", "unknown")
# Sampling rate for positive trust events. Keeps the dashboard visually busy
# without flooding the policy engine or WebSocket clients on every request.
NORMAL_REQUEST_SAMPLE_RATE = float(os.getenv("NORMAL_REQUEST_SAMPLE_RATE", "0.5"))

# HTTPBearer extracts the token from the "Authorization: Bearer <token>" header
bearer_scheme = HTTPBearer()


class TokenData(BaseModel):
    """
    The decoded payload from a verified JWT.
    Every protected route receives one of these when a user is authenticated.
    """
    username: str
    role: str           # e.g. "user", "admin", "service"  — used for RBAC
    service_name: Optional[str] = None   # set for service-to-service tokens
    exp: Optional[int] = None


async def check_trust_score(client_ip: str, service_name: str) -> bool:
    """
    Ask the Policy Engine: is this IP/service currently trusted?
    Returns False if trust score is below the block threshold.
    This is the Zero Trust policy check — happens on EVERY request.
    """
    try:
        async with httpx.AsyncClient(timeout=1.0) as client:
            resp = await client.get(
                f"{POLICY_ENGINE_URL}/trust/check",
                params={"ip": client_ip, "service": service_name}
            )
            data = resp.json()
            return data.get("trusted", True)   # fail-open only in dev; set fail-closed for prod
    except Exception:
        # If policy engine is unreachable, default to allow in dev.
        # In production you would DENY here (fail-closed).
        return True


async def report_failed_auth(client_ip: str, reason: str):
    """
    Tell the Policy Engine that a request failed authentication.
    The engine uses this to lower the trust score for that IP.
    """
    try:
        async with httpx.AsyncClient(timeout=1.0) as client:
            await client.post(
                f"{POLICY_ENGINE_URL}/trust/event",
                json={
                    "ip": client_ip,
                    "event": "failed_auth",
                    "reason": reason,
                    "service": SERVICE_NAME,
                },
            )
    except Exception:
        pass  # best-effort, don't crash the service if policy engine is slow


async def report_normal_request(client_ip: str):
    """
    Fire-and-forget positive trust event so the dashboard shows live activity
    per service. Sampled upstream in require_auth — never blocks the request
    path and silently swallows errors.
    """
    try:
        async with httpx.AsyncClient(timeout=0.5) as client:
            await client.post(
                f"{POLICY_ENGINE_URL}/trust/event",
                json={
                    "ip": client_ip,
                    "event": "normal_request",
                    "reason": "protected route accessed",
                    "service": SERVICE_NAME,
                },
            )
    except Exception:
        pass


def get_client_ip(request: Request) -> str:
    """Extract real client IP, accounting for reverse proxy headers."""
    forwarded_for = request.headers.get("X-Forwarded-For")
    if forwarded_for:
        return forwarded_for.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


async def require_auth(
    request: Request,
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
) -> TokenData:
    """
    FastAPI dependency — validates the JWT AND checks the policy engine.

    Flow:
      1. Extract token from Authorization header
      2. Verify signature and expiry (cryptographic check)
      3. Check trust score with policy engine (behavioral check)
      4. Return decoded token data to the route handler

    If ANY step fails → 401 or 403 is raised immediately.
    """
    client_ip = get_client_ip(request)
    token = credentials.credentials

    # ── Step 1: Verify JWT signature and decode payload ──
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        token_data = TokenData(
            username=payload["sub"],
            role=payload.get("role", "user"),
            service_name=payload.get("service_name"),
            exp=payload.get("exp"),
        )
    except JWTError as e:
        await report_failed_auth(client_ip, str(e))
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # ── Step 2: Zero Trust policy check ──
    is_trusted = await check_trust_score(client_ip, token_data.service_name or token_data.username)
    if not is_trusted:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied by Zero Trust policy engine",
        )

    # ── Step 3: Emit a positive trust signal so the dashboard sees live
    #           activity from this service. Sampled + fire-and-forget. ──
    if random.random() < NORMAL_REQUEST_SAMPLE_RATE:
        asyncio.create_task(report_normal_request(client_ip))

    return token_data


def require_role(allowed_roles: list[str]):
    """
    RBAC dependency factory. Wraps require_auth and adds role checking.

    Usage:
        @router.delete("/user/{id}")
        async def delete_user(token: TokenData = Depends(require_role(["admin"]))):
            ...
    """
    async def _check(token_data: TokenData = Depends(require_auth)) -> TokenData:
        if token_data.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Role '{token_data.role}' is not authorised for this resource",
            )
        return token_data
    return _check

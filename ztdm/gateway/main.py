"""
gateway/main.py

The API Gateway — the single public entry point.

Every request from the outside world passes through here first.
The gateway is responsible for:
  1. Rate limiting (too many requests → trust score hit + 429)
  2. Routing to the correct internal service
  3. Stripping/forwarding auth headers
  4. Logging all traffic

What the gateway does NOT do:
  - It does NOT verify JWTs in detail — that's the auth service's job
  - Each downstream microservice ALSO verifies tokens independently
    (Zero Trust: no implicit trust even within the internal network)
"""

import os
import time
from collections import defaultdict
from typing import Dict

import httpx
from fastapi import FastAPI, Request, Response, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

# ── Service URLs (injected via docker-compose environment) ────────────────────
AUTH_URL    = os.getenv("AUTH_SERVICE_URL",    "http://auth-service:8001")
USER_URL    = os.getenv("USER_SERVICE_URL",    "http://user-service:8002")
ORDER_URL   = os.getenv("ORDER_SERVICE_URL",   "http://order-service:8003")
PAYMENT_URL = os.getenv("PAYMENT_SERVICE_URL", "http://payment-service:8004")
POLICY_URL  = os.getenv("POLICY_ENGINE_URL",   "http://policy-engine:8005")

# ── Rate limiting state (in-memory; use Redis for production) ─────────────────
# Tracks request count per IP per time window
rate_limit_store: Dict[str, list] = defaultdict(list)
RATE_LIMIT_REQUESTS = 60     # max requests
RATE_LIMIT_WINDOW   = 60     # per N seconds

app = FastAPI(title="ZTDM API Gateway", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Routing table ─────────────────────────────────────────────────────────────
# Maps URL prefix → upstream base URL
# Add new services here as your architecture grows
ROUTE_TABLE = {
    "/auth":    AUTH_URL,
    "/users":   USER_URL,
    "/orders":  ORDER_URL,
    "/payments": PAYMENT_URL,
}


def get_client_ip(request: Request) -> str:
    fwd = request.headers.get("X-Forwarded-For")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "unknown")


async def check_rate_limit(ip: str) -> bool:
    """
    Sliding window rate limiter.
    Returns False (and reports to policy engine) if the IP exceeds the limit.
    """
    now = time.time()
    window_start = now - RATE_LIMIT_WINDOW
    timestamps = rate_limit_store[ip]

    # Remove timestamps older than the window
    rate_limit_store[ip] = [t for t in timestamps if t > window_start]
    rate_limit_store[ip].append(now)

    return len(rate_limit_store[ip]) <= RATE_LIMIT_REQUESTS


async def report_rate_limit_hit(ip: str):
    try:
        async with httpx.AsyncClient(timeout=0.5) as client:
            await client.post(f"{POLICY_URL}/trust/event",
                              json={"ip": ip, "event": "rate_limit_hit",
                                    "reason": "rate limit exceeded at gateway",
                                    "service": "gateway"})
    except Exception:
        pass


# ── Main proxy handler ────────────────────────────────────────────────────────

@app.api_route("/{path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"])
async def proxy(request: Request, path: str):
    """
    Catch-all reverse proxy.
    Inspects the path, finds the right upstream, and forwards the request.
    """
    client_ip = get_client_ip(request)

    # ── Rate limit check ──────────────────────────────────────────────────────
    if not await check_rate_limit(client_ip):
        await report_rate_limit_hit(client_ip)
        raise HTTPException(
            status_code=429,
            detail="Too many requests. Slow down."
        )

    # ── Route resolution ──────────────────────────────────────────────────────
    full_path = f"/{path}"
    upstream_base = None
    for prefix, url in ROUTE_TABLE.items():
        if full_path.startswith(prefix):
            upstream_base = url
            break

    if not upstream_base:
        raise HTTPException(status_code=404, detail=f"No route for /{path}")

    # ── Forward the request ───────────────────────────────────────────────────
    upstream_url = f"{upstream_base}{full_path}"
    headers = dict(request.headers)
    # Add the real client IP so internal services can use it for trust checks
    headers["X-Forwarded-For"] = client_ip
    headers["X-Gateway-Forwarded"] = "true"
    # Remove host header to avoid upstream routing issues
    headers.pop("host", None)

    body = await request.body()

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            upstream_resp = await client.request(
                method=request.method,
                url=upstream_url,
                headers=headers,
                content=body,
                params=dict(request.query_params),
            )
    except httpx.ConnectError:
        raise HTTPException(status_code=503, detail=f"Service unavailable: {upstream_base}")
    except httpx.TimeoutException:
        raise HTTPException(status_code=504, detail="Upstream service timed out")

    # Return the upstream response as-is
    return Response(
        content=upstream_resp.content,
        status_code=upstream_resp.status_code,
        headers=dict(upstream_resp.headers),
        media_type=upstream_resp.headers.get("content-type"),
    )


@app.get("/health")
async def health():
    """Gateway health check — also pings each upstream service."""
    results = {}
    for name, url in [("auth", AUTH_URL), ("user", USER_URL),
                       ("order", ORDER_URL), ("payment", PAYMENT_URL),
                       ("policy", POLICY_URL)]:
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                resp = await client.get(f"{url}/health")
                results[name] = "ok" if resp.status_code == 200 else "degraded"
        except Exception:
            results[name] = "unreachable"
    return {"status": "ok", "upstreams": results}

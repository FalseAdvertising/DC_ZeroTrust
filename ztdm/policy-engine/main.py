"""
policy-engine/main.py

The Zero Trust Policy Engine — the academic heart of this project.

This implements a simplified Decentralized Trust Management System (DTMS)
as described in the case study. It:

  1. Maintains a trust score (0–100) per IP address / service identity
  2. Adjusts scores based on observed behaviour (events)
  3. Answers "is this IP/service trusted?" queries from other services
  4. Broadcasts live score updates to the dashboard over WebSocket
  5. Runs a background task that slowly decays scores back toward 100 (recovery)

Trust Score Rules
─────────────────
  Event              │ Score delta
  ───────────────────┼────────────
  failed_auth        │  -15
  rate_limit_hit     │  -10
  suspicious_payload │  -20
  successful_auth    │  +5  (capped at 100)
  normal_request     │  +1  (capped at 100)

  Score < BLOCK_THRESHOLD (default 30) → requests denied by all services.

This maps to the "Game-Theoretic Penalties" concept (MICGA/PoTC) from your
literature review: bad behaviour is penalised, good behaviour is rewarded.
"""

import asyncio
import os
import time
from collections import defaultdict
from datetime import datetime, timezone
from typing import Dict, List, Optional, Set

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

# ── Config ────────────────────────────────────────────────────────────────────
INITIAL_SCORE    = int(os.getenv("TRUST_INITIAL_SCORE", "100"))
BLOCK_THRESHOLD  = int(os.getenv("TRUST_BLOCK_THRESHOLD", "30"))
DECAY_INTERVAL   = int(os.getenv("TRUST_DECAY_INTERVAL", "60"))   # seconds
RECOVERY_RATE    = 2    # points recovered per decay tick

# Score deltas for each event type
SCORE_DELTAS = {
    "failed_auth":        -15,
    "rate_limit_hit":     -10,
    "suspicious_payload": -20,
    "successful_auth":    +5,
    "normal_request":     +1,
}


# ── State (in-memory — good for demo; use Redis for production) ───────────────

class TrustEntry:
    def __init__(self):
        self.score: int = INITIAL_SCORE
        self.events: List[dict] = []    # last N events for the dashboard log
        self.blocked_at: Optional[float] = None

    def is_blocked(self) -> bool:
        return self.score < BLOCK_THRESHOLD

trust_store: Dict[str, TrustEntry] = defaultdict(TrustEntry)


# ── WebSocket connection manager ──────────────────────────────────────────────

class ConnectionManager:
    """Manages active WebSocket connections to the dashboard."""
    def __init__(self):
        self.connections: Set[WebSocket] = set()

    async def connect(self, ws: WebSocket):
        await ws.accept()
        self.connections.add(ws)

    def disconnect(self, ws: WebSocket):
        self.connections.discard(ws)

    async def broadcast(self, data: dict):
        """Send a JSON message to all connected dashboard clients."""
        dead = set()
        for ws in self.connections:
            try:
                await ws.send_json(data)
            except Exception:
                dead.add(ws)
        self.connections -= dead

manager = ConnectionManager()


# ── FastAPI app ───────────────────────────────────────────────────────────────

app = FastAPI(title="ZTDM Policy Engine", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── Background task: score recovery ──────────────────────────────────────────

async def score_recovery_loop():
    """
    Every DECAY_INTERVAL seconds, nudge every score slightly back toward 100.
    This models the idea that old suspicious behaviour fades over time —
    an IP that behaved badly an hour ago gets a fresh chance.

    This runs as a background asyncio task from startup.
    """
    while True:
        await asyncio.sleep(DECAY_INTERVAL)
        for ip, entry in list(trust_store.items()):
            if entry.score < INITIAL_SCORE:
                entry.score = min(INITIAL_SCORE, entry.score + RECOVERY_RATE)
                await manager.broadcast({
                    "type": "score_update",
                    "ip": ip,
                    "score": entry.score,
                    "blocked": entry.is_blocked(),
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                })


@app.on_event("startup")
async def startup():
    asyncio.create_task(score_recovery_loop())
    print(f"✅ Policy Engine started. Block threshold: {BLOCK_THRESHOLD}")


# ── API Routes ────────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {"status": "ok", "service": "policy-engine",
            "tracked_ips": len(trust_store)}


@app.get("/trust/check")
async def check_trust(ip: str, service: str = "unknown"):
    """
    Called by every microservice before processing a request.
    Returns whether the IP/service is currently trusted.
    """
    entry = trust_store[ip]
    return {
        "ip": ip,
        "service": service,
        "score": entry.score,
        "trusted": not entry.is_blocked(),
        "block_threshold": BLOCK_THRESHOLD,
    }


class TrustEvent(BaseModel):
    ip: str
    event: str      # one of the keys in SCORE_DELTAS
    reason: str = ""
    service: str = "unknown"

@app.post("/trust/event")
async def record_event(body: TrustEvent):
    """
    Receive a trust event from any service.
    Update the score and broadcast the change to the dashboard.
    """
    entry = trust_store[body.ip]
    delta = SCORE_DELTAS.get(body.event, 0)
    old_score = entry.score
    entry.score = max(0, min(INITIAL_SCORE, entry.score + delta))

    # Record in the event log (keep last 50)
    log_entry = {
        "event": body.event,
        "reason": body.reason,
        "delta": delta,
        "score_before": old_score,
        "score_after": entry.score,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "service": body.service,
    }
    entry.events.append(log_entry)
    if len(entry.events) > 50:
        entry.events.pop(0)

    # If newly blocked, record when
    if entry.is_blocked() and entry.blocked_at is None:
        entry.blocked_at = time.time()
    elif not entry.is_blocked():
        entry.blocked_at = None

    # Broadcast to dashboard
    await manager.broadcast({
        "type": "score_update",
        "ip": body.ip,
        "service": body.service,
        "score": entry.score,
        "blocked": entry.is_blocked(),
        "event": body.event,
        "delta": delta,
        "reason": body.reason,
        "timestamp": log_entry["timestamp"],
    })

    return {
        "ip": body.ip,
        "old_score": old_score,
        "new_score": entry.score,
        "blocked": entry.is_blocked(),
    }


@app.get("/trust/scores")
async def get_all_scores():
    """Snapshot of all tracked IPs — used by dashboard on initial load."""
    return [
        {
            "ip": ip,
            "score": entry.score,
            "blocked": entry.is_blocked(),
            "recent_events": entry.events[-5:],
        }
        for ip, entry in trust_store.items()
    ]


@app.get("/trust/logs/{ip}")
async def get_logs(ip: str):
    """Full event log for a specific IP."""
    if ip not in trust_store:
        return {"ip": ip, "events": [], "score": INITIAL_SCORE}
    entry = trust_store[ip]
    return {"ip": ip, "score": entry.score, "events": entry.events}


@app.delete("/trust/reset/{ip}")
async def reset_trust(ip: str):
    """Manually reset an IP's score to 100 (admin action)."""
    if ip in trust_store:
        trust_store[ip] = TrustEntry()
    await manager.broadcast({"type": "score_reset", "ip": ip, "score": INITIAL_SCORE})
    return {"message": f"Trust score reset for {ip}"}


# ── WebSocket endpoint ────────────────────────────────────────────────────────

@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    """
    Dashboard connects here to receive live trust score updates.
    On connect, we immediately send the current state of all tracked IPs.
    After that, updates arrive as events happen in real time.
    """
    await manager.connect(ws)
    # Send initial snapshot (includes recent events so per-service counts survive reconnects)
    await ws.send_json({
        "type": "snapshot",
        "scores": [
            {
                "ip": ip,
                "score": e.score,
                "blocked": e.is_blocked(),
                "recent_events": e.events[-10:],
            }
            for ip, e in trust_store.items()
        ]
    })
    try:
        while True:
            await ws.receive_text()   # keep the connection alive; we ignore client messages
    except WebSocketDisconnect:
        manager.disconnect(ws)

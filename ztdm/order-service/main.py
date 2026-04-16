"""
order-service/main.py

Manages orders. Demonstrates service-to-service Zero Trust auth.

When placing an order, this service calls the User Service to verify
the user's profile exists. That call uses a SERVICE identity token
(not the user's token) — the Order Service identifies itself as
"order-service" with role "service".

This is the key Zero Trust concept for inter-service communication:
  - The user's token proves: "I am Alice, a verified user"
  - The service token proves: "This call is from order-service, not a rogue process"
  Both must be valid for the operation to proceed.
"""

import os
from datetime import datetime, timezone
from typing import List, Optional

import httpx
from fastapi import FastAPI, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy import Column, Integer, String, Float, DateTime, create_engine
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker, Session

from shared.auth_middleware import require_auth, require_role, TokenData
from shared.service_token import ServiceTokenClient

# ── Config ────────────────────────────────────────────────────────────────────
DATABASE_URL   = os.getenv("DATABASE_URL", "sqlite:///./order.db")
USER_SVC_URL   = os.getenv("USER_SERVICE_URL", "http://user-service:8002")

# This service's identity token generator
svc_tokens = ServiceTokenClient("order-service")

# ── DB ────────────────────────────────────────────────────────────────────────
engine = create_engine(DATABASE_URL,
    connect_args={"check_same_thread": False} if "sqlite" in DATABASE_URL else {})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


class Order(Base):
    __tablename__ = "orders"
    id          = Column(Integer, primary_key=True, index=True)
    username    = Column(String(64), index=True, nullable=False)
    item        = Column(String(255), nullable=False)
    quantity    = Column(Integer, default=1)
    price       = Column(Float, nullable=False)
    status      = Column(String(32), default="pending")   # pending | confirmed | cancelled
    created_at  = Column(DateTime, default=lambda: datetime.now(timezone.utc))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# ── App ───────────────────────────────────────────────────────────────────────
app = FastAPI(title="ZTDM Order Service", version="1.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"],
                   allow_methods=["*"], allow_headers=["*"])


@app.on_event("startup")
async def startup():
    Base.metadata.create_all(bind=engine)
    print("✅ Order Service started")


# ── Schemas ───────────────────────────────────────────────────────────────────
class CreateOrderRequest(BaseModel):
    item: str
    quantity: int = 1
    price: float

class OrderResponse(BaseModel):
    id: int
    username: str
    item: str
    quantity: int
    price: float
    status: str
    created_at: datetime


# ── Helpers ───────────────────────────────────────────────────────────────────
async def verify_user_exists(username: str) -> bool:
    """
    Call the User Service to confirm the user has a profile.
    Uses a SERVICE token — order-service authenticates itself to user-service.
    This is inter-service Zero Trust in action.
    """
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(
                f"{USER_SVC_URL}/users/{username}",
                headers=svc_tokens.auth_headers()   # ← service identity token
            )
            return resp.status_code == 200
    except Exception:
        # If user service is down, fail the operation (fail-closed)
        return False


# ── Routes ────────────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {"status": "ok", "service": "order-service"}


@app.post("/orders", response_model=OrderResponse, status_code=201)
async def create_order(
    body: CreateOrderRequest,
    token: TokenData = Depends(require_auth),
    db: Session = Depends(get_db)
):
    """
    Place a new order.

    Steps:
      1. JWT verified by require_auth (Zero Trust check 1)
      2. Policy engine trust check happens inside require_auth (Zero Trust check 2)
      3. User profile verified via inter-service call with service token (Zero Trust check 3)
      4. Order created and stored
    """
    # Verify user has a profile in the user service
    if not await verify_user_exists(token.username):
        raise HTTPException(
            status_code=422,
            detail="User profile not found. Please complete your profile first."
        )

    order = Order(
        username=token.username,
        item=body.item,
        quantity=body.quantity,
        price=body.price,
        status="confirmed",
    )
    db.add(order)
    db.commit()
    db.refresh(order)
    return order


@app.get("/orders", response_model=List[OrderResponse])
async def list_my_orders(
    token: TokenData = Depends(require_auth),
    db: Session = Depends(get_db)
):
    """Return all orders belonging to the authenticated user."""
    orders = db.query(Order).filter(Order.username == token.username).all()
    return orders


@app.get("/orders/{order_id}", response_model=OrderResponse)
async def get_order(
    order_id: int,
    token: TokenData = Depends(require_auth),
    db: Session = Depends(get_db)
):
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    # Users can only see their own orders; admins and services see all
    if order.username != token.username and token.role not in ("admin", "service"):
        raise HTTPException(status_code=403, detail="Access denied")

    return order


@app.delete("/orders/{order_id}")
async def cancel_order(
    order_id: int,
    token: TokenData = Depends(require_auth),
    db: Session = Depends(get_db)
):
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.username != token.username and token.role not in ("admin",):
        raise HTTPException(status_code=403, detail="Access denied")
    if order.status == "cancelled":
        raise HTTPException(status_code=400, detail="Order already cancelled")

    order.status = "cancelled"
    db.commit()
    return {"message": "Order cancelled", "order_id": order_id}


@app.get("/orders/admin/all")
async def list_all_orders(
    token: TokenData = Depends(require_role(["admin", "service"])),
    db: Session = Depends(get_db)
):
    """Admin/service only: list every order in the system."""
    orders = db.query(Order).all()
    return orders

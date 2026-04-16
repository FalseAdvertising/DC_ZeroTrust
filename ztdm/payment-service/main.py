"""
payment-service/main.py

Handles payment processing. The most security-critical service.

Demonstrates the full Zero Trust chain:
  User → Gateway (rate limit) → Auth check → Policy engine check
       → Order Service calls Payment Service with SERVICE token
       → Payment Service independently re-verifies everything

Key principle: the Payment Service does NOT trust that the gateway
already checked auth. It re-verifies the JWT itself. Every service
is a new trust boundary.

"Never trust, always verify" — even if a request arrives from inside
the Docker network, it must present valid credentials.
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
DATABASE_URL  = os.getenv("DATABASE_URL", "sqlite:///./payment.db")
ORDER_SVC_URL = os.getenv("ORDER_SERVICE_URL", "http://order-service:8003")

svc_tokens = ServiceTokenClient("payment-service")

# ── DB ────────────────────────────────────────────────────────────────────────
engine = create_engine(DATABASE_URL,
    connect_args={"check_same_thread": False} if "sqlite" in DATABASE_URL else {})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


class Payment(Base):
    __tablename__ = "payments"
    id            = Column(Integer, primary_key=True, index=True)
    order_id      = Column(Integer, nullable=False, index=True)
    username      = Column(String(64), nullable=False, index=True)
    amount        = Column(Float, nullable=False)
    status        = Column(String(32), default="pending")   # pending | success | failed | refunded
    method        = Column(String(32), default="card")      # card | wallet | upi
    # In a real system, you'd store a payment gateway transaction ID, never raw card data
    transaction_ref = Column(String(128), nullable=True)
    created_at    = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at    = Column(DateTime, default=lambda: datetime.now(timezone.utc))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# ── App ───────────────────────────────────────────────────────────────────────
app = FastAPI(title="ZTDM Payment Service", version="1.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"],
                   allow_methods=["*"], allow_headers=["*"])


@app.on_event("startup")
async def startup():
    Base.metadata.create_all(bind=engine)
    print("✅ Payment Service started")


# ── Schemas ───────────────────────────────────────────────────────────────────
class PaymentRequest(BaseModel):
    order_id: int
    amount: float
    method: str = "card"   # card | wallet | upi


class PaymentResponse(BaseModel):
    id: int
    order_id: int
    username: str
    amount: float
    status: str
    method: str
    transaction_ref: Optional[str]
    created_at: datetime


# ── Helpers ───────────────────────────────────────────────────────────────────
async def fetch_order(order_id: int) -> Optional[dict]:
    """
    Fetch order details from Order Service using a service identity token.
    The Order Service will verify this service token before returning data.
    """
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(
                f"{ORDER_SVC_URL}/orders/{order_id}",
                headers=svc_tokens.auth_headers()
            )
            if resp.status_code == 200:
                return resp.json()
    except Exception:
        pass
    return None


def simulate_payment_gateway(amount: float, method: str) -> dict:
    """
    In a real system, you'd call Stripe, Razorpay, etc. here.
    For this demo, we simulate: amounts ending in .99 fail (for testing).
    """
    import random, string
    ref = "TXN-" + "".join(random.choices(string.ascii_uppercase + string.digits, k=12))

    # Simulate occasional failure for demo purposes
    if str(amount).endswith(".99"):
        return {"success": False, "ref": None, "reason": "Simulated gateway decline"}

    return {"success": True, "ref": ref, "reason": None}


# ── Routes ────────────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {"status": "ok", "service": "payment-service"}


@app.post("/payments", response_model=PaymentResponse, status_code=201)
async def process_payment(
    body: PaymentRequest,
    token: TokenData = Depends(require_auth),   # Zero Trust: verify on every request
    db: Session = Depends(get_db)
):
    """
    Process a payment for an order.

    Zero Trust chain enforced here:
      1. JWT verified (who is making this request?)
      2. Policy engine trust check (is this IP/user currently trusted?)
      3. Order ownership verified via inter-service call (does this user own this order?)
      4. Payment processed and recorded

    The separation of steps 1 and 3 is important:
    A valid JWT only proves identity — not that the user is allowed to pay for THIS order.
    """
    # Step 3: Verify the order exists and belongs to this user
    order = await fetch_order(body.order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    # A user can only pay for their own orders
    # Services (like an internal billing job) can pay for any order
    if order["username"] != token.username and token.role != "service":
        raise HTTPException(
            status_code=403,
            detail="You can only pay for your own orders"
        )

    if order["status"] == "cancelled":
        raise HTTPException(status_code=400, detail="Cannot pay for a cancelled order")

    # Check for duplicate payment
    existing = db.query(Payment).filter(
        Payment.order_id == body.order_id,
        Payment.status == "success"
    ).first()
    if existing:
        raise HTTPException(status_code=409, detail="Order already paid")

    # Process payment via (simulated) gateway
    gateway_result = simulate_payment_gateway(body.amount, body.method)

    payment = Payment(
        order_id=body.order_id,
        username=token.username,
        amount=body.amount,
        method=body.method,
        status="success" if gateway_result["success"] else "failed",
        transaction_ref=gateway_result["ref"],
    )
    db.add(payment)
    db.commit()
    db.refresh(payment)

    if not gateway_result["success"]:
        raise HTTPException(
            status_code=402,
            detail=f"Payment declined: {gateway_result['reason']}"
        )

    return payment


@app.get("/payments/mine", response_model=List[PaymentResponse])
async def my_payments(
    token: TokenData = Depends(require_auth),
    db: Session = Depends(get_db)
):
    """Return all payments made by the authenticated user."""
    return db.query(Payment).filter(Payment.username == token.username).all()


@app.get("/payments/{payment_id}", response_model=PaymentResponse)
async def get_payment(
    payment_id: int,
    token: TokenData = Depends(require_auth),
    db: Session = Depends(get_db)
):
    payment = db.query(Payment).filter(Payment.id == payment_id).first()
    if not payment:
        raise HTTPException(status_code=404, detail="Payment not found")
    if payment.username != token.username and token.role not in ("admin", "service"):
        raise HTTPException(status_code=403, detail="Access denied")
    return payment


@app.post("/payments/{payment_id}/refund")
async def refund_payment(
    payment_id: int,
    token: TokenData = Depends(require_role(["admin"])),
    db: Session = Depends(get_db)
):
    """Admin-only: refund a payment."""
    payment = db.query(Payment).filter(Payment.id == payment_id).first()
    if not payment:
        raise HTTPException(status_code=404, detail="Payment not found")
    if payment.status != "success":
        raise HTTPException(status_code=400, detail="Only successful payments can be refunded")

    payment.status = "refunded"
    payment.updated_at = datetime.now(timezone.utc)
    db.commit()
    return {"message": "Payment refunded", "payment_id": payment_id}


@app.get("/payments/admin/all")
async def all_payments(
    token: TokenData = Depends(require_role(["admin", "service"])),
    db: Session = Depends(get_db)
):
    """Admin/service only: all payments."""
    return db.query(Payment).all()

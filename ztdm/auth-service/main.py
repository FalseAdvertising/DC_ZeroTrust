"""
auth-service/main.py

The Identity & Authentication Service.

Responsibilities:
  - Register new users (hashes passwords with bcrypt — never store plaintext)
  - Authenticate users and issue JWTs
  - Validate tokens (other services can call /auth/verify to check a token)
  - Provide RBAC role info

Zero Trust principle applied here:
  Every token has a short expiry (30 min). Clients must re-authenticate.
  No "remember me" tokens that last weeks — every session is re-verified.
"""

import os
from datetime import datetime, timedelta, timezone
from typing import Optional

import httpx
from fastapi import FastAPI, Depends, HTTPException, status, Request
from fastapi.middleware.cors import CORSMiddleware
from jose import jwt
from passlib.context import CryptContext
from pydantic import BaseModel, EmailStr
from sqlalchemy.orm import Session

from models import User, get_db, init_db

# ── Config ────────────────────────────────────────────────────────────────────
JWT_SECRET         = os.getenv("JWT_SECRET", "dev-secret")
JWT_ALGORITHM      = os.getenv("JWT_ALGORITHM", "HS256")
JWT_EXPIRE_MINUTES = int(os.getenv("JWT_EXPIRE_MINUTES", "30"))
POLICY_ENGINE_URL  = os.getenv("POLICY_ENGINE_URL", "http://policy-engine:8005")

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

app = FastAPI(title="ZTDM Auth Service", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],   # Restrict in production
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def startup():
    init_db()
    # Seed a default admin user if none exists
    from sqlalchemy.orm import Session as S
    from models import SessionLocal
    db = SessionLocal()
    if not db.query(User).filter(User.username == "admin").first():
        admin = User(
            username="admin",
            email="admin@ztdm.local",
            hashed_password=pwd_context.hash("admin123"),
            role="admin",
        )
        db.add(admin)
        db.commit()
        print("✅ Seeded default admin user (username: admin, password: admin123)")
    db.close()


# ── Pydantic schemas (request/response shapes) ────────────────────────────────

class RegisterRequest(BaseModel):
    username: str
    email: str
    password: str
    role: str = "user"

class LoginRequest(BaseModel):
    username: str
    password: str

class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int  # seconds

class VerifyResponse(BaseModel):
    valid: bool
    username: Optional[str] = None
    role: Optional[str] = None


# ── Helpers ───────────────────────────────────────────────────────────────────

def hash_password(plain: str) -> str:
    return pwd_context.hash(plain)

def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)

def create_access_token(username: str, role: str) -> str:
    """
    Create a signed JWT.
    The token contains:
      - sub: who this token belongs to
      - role: for RBAC checks downstream
      - iat: issued-at timestamp
      - exp: expiry — after this time the token is rejected
    """
    now = datetime.now(timezone.utc)
    payload = {
        "sub": username,
        "role": role,
        "iat": now,
        "exp": now + timedelta(minutes=JWT_EXPIRE_MINUTES),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)

def get_client_ip(request: Request) -> str:
    fwd = request.headers.get("X-Forwarded-For")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "unknown")

async def report_event(ip: str, event: str, reason: str = ""):
    """Fire-and-forget event to policy engine (doesn't block the response)."""
    try:
        async with httpx.AsyncClient(timeout=0.5) as client:
            await client.post(
                f"{POLICY_ENGINE_URL}/trust/event",
                json={
                    "ip": ip,
                    "event": event,
                    "reason": reason,
                    "service": "auth-service",
                },
            )
    except Exception:
        pass


# ── Routes ────────────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {"status": "ok", "service": "auth-service"}


@app.post("/auth/register", status_code=201)
async def register(body: RegisterRequest, db: Session = Depends(get_db)):
    """Register a new user. Passwords are hashed with bcrypt before storage."""
    if db.query(User).filter(User.username == body.username).first():
        raise HTTPException(status_code=400, detail="Username already taken")
    if db.query(User).filter(User.email == body.email).first():
        raise HTTPException(status_code=400, detail="Email already registered")

    user = User(
        username=body.username,
        email=body.email,
        hashed_password=hash_password(body.password),
        role=body.role,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return {"message": "User created", "username": user.username, "role": user.role}


@app.post("/auth/login", response_model=TokenResponse)
async def login(body: LoginRequest, request: Request, db: Session = Depends(get_db)):
    """
    Authenticate user and return a signed JWT.

    On failure: report the event to the policy engine so it can
    lower the trust score for this IP (brute-force detection).
    """
    client_ip = get_client_ip(request)
    user = db.query(User).filter(User.username == body.username).first()

    if not user or not verify_password(body.password, user.hashed_password):
        # Report failed auth — this is how the policy engine learns about attacks
        await report_event(client_ip, "failed_auth", f"bad credentials for '{body.username}'")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password"
        )

    if not user.is_active:
        raise HTTPException(status_code=403, detail="Account disabled")

    # Update last login timestamp
    user.last_login = datetime.now(timezone.utc)
    db.commit()

    # Report successful login (positive trust event)
    await report_event(client_ip, "successful_auth", user.username)

    token = create_access_token(user.username, user.role)
    return TokenResponse(
        access_token=token,
        expires_in=JWT_EXPIRE_MINUTES * 60
    )


@app.post("/auth/verify", response_model=VerifyResponse)
async def verify_token(body: dict):
    """
    Validate a JWT.
    Other services call this endpoint to check if a token is valid
    without needing the JWT_SECRET themselves.
    """
    from jose import JWTError
    token = body.get("token", "")
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        return VerifyResponse(valid=True, username=payload["sub"], role=payload.get("role"))
    except JWTError:
        return VerifyResponse(valid=False)


@app.get("/auth/me")
async def get_me(request: Request, db: Session = Depends(get_db)):
    """
    Return the current user's profile.
    Requires a valid Bearer token in the Authorization header.
    """
    from shared.auth_middleware import require_auth, TokenData
    # We manually call the dependency here since this service IS the auth service
    from fastapi.security import HTTPBearer
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing token")

    from jose import JWTError
    try:
        payload = jwt.decode(auth_header[7:], JWT_SECRET, algorithms=[JWT_ALGORITHM])
        username = payload["sub"]
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid token")

    user = db.query(User).filter(User.username == username).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    return {
        "username": user.username,
        "email": user.email,
        "role": user.role,
        "created_at": user.created_at,
        "last_login": user.last_login,
    }

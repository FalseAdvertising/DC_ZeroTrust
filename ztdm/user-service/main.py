"""
user-service/main.py

Manages user profile data.

Zero Trust applied here:
  - Every route calls `require_auth` — no request is processed without a valid JWT
  - Admin-only routes use `require_role(["admin"])`
  - All inter-service calls carry a service identity token (see order-service for example)
  - The policy engine is checked on every request via the shared middleware

Note the separation from the Auth Service:
  Auth Service  → identity (who are you? prove it)
  User Service  → profile  (what is your data?)
  These are deliberately decoupled — a Zero Trust principle.
"""

import os
from datetime import datetime, timezone

import httpx
from fastapi import FastAPI, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy import Column, Integer, String, DateTime, create_engine
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker, Session
from typing import Optional

from shared.auth_middleware import require_auth, require_role, TokenData

# ── DB setup ──────────────────────────────────────────────────────────────────
DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./user.db")
engine = create_engine(DATABASE_URL,
    connect_args={"check_same_thread": False} if "sqlite" in DATABASE_URL else {})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


class UserProfile(Base):
    __tablename__ = "profiles"
    id         = Column(Integer, primary_key=True, index=True)
    username   = Column(String(64), unique=True, index=True, nullable=False)
    full_name  = Column(String(128), nullable=True)
    phone      = Column(String(32), nullable=True)
    address    = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc),
                        onupdate=lambda: datetime.now(timezone.utc))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# ── App ───────────────────────────────────────────────────────────────────────
app = FastAPI(title="ZTDM User Service", version="1.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"],
                   allow_methods=["*"], allow_headers=["*"])


@app.on_event("startup")
async def startup():
    Base.metadata.create_all(bind=engine)
    print("✅ User Service started")


# ── Schemas ───────────────────────────────────────────────────────────────────
class ProfileUpdate(BaseModel):
    full_name: Optional[str] = None
    phone:     Optional[str] = None
    address:   Optional[str] = None


# ── Routes ────────────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {"status": "ok", "service": "user-service"}


@app.get("/users/me")
async def get_my_profile(
    token: TokenData = Depends(require_auth),
    db: Session = Depends(get_db)
):
    """
    Return the calling user's own profile.
    `token` is injected by require_auth — it contains the verified username and role.
    """
    profile = db.query(UserProfile).filter(
        UserProfile.username == token.username
    ).first()

    if not profile:
        # Auto-create profile on first access
        profile = UserProfile(username=token.username)
        db.add(profile)
        db.commit()
        db.refresh(profile)

    return {
        "username": profile.username,
        "full_name": profile.full_name,
        "phone": profile.phone,
        "address": profile.address,
        "created_at": profile.created_at,
    }


@app.put("/users/me")
async def update_my_profile(
    body: ProfileUpdate,
    token: TokenData = Depends(require_auth),
    db: Session = Depends(get_db)
):
    """Update the calling user's own profile."""
    profile = db.query(UserProfile).filter(
        UserProfile.username == token.username
    ).first()

    if not profile:
        profile = UserProfile(username=token.username)
        db.add(profile)

    if body.full_name is not None:
        profile.full_name = body.full_name
    if body.phone is not None:
        profile.phone = body.phone
    if body.address is not None:
        profile.address = body.address

    profile.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(profile)
    return {"message": "Profile updated", "username": profile.username}


@app.get("/users/{username}")
async def get_user_profile(
    username: str,
    token: TokenData = Depends(require_auth),
    db: Session = Depends(get_db)
):
    """
    Get any user's profile.
    Regular users can only view their own. Admins and internal services can view anyone.
    This is RBAC (Role-Based Access Control) enforced at the service level.
    """
    # A user can only look up themselves unless they are admin or a service
    if token.username != username and token.role not in ("admin", "service"):
        raise HTTPException(status_code=403,
                            detail="You can only view your own profile")

    profile = db.query(UserProfile).filter(
        UserProfile.username == username
    ).first()
    if not profile:
        raise HTTPException(status_code=404, detail="User profile not found")

    return {
        "username": profile.username,
        "full_name": profile.full_name,
        "address": profile.address,
    }


@app.get("/users")
async def list_users(
    token: TokenData = Depends(require_role(["admin"])),
    db: Session = Depends(get_db)
):
    """Admin-only: list all user profiles."""
    profiles = db.query(UserProfile).all()
    return [{"username": p.username, "full_name": p.full_name} for p in profiles]

# Zero-Trust Distributed Microservices (ZTDM)

**Distributed Computing Project — Group B115**

| Member | Roll No | Module |
|---|---|---|
| Arav Sharma | B115 | Auth Service + User Service |
| Eshan Shukla | B124 | Order Service + Payment Service |
| Kushagra Sinha | B127 | Policy Engine + Dashboard |
| Tanay Chaplot | B146 | API Gateway + Infrastructure |

---

## Overview

This project implements a **Zero Trust Distributed Microservices Architecture** — a security model where no request is ever implicitly trusted, regardless of whether it originates inside or outside the network perimeter.

The system demonstrates three core principles from the academic literature:

1. **"Never trust, always verify"** — every request, even between internal services, carries a signed JWT that is independently verified at each service boundary.
2. **Decentralised Trust Management** — a dedicated Policy Engine assigns and updates a live trust score per IP/identity based on observed behaviour, blocking requests when the score drops below a threshold.
3. **Service Mesh Enforcement** — all inter-service communication is authenticated; no service accepts a request without proof of identity.

---

## Architecture

```
                    [ Client / Browser ]
                            │
                     ┌──────▼──────┐
                     │ API Gateway │  ← Rate limiting, routing
                     │  :8000      │
                     └──────┬──────┘
                            │  JWT pre-check + X-Forwarded-For
              ┌─────────────┼─────────────┐
              │             │             │
       ┌──────▼──────┐ ┌───▼────┐ ┌──────▼──────┐
       │Auth Service │ │ Order  │ │  Payment    │
       │  :8001      │ │  :8003 │ │  :8004      │
       └──────┬──────┘ └───┬────┘ └──────┬──────┘
              │            │             │
              │     ┌──────▼──────┐      │
              │     │    User     │      │
              │     │  :8002      │      │
              │     └─────────────┘      │
              │                          │
              └──────────────────────────┘
                            │  All services report events to:
                     ┌──────▼──────┐
                     │   Policy    │  ← Trust scoring engine
                     │   Engine    │  ← WebSocket feed → Dashboard
                     │  :8005      │
                     └─────────────┘
```

Each service has its own **PostgreSQL database** — no shared state, no single point of failure.

---

## Quick Start

### Prerequisites
- Docker Desktop (or Docker + Docker Compose)
- Make (pre-installed on macOS/Linux; Windows: use Git Bash or WSL)

### First-time setup

```bash
# 1. Clone / unzip the project
cd ztdm

# 2. Generate .env with a fresh JWT secret
make setup

# 3. Build images and start all 11 containers
make up

# 4. Wait ~30 seconds for Postgres health checks to pass, then open:
#    Dashboard:       http://localhost:3000
#    API Docs:        http://localhost:8000/docs
#    Policy Engine:   http://localhost:8005/docs
```

### Common commands

```bash
make up                    # Build and start everything
make down                  # Stop everything
make logs                  # Tail all logs
make logs svc=auth-service # Tail one service
make restart svc=gateway   # Rebuild and restart one service
make attack-sim            # CLI brute-force simulation (curl)
make clean                 # Full reset — removes containers, volumes, images
```

---

## Services

### API Gateway (`gateway/`) — Port 8000
The only public-facing entry point. Provides:
- **Sliding-window rate limiting** (60 req/min per IP) — reports violations to the Policy Engine
- **Reverse proxy routing** — forwards requests to the correct upstream service
- **IP forwarding** — passes `X-Forwarded-For` so downstream services can identify clients

Importantly, the gateway does **not** fully verify JWTs — it relies on each downstream service to do that independently (Zero Trust principle: no implicit delegation of trust).

### Auth Service (`auth-service/`) — Port 8001
Identity backbone. Responsibilities:
- User registration with **bcrypt password hashing** (cost factor 12 — passwords cannot be reversed)
- Login → issues a **short-lived JWT** (30 min expiry, HS256 signed)
- `/auth/verify` endpoint — other services can verify a token without knowing the secret
- Reports failed login attempts to the Policy Engine for brute-force detection

Default seed account: `admin / admin123`

### Policy Engine (`policy-engine/`) — Port 8005
The academic centrepiece. Implements a simplified **Decentralised Trust Management System (DTMS)**:

| Event | Score Δ |
|---|---|
| `failed_auth` | −15 |
| `rate_limit_hit` | −10 |
| `suspicious_payload` | −20 |
| `successful_auth` | +5 |
| `normal_request` | +1 |

- Scores range 0–100. Requests from IPs below **threshold 30** are blocked.
- A background task runs every 60 seconds, recovering scores by +2 (models fading threat over time).
- All score updates are broadcast over **WebSocket** to the live dashboard.

This maps to the **Gatac / MICGA / PoTC** concepts from the literature review.

### User Service (`user-service/`) — Port 8002
Manages user profile data (name, address, phone). Separated from Auth to follow the single-responsibility principle and Zero Trust service isolation. Demonstrates **RBAC**: regular users can only access their own profile; admins can list all profiles.

### Order Service (`order-service/`) — Port 8003
Manages orders. Demonstrates **service-to-service Zero Trust**: when placing an order, it calls the User Service using a **service identity token** (not the user's token). The User Service independently verifies this token.

### Payment Service (`payment-service/`) — Port 8004
Processes payments. Most security-critical service. Re-verifies the JWT independently (does not trust that the gateway already did it). Fetches order data via service token, checks ownership before processing. Includes a simulated payment gateway (amounts ending in `.99` are declined — useful for testing failure paths).

### Dashboard (`dashboard/`) — Port 3000
React + Recharts frontend. Connects to the Policy Engine via **WebSocket** for real-time trust score updates. Features:
- Live trust score cards with colour-coded status (green/amber/red)
- Per-IP score history chart
- Real-time event log
- **Attack simulator** — triggers brute-force, rate-limit flood, and recovery scenarios
- Manual trust score reset

---

## Zero Trust in Practice — Request Flow

A typical `POST /orders` request flows like this:

```
1. Client sends:  POST http://localhost:8000/orders
                  Authorization: Bearer <JWT>

2. Gateway:       Rate limit check → OK
                  Route to order-service:8003
                  Forward X-Forwarded-For header

3. Order Service: Extract JWT from header
                  Verify JWT signature + expiry  ← cryptographic check
                  Call policy-engine: is this IP trusted?  ← behavioural check
                  Call user-service with SERVICE token: does this user have a profile?
                  Create order in own database
                  Return 201

4. Policy Engine: Records the event, updates trust score, broadcasts to dashboard
```

If step 2 fails → 429 Too Many Requests + trust score hit
If step 3a fails → 401 Unauthorized
If step 3b fails → 403 Forbidden (IP blocked by policy engine)
If step 3c fails → 422 Unprocessable Entity

---

## API Reference

Once running, full interactive docs are available at:
- **`http://localhost:8000/docs`** — Swagger UI for all routes (via gateway)
- **`http://localhost:8005/docs`** — Policy Engine API

### Key endpoints

```
POST /auth/register      Register a new user
POST /auth/login         Login → returns JWT
POST /auth/verify        Verify a JWT token
GET  /auth/me            Get current user info

GET  /users/me           Get own profile
PUT  /users/me           Update own profile

POST /orders             Create an order (requires JWT)
GET  /orders             List own orders
GET  /orders/{id}        Get specific order

POST /payments           Process a payment (requires JWT)
GET  /payments/mine      List own payments

GET  /trust/scores       All tracked IPs + scores
POST /trust/event        Record a trust event
GET  /trust/logs/{ip}    Event log for an IP
DELETE /trust/reset/{ip} Reset an IP's trust score

GET  /health             Gateway + all upstream health check
```

---

## Testing

Run the automated test script:

```bash
chmod +x test_api.sh
./test_api.sh
```

This walks through: register → login → get profile → place order → pay → trigger brute-force → verify trust drop.

---

## Project Structure

```
ztdm/
├── docker-compose.yml      # Full system orchestration
├── Makefile                # Dev commands
├── .env.example            # Environment template
├── shared/
│   ├── auth_middleware.py  # JWT verification + policy engine check (used by all services)
│   └── service_token.py    # Service-to-service identity tokens
├── gateway/                # M2: API Gateway
├── auth-service/           # M3: Authentication & Identity
├── policy-engine/          # M4: Zero Trust Policy Engine
├── user-service/           # M5: User Profiles
├── order-service/          # M5: Order Management
├── payment-service/        # M5: Payment Processing
└── dashboard/              # M6: React Monitoring Dashboard
```

---

## Academic Concepts Demonstrated

| Concept (from literature) | Implementation |
|---|---|
| Zero Trust Architecture (NIST SP 800-207) | Every request verified at every service boundary |
| Decentralised Trust Management (Gatac/DTMS) | `policy-engine/main.py` — trust scoring per IP |
| Game-theoretic penalties (MICGA/PoTC) | Score deltas per event type in Policy Engine |
| Service Mesh enforcement | `shared/auth_middleware.py` injected into every service |
| Byzantine fault detection | Anomalous behaviour (brute-force, rate floods) triggers score collapse |
| Lateral movement prevention | No service trusts another without a fresh service identity token |
| Short-lived credentials | JWT expiry 30 min; service tokens expire in 5 min |
| RBAC | Role field in JWT enforced at route level (`require_role`) |

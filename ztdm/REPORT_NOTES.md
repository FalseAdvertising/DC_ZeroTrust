# ZTDM — Report Writing Notes
# Mapping between the codebase and the academic concepts from your case study

## How to use this file
Each section maps a concept from your literature review directly to where it's
implemented in the code, with exact file + line references and suggested report language.

---

## 1. Zero Trust Architecture (NIST SP 800-207 / EDUCAUSE)

**Core principle implemented:** "Never trust, always verify"

**Where in the code:**
- `shared/auth_middleware.py` → `require_auth()` function
  - Every protected route calls this as a FastAPI dependency
  - It performs TWO independent checks: JWT signature verification AND policy engine check
  - Even internal service calls (e.g. order-service calling user-service) go through this

**Suggested report language:**
> "The system implements the NIST SP 800-207 Zero Trust principle by enforcing
> independent authentication at every service boundary. The `require_auth` dependency,
> shared across all microservices, performs both cryptographic token verification and
> a real-time behavioural trust check before any route handler executes."

---

## 2. Decentralised Trust Management System (Gatac / DTMS)

**Where in the code:**
- `policy-engine/main.py` → `TrustEntry` class, `SCORE_DELTAS` dict, `record_event()` route

**The DTMS in this system:**
- Maintains a live trust score (0–100) per IP in `trust_store` (in-memory dict)
- `check_trust()` answers "is this IP trusted?" — called by every service per request
- `record_event()` accepts behavioural events from any service and adjusts the score
- `score_recovery_loop()` — background task that gradually recovers scores over time

**Key parallel to Gatac:**
The literature describes Gatac using a "FORBP neural network to calculate real-time trust"
with "MICGA game-theory algorithm for reward and punishment." Our implementation simplifies
this to a rule-based delta system (appropriate for a course project) but models the same
reward/punishment mechanism:

| Literature concept | Our implementation |
|---|---|
| Neural network trust evaluation | Rule-based delta table (`SCORE_DELTAS`) |
| MICGA game-theoretic penalties | Negative deltas for bad events (e.g., -15 for failed_auth) |
| Trust score per node | `trust_store[ip].score` |
| Anomaly detection → quarantine | Score below threshold → `check_trust()` returns False |

**Suggested report language:**
> "The Policy Engine implements a simplified Decentralised Trust Management System,
> inspired by the Gatac framework (Wang et al.). Rather than neural network evaluation,
> a rule-based reward-punishment model adjusts per-IP trust scores in response to
> observed events, reflecting the game-theoretic penalty mechanism described in the
> literature. The threshold-based quarantine (score < 30 → block) demonstrates the
> 'algorithmic quarantine' concept from the Omnipresent Adversary Model."

---

## 3. Secure Multi-Party Authentication (Byzantine Fault resistance)

**The problem from your case study:**
Standard BFT fails when f > N/3 nodes are compromised.

**How this project addresses it (at application layer):**
- `shared/service_token.py` — service-to-service tokens expire in 5 minutes
  - Even if one service is compromised and leaks a token, the token expires quickly
  - This limits the blast radius of a compromised node
- `policy-engine/main.py` → dynamic exclusion via trust score collapse
  - If a service starts exhibiting anomalous behaviour, its trust score drops
  - Once below threshold, ALL other services reject its requests
  - This is the "Algorithmic Quarantine" from the case study's Study of Existing Solutions

**Suggested report language:**
> "While a full Byzantine Fault Tolerance implementation is beyond scope, the system
> addresses the underlying concern through two mechanisms: short-lived service identity
> tokens (5-minute expiry) limit the window of compromise, and the trust scoring engine
> provides dynamic exclusion — mimicking the 'honest minority' protection described in
> the synthesised architecture of the case study."

---

## 4. Service Mesh (Zero Trust Enforcement Layer)

**From the case study architecture diagram (your uploaded image):**
The diagram shows a "Service Mesh (Zero Trust Enforcement)" layer between the
authentication service and the microservices.

**Implementation:**
- `shared/auth_middleware.py` IS the service mesh enforcement layer
- Every microservice imports `require_auth` from this shared module
- The middleware calls the Policy Engine on every request — it acts as the enforcement point
- This is analogous to how Istio/Envoy sidecar proxies enforce policy in production systems

**Suggested report language:**
> "The service mesh enforcement is implemented via a shared middleware library injected
> as a FastAPI dependency into every service route. This approach mirrors the sidecar
> proxy pattern used by production service meshes such as Istio, without requiring
> full infrastructure overhead. Each service independently enforces Zero Trust policy,
> ensuring that no single point of failure can bypass authentication."

---

## 5. API Gateway Pattern

**From your architecture diagram:**
The uploaded image shows Client → API Gateway as the entry point.

**Implementation:**
- `gateway/main.py` → `proxy()` catch-all handler
- Sliding window rate limiter (60 req/60s per IP)
- Route table maps URL prefixes to upstream services
- Passes `X-Forwarded-For` so downstream services can identify the real client IP
- `/health` endpoint checks all upstreams and reports aggregate status

---

## 6. Distributed Database Pattern

**Implementation:**
- Each microservice has its own PostgreSQL instance (see `docker-compose.yml`)
- No shared database between services — each service owns its data
- This prevents a SQL injection in one service from leaking data from another
- Demonstrates **data isolation** as a Zero Trust principle applied to persistence

---

## Gaps from the Literature (for your Gaps section in the report)

Your case study identifies three gaps. Here is how the project touches each:

### Gap 1: Scalability and Cryptographic Overhead
> Our system uses JWT (lightweight symmetric signing) rather than SMPC — a deliberate
> simplification for demonstrability. The case study identifies SMPC overhead as an
> open research problem; our implementation shows the same architectural pattern
> (verify-on-every-request) with a computationally feasible primitive.

### Gap 2: Weak Orchestration and Policy Conflict Resolution
> The Policy Engine is centralised in this demo (a single in-memory store). In a
> production deployment, this would require a distributed consensus mechanism (e.g.,
> Raft-based etcd) to avoid conflicting trust scores across replicas — an acknowledged
> limitation and a direct reflection of the "policy conflict resolution" gap identified
> in the literature.

### Gap 3: Interoperability and Compliance
> The system stores trust scores ephemerally (in-memory). A GDPR-compliant deployment
> would require persistent, auditable logs of all trust decisions — a non-trivial
> engineering challenge given that the opacity of the trust system makes traditional
> auditing difficult. This is directly acknowledged in the case study as a "compliance
> and auditing nightmare."

---

## Demo Script for Presentation

1. `make up` — show all containers starting
2. Open dashboard → show WebSocket live connection indicator
3. Open `http://localhost:8000/docs` — show auto-generated API docs
4. Register a user, login, get token
5. Hit "Brute-Force Attack" on dashboard — show score bar dropping in real time
6. Try to make a request from the same IP — show 403 from policy engine
7. Hit "Trust Recovery" — show score climbing back
8. Walk through the order → payment flow to show the full chain
9. Show the gateway health endpoint listing all upstreams
10. Show `make logs svc=policy-engine` to show event stream in terminal

# Zero-Trust Distributed Microservices (ZTDM)

**Technical Report — Distributed Computing Project**
**Group B115** · Arav Sharma (B115), Eshan Shukla (B124), Kushagra Sinha (B127), Tanay Chaplot (B146)
**April 2026**

---

## Abstract

We built a working Zero-Trust microservices system over the semester and this report documents what we actually shipped — six Python services behind an API gateway, a policy engine that scores every caller by behaviour, and a React dashboard that watches the whole thing live. The core idea is simple: no request is ever trusted, even if it came from inside our own Docker network. Every hop re-verifies the JWT and re-checks the caller's trust score before doing any work. When something misbehaves — bad password, injection payload, too many requests — the policy engine drops that caller's score, and if it falls under 30, every service stops answering them. We picked this project because it lets us combine three things we were learning about at once: service decomposition, inter-service authentication, and a small piece of decentralised trust management inspired by the Gatac / DTMS literature. The report walks through our architecture, the code that matters, a real end-to-end request we traced with `docker compose logs`, and the honest limits of what we built.

---

## 1. Introduction

Most classroom microservice demos we looked at use one shared auth check at the edge and then assume the rest of the network is a friendly neighbourhood. That felt wrong. A compromised service inside the mesh should not automatically get to call four other services just because it knows the right hostname. So we wanted to build something that treated every hop the same way an external request is treated — show identity, prove behaviour, get checked.

Zero Trust, as NIST SP 800-207 defines it, is an architectural principle: "no implicit trust is granted to assets or user accounts based solely on their physical or network location" [1]. The phrase we kept coming back to was the one from John Kindervag's original 2010 Forrester report: stop treating the network like an M&M with a hard shell and a soft centre [2].

### 1.1 What we set out to answer

We had three questions going in:

1. Can we implement "never trust, always verify" without the latency getting silly? Every hop doing a JWT decode plus a policy lookup sounds expensive on paper.
2. Can a simple rule-based trust store act as a stand-in for the full Decentralised Trust Management System Blaze et al. describe [4], given we are on a single Docker host and not the open internet?
3. Can we make the whole thing *visible* — because a security system you cannot see is a security system you cannot debug.

Everything in the rest of this report is us trying to answer these.

### 1.2 Scope

The system is six services plus four Postgres databases plus one dashboard, all on a single `docker compose` network. It is a demo. We did not try to build mTLS, service mesh sidecars, or Byzantine consensus — those were out of scope once we saw how much the trust scoring alone was going to take.

---

## 2. Literature and Theoretical Basis

We drew on four main sources. NIST SP 800-207 [1] gave us the enforcement model and the "never trust, always verify" language we kept quoting to each other. Kindervag [2] gave us the framing. Lamport, Shostak and Pease's Byzantine Generals paper [3] was the theoretical floor on what kind of agreement is even possible when some nodes lie — we do not implement BFT but it shaped our decision to keep the policy engine single-node rather than pretend to distribute it. Blaze, Feigenbaum and Lacy's *Decentralized Trust Management* [4] is the paper we most directly borrow from in the policy engine: treating trust as a computed function of observed behaviour, separate from identity, and expressed as a policy the system can evaluate at runtime.

For the engineering side, we followed Sam Newman's *Building Microservices* [5] for the service decomposition rules — each service owns its own database, each service is independently deployable. JWTs are implemented per RFC 7519 [6]. REST over HTTP follows Fielding's dissertation [7]; we keep every call stateless so the JWT in the Authorization header is the only context the server needs.

One honest note: the case-study references to "Gatac", "FORBP" and "MICGA" in earlier project notes are conceptual — a game-theoretic trust framework with neural evaluation. We did not implement the neural part. What we kept is the *idea* of a penalty-and-reward delta table, which is what our `SCORE_DELTAS` dictionary in `policy-engine/main.py:49-55` is.

---

## 3. System Architecture

### 3.1 High-level view

```
                    ┌────────────────────────────────┐
                    │         React Dashboard         │
                    │         (port 3000)             │
                    └──────────┬──────────────────────┘
                               │  HTTP + WebSocket
                               ▼
  External ─────►  ┌─────────────────────────────────┐
  Traffic          │          API Gateway             │
  :8000            │  rate limit · pattern match ·    │
                   │  X-Forwarded-For injection       │
                   └──┬──────┬──────┬──────┬──────────┘
                      ▼      ▼      ▼      ▼
                    auth   user   order  payment
                    :8001  :8002  :8003  :8004
                      │      │      │      │
                      ▼      ▼      ▼      ▼
                    ┌────┐ ┌────┐ ┌────┐ ┌────┐
                    │ PG │ │ PG │ │ PG │ │ PG │
                    └────┘ └────┘ └────┘ └────┘

                   Every service talks to →
                   ┌─────────────────────────┐
                   │      Policy Engine       │
                   │        (port 8005)       │
                   │  trust scores, WS fanout │
                   └─────────────────────────┘
```

Only three ports are published to the host: 8000 (gateway), 8005 (policy engine, for the WebSocket), and 3000 (dashboard). Everything else is internal. The four backend databases are walled off per service — `order-service` literally cannot read the user database even if it wanted to, because the credentials are not wired into its container.

### 3.2 Network and containers

All containers live on a Docker bridge network named `ztdm-net` on the `172.22.0.0/16` subnet. We ran `docker inspect` on the live system to get the exact assignments for this report (Table 1). The IPs are dynamic — Docker hands them out in start order — but the names are stable, and services talk to each other by name (`http://auth-service:8001`), not by IP.

**Table 1. Live container-to-IP mapping (captured 2026-04-16)**

| Container | IP (ztdm-net) | Role |
|---|---|---|
| `ztdm-gateway-1` | 172.22.0.12 | Public entry, reverse proxy |
| `ztdm-auth-service-1` | 172.22.0.10 | Issues JWTs, verifies logins |
| `ztdm-user-service-1` | 172.22.0.8 | Profile CRUD |
| `ztdm-order-service-1` | 172.22.0.9 | Order lifecycle |
| `ztdm-payment-service-1` | 172.22.0.11 | Payment processing |
| `ztdm-policy-engine-1` | 172.22.0.2 | Trust scoring + WS broadcast |
| `ztdm-dashboard-1` | 172.22.0.5 | React UI |
| `172.22.0.1` | (bridge gateway) | Host-originated traffic gets this source IP after NAT |

That last row is the one that confused us the most during debugging. When a request arrives at the gateway from our browser on the host, the source IP is `172.22.0.1` — Docker's bridge gateway — because the traffic is NAT'd in. We ended up writing two sentences of comments in `gateway/main.py:78-80` to remind ourselves.

### 3.3 Data isolation

Each of the four business services has its own Postgres container, its own credentials, its own database name. This is the database-per-service pattern from Newman [5]. It costs us storage and means we have to think harder about cross-service queries (there are none — all cross-service reads go through the public API, which re-authenticates). The upside is that a breach in `order-service` cannot leak payment data.

---

## 4. Implementation

We will go service by service, but in far less depth than the code comments. Everything here points at the file and line where the real logic lives.

### 4.1 API Gateway (`gateway/main.py`)

The gateway is a single catch-all proxy. Requests come in on 8000, the URL prefix is matched against a small `ROUTE_TABLE` dict, and the request is forwarded via `httpx.AsyncClient`. Three things the gateway does that matter:

**Rate limiting.** We use a per-IP sliding window (60 requests / 60 seconds, `gateway/main.py:83-96`). When a client busts the limit, we fire a `rate_limit_hit` event to the policy engine (−10 to trust score) and reject with 429. We picked in-memory state for simplicity; in production this would be Redis.

**Suspicious payload detection.** On POST/PUT/PATCH bodies we substring-match against a small list of attack patterns (`gateway/main.py:50-56`): `' or 1=1`, `<script`, `../`, `drop table`, `${jndi:`. A match fires a `suspicious_payload` event (−20) but does *not* block — the policy engine takes care of blocking on the next request via the score. This is a deliberate design choice: we keep the gateway fast and let the policy engine decide.

**IP forwarding.** We inject `X-Forwarded-For` (`gateway/main.py:167`) so downstream services see the original caller, not the gateway. Without this, every service would see `172.22.0.12` (the gateway) as the source IP and trust scoring would collapse into a single bucket.

### 4.2 Auth Service (`auth-service/main.py`)

Standard JWT issuer. Passwords are hashed with bcrypt (`passlib` default cost), JWT expiry is 30 minutes, algorithm is HS256. On service startup we seed a default admin (`username=admin`, `password=admin123`, `auth-service/main.py:52-66`) so the demo has something to log into. Failed logins emit a `failed_auth` event (−15); successful ones emit `successful_auth` (+5). The event carries the client IP, not the username, because trust is scored per caller and not per account.

### 4.3 Policy Engine (`policy-engine/main.py`)

This is the only service we would call academic; the others are infrastructure. The whole thing is 283 lines.

**State.** One `defaultdict` keyed by IP, each entry storing a score, a 50-entry rolling event log, and a `blocked_at` timestamp. New IPs start at 100.

**Score table** (from `policy-engine/main.py:49-55`):

| Event | Δ |
|---|---|
| `failed_auth` | −15 |
| `rate_limit_hit` | −10 |
| `suspicious_payload` | −20 |
| `successful_auth` | +5 |
| `normal_request` | +1 |

Scores are clamped to `[0, 100]`. When score drops under 30 (`BLOCK_THRESHOLD`), the `/trust/check` endpoint starts returning `trusted: false`, and every service refuses to serve that IP.

**Recovery loop.** A background asyncio task (`score_recovery_loop`, `policy-engine/main.py:113-132`) wakes every 60 seconds and nudges every score that's below 100 up by +2. This models the idea that a one-off bad request should fade over time — an IP that mistyped a password ten minutes ago does not stay in purgatory forever.

**WebSocket fanout.** The `ConnectionManager` class (`policy-engine/main.py:74-96`) tracks dashboard clients. On every score change, we broadcast a JSON message over every open socket. Dead connections get cleaned up lazily by catching exceptions on send.

### 4.4 Business services (user, order, payment)

These are deliberately small and similar. Each one is a FastAPI app with:

- its own Postgres via SQLAlchemy
- a `require_auth` dependency from `shared/auth_middleware.py` on every protected route
- its own trust events reported back to the engine

Order-service calls user-service to check the owner exists before creating an order. Payment-service calls order-service to verify the order belongs to the user making the payment. Each of those internal calls uses a 5-minute service-identity JWT (`shared/service_token.py`), not the user's token. The reason: the user's token says "this is admin"; the service token says "this is order-service acting on behalf of admin". Mixing them felt like a recipe for confused-deputy bugs, so we kept them separate.

### 4.5 Shared middleware (`shared/auth_middleware.py`)

This is the file every service imports. The `require_auth` dependency (lines 120-168) is where Zero Trust actually happens on every request:

```python
# 1. Decode + verify JWT (cryptographic)
payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
# 2. Check trust score (behavioural) — calls policy engine
is_trusted = await check_trust_score(client_ip, service_name)
if not is_trusted:
    raise HTTPException(403, "Access denied by Zero Trust policy engine")
# 3. Emit sampled positive signal so the dashboard sees activity
if random.random() < NORMAL_REQUEST_SAMPLE_RATE:
    asyncio.create_task(report_normal_request(client_ip))
```

Two small engineering decisions here. First, we sample the positive `normal_request` events at 50%. If every request fired a WS broadcast, the dashboard got swamped during the simulator runs. Second, the policy-engine call fails open in dev (`shared/auth_middleware.py:64-68`). In production we would flip that to fail-closed — a comment says so and we agreed not to "fix" it for the demo.

### 4.6 Dashboard (`dashboard/src/App.jsx`)

The dashboard is React + Recharts + a raw WebSocket to `ws://localhost:8005/ws`. It has three tabs:

- **Live Dashboard.** Per-IP trust cards with colour coding (green ≥70, amber ≥40, red <40), a score-history chart, a filterable real-time event log, and a quick login-test form so you can drop your own trust score on camera.
- **Verification Flow.** A visual breakdown of the five checks that happen on a single authenticated request (rate limit → JWT → trust score → service token → resource ownership). This is what we show in the viva to explain the system without opening a terminal.
- **Microservices.** A catalogue of the six services, one card each, listing port, owner roll-number, responsibilities, and the trust events that service emits.

The attack simulator on the first tab fires fixed event sequences at the policy engine — a brute-force run is five consecutive `failed_auth` events which takes a score from 100 to 25 and instantly flips the card red. This is the single most useful demo we built.

---

## 5. Zero-Trust Enforcement: A Worked Example

Let us trace exactly what happens when a logged-in admin POSTs to `/orders`. We captured the actual log lines for this from `docker compose logs policy-engine` on 2026-04-16 at 06:17 UTC.

1. **Browser → Gateway** (`POST /orders`). Gateway pulls the client IP. Because the request came from the host, the IP is `172.22.0.1`. Rate check passes (<60/min). No suspicious substring in the JSON body. The gateway injects `X-Forwarded-For: 172.22.0.1` and forwards to `http://order-service:8003/orders`.
2. **Gateway → Policy Engine** (fire-and-forget `normal_request`). Logged as `172.22.0.1:34360 - "POST /trust/event HTTP/1.1" 200 OK`. Score for `172.22.0.1` ticks +1.
3. **Order Service `require_auth`.** JWT verified (signature + expiry). Middleware calls `GET /trust/check?ip=172.22.0.1&service=admin`. Policy engine returns `{trusted: true, score: 100}`. Logged as `172.22.0.8:54490 - "GET /trust/check?ip=172.22.0.1&service=demo_6864"`.
4. **Order Service → User Service.** Order-service needs to confirm the user exists. It mints a *service* JWT (not the admin's JWT) with `sub=order-service`, `role=service`, 5-minute expiry, and calls `GET /users/admin`. The middleware on user-service runs again — this time the caller IP is `172.22.0.9` (order-service's container IP). Policy engine is asked, returns trusted.
5. **User Service responds.** Emits its own `normal_request`. Score for `172.22.0.9` ticks +1.
6. **Order row inserted, 201 returned to gateway, gateway returns it to browser.**

If any of those checks had failed, the 403 would have been raised at that hop without even reading the database. In step 3 for example, if the score was below 30, the order-service never queries its Postgres — it returns `403 Access denied by Zero Trust policy engine` and that is the end of it.

What's worth noticing: the same request touches the policy engine three separate times in one transaction, from three different service IPs. That is the "never trust, always verify" principle made concrete.

---

## 6. Demonstration and Results

### 6.1 The four IPs on the live dashboard

At the time of our viva capture, the dashboard shows four IPs. They are not the four business services — they are the four distinct *callers* the policy engine has seen. This caught a classmate reviewing our work off-guard, so we want to be explicit:

- `172.22.0.1` — host-originated traffic (our browser, our curl, the simulator) NAT'd through the bridge.
- `172.22.0.9` — `order-service` making east-west calls to user-service.
- `172.22.0.11` — `payment-service` doing the same to order-service.
- `172.18.0.1` — traffic from a *different* Docker bridge. We did not initially put it there. It turned out to be a leftover simulator container we had run outside `docker compose`. Our own system caught it and started scoring it down, which, honestly, made us feel better about the design working.

### 6.2 Brute-force run

We triggered the dashboard's "Brute-Force Attack" button against `172.18.0.1` (the already-suspect IP). Five `failed_auth` events at −15 each dropped the score from 100 to 25 in under a second. The policy engine broadcast each update over WebSocket; the dashboard chart redrew in real time; the card flipped from green to red and the status label moved from `TRUSTED` through `DEGRADED` to `AT RISK`. When we then tried to hit `/orders` from that IP with a valid JWT, we got `403 Access denied by Zero Trust policy engine` — which is exactly what we wanted. Valid identity, bad reputation, no access.

Sixty seconds later the recovery loop kicked in and the score ticked up +2. After roughly 18 minutes the score would have been fully restored, but we hit the dashboard's "Reset trust score" button for the next demo and skipped the wait.

### 6.3 Log excerpt

One raw log segment captured with `docker compose logs --tail 40 policy-engine`:

```
172.22.0.1:34360  POST /trust/event            200 OK   (normal_request from gateway)
172.22.0.12:39520 POST /trust/event            200 OK   (normal_request from gateway)
172.22.0.10:39376 POST /trust/event            200 OK   (successful_auth from auth-service)
172.22.0.8:54490  GET  /trust/check?ip=172.22.0.1&service=demo_6864   200 OK
172.22.0.9:42010  GET  /trust/check?ip=172.22.0.1&service=demo_6864   200 OK
172.22.0.8:54492  GET  /trust/check?ip=172.22.0.9&service=order-service 200 OK
```

Six lines, one user action — a single authenticated request fans out into three trust-check hops and three event emissions. That shape is the whole point of the architecture.

---

## 7. Limitations and Future Work

We want to be honest about what this is not.

**In-memory trust store.** Restart `policy-engine` and every score resets to 100. A production deployment would back this by Redis, and would also persist the event log to something queryable like PostgreSQL or a time-series store.

**IP-based identity.** The whole scoring model keys on source IP. NAT collapses many callers into one bucket — that is exactly why `172.22.0.1` aggregates everything coming from the host in our setup. A production system would use mTLS with SPIFFE IDs, or at minimum a signed client identifier propagated through the call chain, so that identity is not tied to network topology.

**No BFT.** Lamport et al. [3] prove that with *n* participants, up to ⌊(n−1)/3⌋ can be Byzantine and agreement is still possible. We did not implement distributed policy agreement. If the policy engine is compromised, the whole trust model collapses. A real ZT deployment would either distribute policy decisions (PDPs) across a quorum or accept the policy engine as a high-trust single point and harden it separately.

**Fail-open policy check.** If the policy engine becomes unreachable, our middleware returns `true` (allow). That is fine for a classroom demo — nobody wants a broken network to brick the whole system during viva. In production this would be fail-closed with a short grace window.

**Single Docker host.** Everything runs on one machine. There is no cross-host networking, no real service mesh, no sidecar proxies. Istio or Linkerd would be the next step.

**Password policy.** Default admin is `admin / admin123`. Obvious. We left it for the demo and documented it.

Future work would swap the in-memory store for Redis, add mTLS between services, replace IP-based scoring with SPIFFE-style workload identity, and turn the `SCORE_DELTAS` table into a configurable policy file rather than a Python dict.

---

## 8. Conclusion

What we set out to answer in §1.1 — can we actually make "never trust, always verify" work in a small microservices system without the latency or complexity eating us alive — we can answer with a cautious yes. Every protected route in every service goes through the same middleware, every request gets cryptographic and behavioural checks, and the dashboard lets us watch the whole system breathe. The trust engine is small on purpose; it is also the piece we spent the most time on, and the piece that most directly carries an idea from the DTMS literature [4] into running code.

If we ran this again, we would start with mTLS and a real service mesh from day one, because retrofitting workload identity onto IP-based scoring is, in hindsight, the single most awkward part of the system.

---

## 9. References

[1] S. Rose, O. Borchert, S. Mitchell, and S. Connelly, *Zero Trust Architecture*, NIST Special Publication 800-207, National Institute of Standards and Technology, Aug. 2020. DOI: 10.6028/NIST.SP.800-207. Available: https://csrc.nist.gov/pubs/sp/800/207/final

[2] J. Kindervag, *No More Chewy Centers: Introducing the Zero Trust Model of Information Security*, Forrester Research, Cambridge, MA, 2010. Available: https://media.paloaltonetworks.com/documents/Forrester-No-More-Chewy-Centers.pdf

[3] L. Lamport, R. Shostak, and M. Pease, "The Byzantine Generals Problem," *ACM Transactions on Programming Languages and Systems*, vol. 4, no. 3, pp. 382–401, Jul. 1982. DOI: 10.1145/357172.357176.

[4] M. Blaze, J. Feigenbaum, and J. Lacy, "Decentralized Trust Management," in *Proc. 17th IEEE Symposium on Security and Privacy*, Oakland, CA, May 1996, pp. 164–173.

[5] S. Newman, *Building Microservices: Designing Fine-Grained Systems*, 2nd ed. Sebastopol, CA: O'Reilly Media, 2021.

[6] M. Jones, J. Bradley, and N. Sakimura, *JSON Web Token (JWT)*, IETF RFC 7519, May 2015. Available: https://datatracker.ietf.org/doc/html/rfc7519

[7] R. T. Fielding, "Architectural Styles and the Design of Network-based Software Architectures," Ph.D. dissertation, Univ. of California, Irvine, 2000, ch. 5. Available: https://roy.gbiv.com/pubs/dissertation/top.htm

[8] Docker Inc., *Networking Overview*, Docker Documentation, 2024. Available: https://docs.docker.com/engine/network/

[9] S. Ramírez, *FastAPI Documentation*, 2024. Available: https://fastapi.tiangolo.com/

---

## Appendix A: API Endpoint Summary

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| POST | `/auth/register` | — | Register a new user |
| POST | `/auth/login` | — | Authenticate, receive JWT |
| POST | `/auth/verify` | — | Validate a JWT |
| GET  | `/auth/me` | JWT | Current user info |
| GET  | `/users/me` | JWT | Own profile |
| PUT  | `/users/me` | JWT | Update own profile |
| GET  | `/users/{username}` | JWT | Profile by username |
| GET  | `/users` | admin | List all |
| POST | `/orders` | JWT | Place order |
| GET  | `/orders` | JWT | List own orders |
| GET  | `/orders/{id}` | JWT | Order details |
| DELETE | `/orders/{id}` | JWT | Cancel order |
| POST | `/payments` | JWT | Process payment |
| GET  | `/payments/mine` | JWT | List own payments |
| POST | `/payments/{id}/refund` | admin | Refund |
| GET  | `/trust/check` | — | Is IP trusted? |
| POST | `/trust/event` | — | Record event |
| GET  | `/trust/scores` | — | Snapshot of all IPs |
| GET  | `/trust/logs/{ip}` | — | Event log for IP |
| DELETE | `/trust/reset/{ip}` | — | Reset score |
| GET  | `/health` | — | Gateway + upstream health |

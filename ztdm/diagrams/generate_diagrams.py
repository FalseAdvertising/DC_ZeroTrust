"""
diagrams/generate_diagrams.py
Produces the four architecture PNGs embedded in the ZTDM technical report.

Run:   python3 diagrams/generate_diagrams.py
Output: diagrams/{01_system,02_request_flow,03_trust_lifecycle,04_multi_service_events}.png
"""

import os

import matplotlib.pyplot as plt
import matplotlib.patches as mpatches
from matplotlib.patches import FancyBboxPatch, FancyArrowPatch, Rectangle
from matplotlib.lines import Line2D

HERE = os.path.dirname(os.path.abspath(__file__))

# ── Palette (matches the dashboard theme) ────────────────────────────────────
NAVY       = "#1F3864"
ACCENT     = "#2D6CDF"
PURPLE     = "#7C3AED"
TEAL       = "#10B981"
AMBER      = "#F59E0B"
CORAL      = "#EF4444"
GRAY_LIGHT = "#E5E7EB"
GRAY_MID   = "#9CA3AF"
INK        = "#111827"
PAPER      = "#FFFFFF"


def _box(ax, x, y, w, h, label, fill, edge=NAVY, text_color="white",
         fontsize=9, bold=True, rounded=0.12):
    box = FancyBboxPatch(
        (x, y), w, h,
        boxstyle=f"round,pad=0.02,rounding_size={rounded}",
        linewidth=1.4, facecolor=fill, edgecolor=edge,
    )
    ax.add_patch(box)
    ax.text(
        x + w / 2, y + h / 2, label,
        ha="center", va="center",
        fontsize=fontsize, color=text_color,
        weight="bold" if bold else "normal",
    )


def _arrow(ax, x1, y1, x2, y2, color=NAVY, width=1.4, style="-|>",
           label=None, label_offset=(0, 0.15), fontsize=7, curvature=0.0,
           label_bg=PAPER):
    arrow = FancyArrowPatch(
        (x1, y1), (x2, y2),
        arrowstyle=style, mutation_scale=14,
        linewidth=width, color=color,
        connectionstyle=f"arc3,rad={curvature}",
    )
    ax.add_patch(arrow)
    if label:
        mx, my = (x1 + x2) / 2 + label_offset[0], (y1 + y2) / 2 + label_offset[1]
        ax.text(mx, my, label, ha="center", va="center",
                fontsize=fontsize, color=INK,
                bbox=dict(facecolor=label_bg, edgecolor="none",
                          boxstyle="round,pad=0.15"))


# ─────────────────────────────────────────────────────────────────────────────
#  Diagram 1 — System architecture
# ─────────────────────────────────────────────────────────────────────────────

def draw_system_architecture():
    fig, ax = plt.subplots(figsize=(12, 8), dpi=150)
    ax.set_xlim(0, 14)
    ax.set_ylim(0, 9)
    ax.axis("off")
    ax.set_facecolor(PAPER)

    ax.text(7, 8.55, "ZTDM — System Architecture",
            ha="center", fontsize=15, weight="bold", color=NAVY)
    ax.text(7, 8.15,
            "Six microservices behind a single gateway, coordinated by a central Policy Engine",
            ha="center", fontsize=9.5, color=GRAY_MID, style="italic")

    # Outside
    _box(ax, 0.3, 6.6, 2.6, 1.0, "Browser / curl\n(external client)",
         fill="#EEF2FF", edge=GRAY_MID, text_color=INK, fontsize=9)

    # Gateway
    _box(ax, 4.0, 6.6, 2.6, 1.0, "API Gateway :8000\n(FastAPI + httpx)",
         fill=NAVY, fontsize=10)

    # Policy Engine
    _box(ax, 10.8, 6.6, 2.8, 1.0, "Policy Engine :8005\n(trust scoring + WS)",
         fill=PURPLE, fontsize=10)

    # Auth
    _box(ax, 0.4, 4.2, 2.4, 0.9, "Auth Service\n:8001", fill=ACCENT, fontsize=9)
    _box(ax, 0.4, 3.05, 2.4, 0.9, "postgres-auth",
         fill="#E0E7FF", edge=GRAY_MID, text_color=INK, fontsize=8, bold=False)

    _box(ax, 3.3, 4.2, 2.4, 0.9, "User Service\n:8002", fill=ACCENT, fontsize=9)
    _box(ax, 3.3, 3.05, 2.4, 0.9, "postgres-user",
         fill="#E0E7FF", edge=GRAY_MID, text_color=INK, fontsize=8, bold=False)

    _box(ax, 6.2, 4.2, 2.4, 0.9, "Order Service\n:8003", fill=ACCENT, fontsize=9)
    _box(ax, 6.2, 3.05, 2.4, 0.9, "postgres-order",
         fill="#E0E7FF", edge=GRAY_MID, text_color=INK, fontsize=8, bold=False)

    _box(ax, 9.1, 4.2, 2.4, 0.9, "Payment Service\n:8004", fill=ACCENT, fontsize=9)
    _box(ax, 9.1, 3.05, 2.4, 0.9, "postgres-payment",
         fill="#E0E7FF", edge=GRAY_MID, text_color=INK, fontsize=8, bold=False)

    # Dashboard
    _box(ax, 11.6, 4.2, 2.0, 0.9, "Dashboard :3000\n(React + Recharts)",
         fill=TEAL, fontsize=8)

    # shared middleware note
    _box(ax, 3.3, 1.55, 5.3, 0.9,
         "shared/auth_middleware.py  —  JWT verify + /trust/check + sampled /trust/event",
         fill=AMBER, fontsize=9, text_color=INK)

    # Flows
    _arrow(ax, 1.6, 6.6, 4.0, 7.1, color=GRAY_MID, label="HTTP",
           fontsize=7, label_offset=(0, 0.15))
    _arrow(ax, 6.6, 7.0, 10.8, 7.0, color=NAVY, label="events",
           fontsize=7, label_offset=(0, 0.15))
    _arrow(ax, 5.1, 6.6, 1.6, 5.15, color=NAVY, label="/auth",
           fontsize=7, curvature=-0.15)
    _arrow(ax, 5.3, 6.6, 4.5, 5.15, color=NAVY, label="/users",
           fontsize=7, curvature=-0.1)
    _arrow(ax, 5.5, 6.6, 7.4, 5.15, color=NAVY, label="/orders",
           fontsize=7, curvature=0.1)
    _arrow(ax, 5.7, 6.6, 10.2, 5.15, color=NAVY, label="/payments",
           fontsize=7, curvature=0.15)

    # DBs
    for x in [1.6, 4.5, 7.4, 10.3]:
        _arrow(ax, x, 4.2, x, 3.95, color=GRAY_MID, style="-", width=1)

    # Dashboard WS
    _arrow(ax, 12.6, 6.6, 12.6, 5.1, color=TEAL, label="WebSocket",
           fontsize=7, curvature=0.0)

    # middleware belongs to every service
    for x in [1.6, 4.5, 7.4, 10.3]:
        _arrow(ax, x, 4.2, 5.95, 2.45, color=AMBER, style="-", width=0.7)

    # Policy engine events from services
    for x in [1.6, 4.5, 7.4, 10.3]:
        _arrow(ax, x, 5.1, 12.2, 6.65, color=PURPLE, style="->",
               width=0.8, curvature=0.25)
    ax.text(11.6, 5.95, "POST /trust/event", color=PURPLE, fontsize=7,
            style="italic", ha="center")

    # Legend
    legend_items = [
        mpatches.Patch(color=NAVY, label="Gateway (public entry)"),
        mpatches.Patch(color=ACCENT, label="Domain service + DB"),
        mpatches.Patch(color=PURPLE, label="Policy Engine (trust)"),
        mpatches.Patch(color=TEAL, label="Dashboard (observer)"),
        mpatches.Patch(color=AMBER, label="Shared Zero-Trust middleware"),
    ]
    ax.legend(handles=legend_items, loc="lower center", ncol=5,
              fontsize=8, frameon=False, bbox_to_anchor=(0.5, -0.02))

    plt.tight_layout()
    out = os.path.join(HERE, "01_system.png")
    fig.savefig(out, bbox_inches="tight", facecolor=PAPER)
    plt.close(fig)
    return out


# ─────────────────────────────────────────────────────────────────────────────
#  Diagram 2 — Request flow / sequence diagram
# ─────────────────────────────────────────────────────────────────────────────

def draw_request_flow():
    fig, ax = plt.subplots(figsize=(12, 8), dpi=150)
    ax.set_xlim(0, 14)
    ax.set_ylim(0, 10)
    ax.axis("off")
    ax.set_facecolor(PAPER)

    ax.text(7, 9.5, "Zero Trust Request Flow  —  GET /orders",
            ha="center", fontsize=15, weight="bold", color=NAVY)
    ax.text(7, 9.1,
            "Every hop re-verifies: nothing is trusted just because it came from inside the network",
            ha="center", fontsize=9.5, color=GRAY_MID, style="italic")

    # Swim-lane headers
    lanes = [
        ("Client",           1.2, "#EEF2FF", INK),
        ("Gateway",          3.6, NAVY,      "white"),
        ("Auth Service",     6.0, ACCENT,    "white"),
        ("Order Service",    8.4, ACCENT,    "white"),
        ("User Service",    10.8, ACCENT,    "white"),
        ("Policy Engine",   13.2, PURPLE,    "white"),
    ]
    for label, x, fill, col in lanes:
        _box(ax, x - 1.0, 8.2, 2.0, 0.55, label, fill=fill,
             text_color=col, fontsize=9)
        ax.plot([x, x], [0.4, 8.2], color=GRAY_LIGHT, linewidth=1, zorder=0)

    # Steps (top→bottom)
    steps = [
        # (from_x, to_x, y, label, color)
        (1.2,  3.6, 7.7, "1. GET /orders  (Bearer JWT)", INK),
        (3.6,  3.6, 7.2, "2. gateway rate-limit check", NAVY),
        (3.6,  8.4, 6.8, "3. proxy /orders → order-service", NAVY),
        (8.4, 13.2, 6.3, "4. check_trust(ip)", PURPLE),
        (13.2, 8.4, 5.9, "← trusted: true", PURPLE),
        (8.4,  8.4, 5.4, "5. jwt.decode(token, SECRET)", ACCENT),
        (8.4, 10.8, 4.9, "6. GET /users/{owner_id}", ACCENT),
        (10.8,10.8, 4.4, "7. jwt.decode again (independent!)", ACCENT),
        (10.8,13.2, 3.9, "8. check_trust(ip)", PURPLE),
        (13.2,10.8, 3.5, "← trusted: true", PURPLE),
        (10.8,13.2, 3.0, "9. report normal_request (sampled 50%)", PURPLE),
        (10.8, 8.4, 2.55, "← user payload", ACCENT),
        (8.4,  3.6, 2.05, "← 200 OK  + orders[]", NAVY),
        (3.6, 13.2, 1.55, "10. gateway emits normal_request", PURPLE),
        (3.6,  1.2, 1.05, "← 200 OK   (JSON)", INK),
    ]

    for x1, x2, y, label, color in steps:
        if x1 == x2:
            # self loop
            _arrow(ax, x1 + 0.15, y + 0.1, x1 + 0.5, y - 0.1,
                   color=color, curvature=0.8, width=1.2)
            ax.text(x1 + 0.6, y, label, fontsize=8, color=INK, va="center")
        else:
            _arrow(ax, x1, y, x2, y, color=color, width=1.3)
            mx = (x1 + x2) / 2
            ax.text(mx, y + 0.12, label, ha="center", fontsize=8,
                    color=INK, bbox=dict(facecolor=PAPER, edgecolor="none",
                                         boxstyle="round,pad=0.1"))

    # Footnote
    ax.text(7, 0.25,
            "Key insight: steps 5 and 7 re-decode the JWT independently — "
            "no service trusts 'it came from inside the Docker network'.",
            ha="center", fontsize=8.5, color=GRAY_MID, style="italic")

    plt.tight_layout()
    out = os.path.join(HERE, "02_request_flow.png")
    fig.savefig(out, bbox_inches="tight", facecolor=PAPER)
    plt.close(fig)
    return out


# ─────────────────────────────────────────────────────────────────────────────
#  Diagram 3 — Trust score lifecycle
# ─────────────────────────────────────────────────────────────────────────────

def draw_trust_lifecycle():
    fig, ax = plt.subplots(figsize=(12, 7), dpi=150)
    ax.set_xlim(0, 14)
    ax.set_ylim(0, 8.5)
    ax.axis("off")
    ax.set_facecolor(PAPER)

    ax.text(7, 8.0, "Trust Score Lifecycle  —  per-IP finite state model",
            ha="center", fontsize=15, weight="bold", color=NAVY)
    ax.text(7, 7.55,
            "Scores start at 100, drift with behaviour, recover on idle, and quarantine below 30",
            ha="center", fontsize=9.5, color=GRAY_MID, style="italic")

    # Three state circles
    states = [
        ("TRUSTED",  "score ≥ 70",   2.5, 4.0, TEAL),
        ("DEGRADED", "30 ≤ score < 70", 7.0, 4.0, AMBER),
        ("BLOCKED",  "score < 30",   11.5, 4.0, CORAL),
    ]
    for name, band, cx, cy, col in states:
        circle = plt.Circle((cx, cy), 1.25, color=col, zorder=2)
        ax.add_patch(circle)
        ax.text(cx, cy + 0.25, name, ha="center", va="center",
                fontsize=12, color="white", weight="bold")
        ax.text(cx, cy - 0.3, band, ha="center", va="center",
                fontsize=9, color="white")

    # Event deltas — inputs that drive transitions
    deltas = [
        ("+5  successful_auth",         TEAL),
        ("+1  normal_request",          TEAL),
        ("-10 rate_limit_hit",          AMBER),
        ("-15 failed_auth",             AMBER),
        ("-20 suspicious_payload",      CORAL),
        ("-25 unauthorized_access",     CORAL),
        ("+2  idle recovery (60 s)",    GRAY_MID),
    ]
    _box(ax, 0.3, 0.4, 3.6, 2.2, "", fill="#F9FAFB",
         edge=GRAY_LIGHT, text_color=INK, rounded=0.06)
    ax.text(2.1, 2.45, "Event deltas", ha="center",
            fontsize=10, color=NAVY, weight="bold")
    for i, (label, col) in enumerate(deltas):
        ax.text(0.5, 2.05 - i * 0.25, "●", color=col, fontsize=12, va="center")
        ax.text(0.85, 2.05 - i * 0.25, label, fontsize=8.5, color=INK, va="center")

    # Transitions between states
    _arrow(ax, 3.75, 4.0, 5.75, 4.0,
           color=AMBER, width=1.6, label="score drops", fontsize=8)
    _arrow(ax, 5.75, 3.7, 3.75, 3.7,
           color=TEAL, width=1.6, label="recovery / +events",
           fontsize=8, curvature=-0.2)
    _arrow(ax, 8.25, 4.0, 10.25, 4.0,
           color=CORAL, width=1.6, label="score < 30", fontsize=8)
    _arrow(ax, 10.25, 3.7, 8.25, 3.7,
           color=TEAL, width=1.6, label="admin reset / decay",
           fontsize=8, curvature=-0.2)

    # Consequence box
    _box(ax, 4.5, 0.4, 9.2, 1.6,
         "Consequence of BLOCKED:\n"
         "• every service's auth-middleware calls check_trust() → trusted=False → 403\n"
         "• the IP is effectively quarantined system-wide without touching its JWT",
         fill=NAVY, fontsize=9.5, text_color="white")

    plt.tight_layout()
    out = os.path.join(HERE, "03_trust_lifecycle.png")
    fig.savefig(out, bbox_inches="tight", facecolor=PAPER)
    plt.close(fig)
    return out


# ─────────────────────────────────────────────────────────────────────────────
#  Diagram 4 — Multi-service event flow (the demo-ready fix)
# ─────────────────────────────────────────────────────────────────────────────

def draw_multi_service_events():
    fig, ax = plt.subplots(figsize=(12, 7.5), dpi=150)
    ax.set_xlim(0, 14)
    ax.set_ylim(0, 9)
    ax.axis("off")
    ax.set_facecolor(PAPER)

    ax.text(7, 8.5, "Multi-Service Event Propagation  —  one click → six services lit",
            ha="center", fontsize=15, weight="bold", color=NAVY)
    ax.text(7, 8.1,
            "'Happy Path Demo' button triggers a real E2E chain; every hop emits a "
            "tagged trust event",
            ha="center", fontsize=9.5, color=GRAY_MID, style="italic")

    # Left — dashboard button
    _box(ax, 0.3, 5.5, 2.6, 1.0, "Dashboard\n▶ Happy Path Demo",
         fill=TEAL, fontsize=10)

    # Gateway
    _box(ax, 4.0, 5.5, 2.2, 1.0, "Gateway\nSERVICE_NAME=gateway",
         fill=NAVY, fontsize=9)

    # Vertical service column (each emits its own event)
    services = [
        ("Auth Service",     "SERVICE_NAME=auth-service",    7.5, ACCENT, "successful_auth (+5)"),
        ("User Service",     "SERVICE_NAME=user-service",    6.0, ACCENT, "normal_request (+1)"),
        ("Order Service",    "SERVICE_NAME=order-service",   4.5, ACCENT, "normal_request (+1)"),
        ("Payment Service",  "SERVICE_NAME=payment-service", 3.0, ACCENT, "normal_request (+1)"),
    ]
    for name, env, y, col, evt in services:
        _box(ax, 7.5, y - 0.45, 2.6, 0.9, f"{name}\n{env}", fill=col, fontsize=8.5)
        ax.text(10.4, y, "→", color=GRAY_MID, fontsize=14, va="center")
        _box(ax, 10.7, y - 0.35, 2.9, 0.7, evt, fill="#F3F4F6",
             edge=GRAY_MID, text_color=INK, fontsize=8.5, bold=False)

    # Gateway emits its own event
    _box(ax, 4.0, 2.5, 2.2, 0.85, "Gateway emits\nnormal_request (+1)",
         fill=NAVY, fontsize=8.5)

    # Flow: dashboard → gateway → services
    _arrow(ax, 2.9, 6.0, 4.0, 6.0, color=NAVY, width=1.6,
           label="register/login/orders/payments", fontsize=7.5)
    for y in [7.5, 6.0, 4.5, 3.0]:
        _arrow(ax, 6.2, 6.0, 7.5, y, color=ACCENT, width=1.0, curvature=0.1)

    # All events converge on Policy Engine
    _box(ax, 10.4, 0.8, 3.2, 1.1, "Policy Engine\nbroadcast({service: ...})",
         fill=PURPLE, fontsize=10)
    for y in [7.5, 6.0, 4.5, 3.0]:
        _arrow(ax, 13.6, y, 12.0, 1.9, color=PURPLE, width=0.9,
               curvature=0.25, style="->")
    _arrow(ax, 5.1, 2.5, 10.4, 1.3, color=PURPLE, width=0.9,
           curvature=-0.2, style="->")

    # Back to dashboard
    _box(ax, 0.3, 0.8, 3.2, 1.1, "Dashboard\nWebSocket consumer",
         fill=TEAL, fontsize=10)
    _arrow(ax, 10.4, 1.3, 3.5, 1.3, color=TEAL, width=1.4,
           label="WS score_update  {service, event, delta, ip}",
           fontsize=8, label_offset=(0, 0.2))

    # Callout
    ax.annotate(
        "The single surgical change:\n"
        "shared/auth_middleware.py now emits\n"
        "a tagged normal_request on every\n"
        "authenticated request. User / Order /\n"
        "Payment all light up for free.",
        xy=(7.5, 6.0), xytext=(0.3, 3.5),
        fontsize=8.5, color=INK,
        bbox=dict(boxstyle="round,pad=0.4", facecolor=AMBER,
                  edgecolor="none", alpha=0.9),
        arrowprops=dict(arrowstyle="->", color=AMBER, lw=1.4),
    )

    plt.tight_layout()
    out = os.path.join(HERE, "04_multi_service_events.png")
    fig.savefig(out, bbox_inches="tight", facecolor=PAPER)
    plt.close(fig)
    return out


if __name__ == "__main__":
    paths = [
        draw_system_architecture(),
        draw_request_flow(),
        draw_trust_lifecycle(),
        draw_multi_service_events(),
    ]
    for p in paths:
        print(f"  wrote {p}")

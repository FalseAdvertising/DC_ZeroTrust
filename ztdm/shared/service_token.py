"""
shared/service_token.py

Service-to-service authentication.

In Zero Trust, even internal services must prove their identity.
When the Order Service calls the Payment Service, it doesn't just
make a plain HTTP request — it attaches a signed JWT identifying
itself as "order-service" with role "service".

The receiving service verifies this token just like it would for a user token.
No service is implicitly trusted, even inside the Docker network.

Usage:
    from shared.service_token import ServiceTokenClient

    client = ServiceTokenClient(my_service_name="order-service")

    async def call_payment():
        headers = client.auth_headers()
        async with httpx.AsyncClient() as c:
            resp = await c.post("http://payment-service:8004/pay", headers=headers, json={...})
"""

import os
from datetime import datetime, timedelta, timezone
from jose import jwt


JWT_SECRET    = os.getenv("JWT_SECRET", "dev-secret-change-in-production")
JWT_ALGORITHM = os.getenv("JWT_ALGORITHM", "HS256")


class ServiceTokenClient:
    """
    Generates short-lived service identity tokens.
    Each token expires in 5 minutes — services must re-generate, not cache long-term.
    """

    def __init__(self, my_service_name: str):
        self.service_name = my_service_name

    def generate_token(self) -> str:
        now = datetime.now(timezone.utc)
        payload = {
            "sub": self.service_name,
            "service_name": self.service_name,
            "role": "service",
            "iat": now,
            "exp": now + timedelta(minutes=5),
        }
        return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)

    def auth_headers(self) -> dict:
        """Returns headers dict ready to pass to httpx."""
        return {"Authorization": f"Bearer {self.generate_token()}"}

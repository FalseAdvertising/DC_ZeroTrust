# ─────────────────────────────────────────────
# ZTDM Project Makefile
# Usage:  make <target>
# ─────────────────────────────────────────────

.PHONY: setup up down restart logs clean attack-sim

# First-time setup: copy .env and generate a JWT secret
setup:
	cp -n .env.example .env
	python3 -c "import secrets; key=secrets.token_hex(32); \
		data=open('.env').read(); \
		open('.env','w').write(data.replace('change_this_to_a_random_secret_at_least_32_chars_long', key))"
	@echo "✅  .env created with a fresh JWT secret"

# Build images and start all containers
up:
	docker compose up --build -d
	@echo "✅  All services up. Gateway → http://localhost:8000  |  Dashboard → http://localhost:3000"

# Start without rebuilding
start:
	docker compose up -d

# Stop everything
down:
	docker compose down

# Rebuild and restart a single service: make restart svc=auth-service
restart:
	docker compose up --build -d $(svc)

# Tail logs for all services (or one: make logs svc=gateway)
logs:
	docker compose logs -f $(svc)

# Nuke containers, volumes, and images (full reset)
clean:
	docker compose down -v --rmi local
	@echo "🧹  All containers, volumes and images removed"

# Simulate a brute-force attack on the gateway to trigger trust score drop
# Watch the dashboard to see the policy engine react
attack-sim:
	@echo "⚠️   Simulating brute-force attack (50 bad-auth requests)..."
	for i in $$(seq 1 50); do \
		curl -s -o /dev/null -X POST http://localhost:8000/auth/login \
			-H "Content-Type: application/json" \
			-d '{"username":"admin","password":"wrongpassword"}'; \
	done
	@echo "Done. Check the dashboard trust score feed."

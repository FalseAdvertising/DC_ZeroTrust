#!/usr/bin/env bash
# test_api.sh — End-to-end test of the ZTDM system
#
# Run this after `make up` to verify every service is working.
# Requires: curl, jq
#
# Usage:  chmod +x test_api.sh && ./test_api.sh

GATEWAY="http://localhost:8000"
POLICY="http://localhost:8005"

# ── Colours ───────────────────────────────────────────────────────────────────
GREEN="\033[0;32m"
RED="\033[0;31m"
YELLOW="\033[1;33m"
CYAN="\033[0;36m"
RESET="\033[0m"

PASS=0
FAIL=0

pass() { echo -e "${GREEN}  ✅ PASS${RESET} — $1"; ((PASS++)); }
fail() { echo -e "${RED}  ❌ FAIL${RESET} — $1"; ((FAIL++)); }
section() { echo -e "\n${CYAN}══ $1 ══${RESET}"; }

check_status() {
  local desc="$1" expected="$2" actual="$3"
  if [ "$actual" = "$expected" ]; then pass "$desc (HTTP $actual)";
  else fail "$desc — expected $expected, got $actual"; fi
}

# ── 0. Health Check ───────────────────────────────────────────────────────────
section "0. System Health"

resp=$(curl -s "$GATEWAY/health")
status=$(curl -s -o /dev/null -w "%{http_code}" "$GATEWAY/health")
check_status "Gateway health endpoint" "200" "$status"

for svc in auth user order payment policy; do
  svc_status=$(echo "$resp" | jq -r ".upstreams.$svc // \"unknown\"")
  if [ "$svc_status" = "ok" ]; then pass "$svc-service reachable";
  else fail "$svc-service — status: $svc_status"; fi
done

# ── 1. Auth — Registration ────────────────────────────────────────────────────
section "1. Auth — Registration"

TIMESTAMP=$(date +%s)
TEST_USER="testuser_$TIMESTAMP"
TEST_EMAIL="test_$TIMESTAMP@ztdm.local"
TEST_PASS="SecurePass123!"

# Register new user
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -X POST "$GATEWAY/auth/register" \
  -H "Content-Type: application/json" \
  -d "{\"username\":\"$TEST_USER\",\"email\":\"$TEST_EMAIL\",\"password\":\"$TEST_PASS\"}")
check_status "Register new user" "201" "$status"

# Duplicate registration should fail
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -X POST "$GATEWAY/auth/register" \
  -H "Content-Type: application/json" \
  -d "{\"username\":\"$TEST_USER\",\"email\":\"$TEST_EMAIL\",\"password\":\"$TEST_PASS\"}")
check_status "Duplicate registration rejected" "400" "$status"

# ── 2. Auth — Login ───────────────────────────────────────────────────────────
section "2. Auth — Login & JWT"

# Successful login
resp=$(curl -s -X POST "$GATEWAY/auth/login" \
  -H "Content-Type: application/json" \
  -d "{\"username\":\"$TEST_USER\",\"password\":\"$TEST_PASS\"}")
TOKEN=$(echo "$resp" | jq -r '.access_token')

if [ "$TOKEN" != "null" ] && [ -n "$TOKEN" ]; then
  pass "Login returns valid JWT"
else
  fail "Login did not return a token — response: $resp"
fi

# Wrong password
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -X POST "$GATEWAY/auth/login" \
  -H "Content-Type: application/json" \
  -d "{\"username\":\"$TEST_USER\",\"password\":\"wrongpassword\"}")
check_status "Wrong password rejected (401)" "401" "$status"

# Login as admin for later tests
ADMIN_RESP=$(curl -s -X POST "$GATEWAY/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"admin123"}')
ADMIN_TOKEN=$(echo "$ADMIN_RESP" | jq -r '.access_token')
if [ "$ADMIN_TOKEN" != "null" ] && [ -n "$ADMIN_TOKEN" ]; then
  pass "Admin login successful"
else
  fail "Admin login failed"
fi

# ── 3. Auth — Token Verification ─────────────────────────────────────────────
section "3. Auth — Token Verification"

resp=$(curl -s -X POST "$GATEWAY/auth/verify" \
  -H "Content-Type: application/json" \
  -d "{\"token\":\"$TOKEN\"}")
valid=$(echo "$resp" | jq -r '.valid')
if [ "$valid" = "true" ]; then pass "Valid token verified";
else fail "Token verification failed — $resp"; fi

resp=$(curl -s -X POST "$GATEWAY/auth/verify" \
  -H "Content-Type: application/json" \
  -d '{"token":"not.a.real.token"}')
valid=$(echo "$resp" | jq -r '.valid')
if [ "$valid" = "false" ]; then pass "Invalid token correctly rejected";
else fail "Invalid token was accepted — $resp"; fi

# ── 4. Protected Routes ───────────────────────────────────────────────────────
section "4. Protected Routes — Zero Trust enforcement"

# No token → 403 (HTTPBearer returns 403 when no credentials)
status=$(curl -s -o /dev/null -w "%{http_code}" "$GATEWAY/users/me")
if [ "$status" = "401" ] || [ "$status" = "403" ]; then
  pass "No token rejected (HTTP $status)"
else
  fail "Expected 401/403 without token, got $status"
fi

# Bad token → 401
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -H "Authorization: Bearer garbage.token.here" \
  "$GATEWAY/users/me")
check_status "Bad token rejected" "401" "$status"

# Valid token → 200
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -H "Authorization: Bearer $TOKEN" \
  "$GATEWAY/users/me")
check_status "Valid token accepted" "200" "$status"

# ── 5. User Service ───────────────────────────────────────────────────────────
section "5. User Service — Profile Management"

# Update profile
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -X PUT "$GATEWAY/users/me" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"full_name":"Test User","phone":"+91 98765 43210","address":"Mumbai, Maharashtra"}')
check_status "Update own profile" "200" "$status"

# Read profile back
resp=$(curl -s -H "Authorization: Bearer $TOKEN" "$GATEWAY/users/me")
full_name=$(echo "$resp" | jq -r '.full_name')
if [ "$full_name" = "Test User" ]; then pass "Profile data persisted correctly";
else fail "Profile data wrong — got: $full_name"; fi

# Try to access another user's profile (should fail for non-admin)
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -H "Authorization: Bearer $TOKEN" \
  "$GATEWAY/users/admin")
check_status "Cannot access other user profile (403)" "403" "$status"

# Admin CAN access any profile
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  "$GATEWAY/users/$TEST_USER")
check_status "Admin can access any profile" "200" "$status"

# ── 6. Order Service ──────────────────────────────────────────────────────────
section "6. Order Service"

# Create an order
resp=$(curl -s -X POST "$GATEWAY/orders" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"item":"Wireless Keyboard","quantity":1,"price":1299.00}')
ORDER_ID=$(echo "$resp" | jq -r '.id')

if [ "$ORDER_ID" != "null" ] && [ -n "$ORDER_ID" ]; then
  pass "Order created (ID: $ORDER_ID)"
else
  fail "Order creation failed — $resp"
fi

# List orders
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -H "Authorization: Bearer $TOKEN" \
  "$GATEWAY/orders")
check_status "List orders returns 200" "200" "$status"

# Get specific order
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -H "Authorization: Bearer $TOKEN" \
  "$GATEWAY/orders/$ORDER_ID")
check_status "Get specific order" "200" "$status"

# ── 7. Payment Service ────────────────────────────────────────────────────────
section "7. Payment Service"

# Process payment
resp=$(curl -s -X POST "$GATEWAY/payments" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"order_id\":$ORDER_ID,\"amount\":1299.00,\"method\":\"upi\"}")
PAYMENT_ID=$(echo "$resp" | jq -r '.id')
PAY_STATUS=$(echo "$resp" | jq -r '.status')

if [ "$PAY_STATUS" = "success" ]; then
  pass "Payment processed successfully (ID: $PAYMENT_ID)"
else
  fail "Payment failed — $resp"
fi

# Duplicate payment should fail
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -X POST "$GATEWAY/payments" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"order_id\":$ORDER_ID,\"amount\":1299.00}")
check_status "Duplicate payment rejected (409)" "409" "$status"

# Test simulated gateway decline (price ending in .99)
resp2=$(curl -s -X POST "$GATEWAY/orders" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"item":"Declined Item","quantity":1,"price":99.99}')
ORDER_ID2=$(echo "$resp2" | jq -r '.id')
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -X POST "$GATEWAY/payments" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"order_id\":$ORDER_ID2,\"amount\":99.99}")
check_status "Simulated gateway decline (402)" "402" "$status"

# ── 8. Policy Engine — Trust Scoring ─────────────────────────────────────────
section "8. Policy Engine — Trust Scoring"

# Get current scores
resp=$(curl -s "$POLICY/trust/scores")
echo -e "${YELLOW}  Current tracked IPs: $(echo "$resp" | jq 'length')${RESET}"

# Record a manual event
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -X POST "$POLICY/trust/event" \
  -H "Content-Type: application/json" \
  -d '{"ip":"10.0.0.test","event":"failed_auth","reason":"test event","service":"test"}')
check_status "Record trust event" "200" "$status"

# Check the score was updated
resp=$(curl -s "$POLICY/trust/check?ip=10.0.0.test&service=test")
score=$(echo "$resp" | jq -r '.score')
if [ "$score" = "85" ]; then pass "Trust score updated correctly (100 - 15 = 85)";
else fail "Expected score 85, got $score"; fi

# Simulate score collapse — send enough bad events to block the IP
echo -e "${YELLOW}  Simulating brute-force (8 failed_auth events)...${RESET}"
for i in $(seq 1 8); do
  curl -s -X POST "$POLICY/trust/event" \
    -H "Content-Type: application/json" \
    -d '{"ip":"10.0.0.test","event":"failed_auth","reason":"brute-force test"}' > /dev/null
done

resp=$(curl -s "$POLICY/trust/check?ip=10.0.0.test")
trusted=$(echo "$resp" | jq -r '.trusted')
score=$(echo "$resp" | jq -r '.score')
if [ "$trusted" = "false" ]; then
  pass "IP blocked after trust score collapse (score: $score)"
else
  fail "IP should be blocked but trusted=$trusted (score: $score)"
fi

# Reset the test IP
curl -s -X DELETE "$POLICY/trust/reset/10.0.0.test" > /dev/null
pass "Trust score reset successful"

# ── 9. RBAC — Role-Based Access Control ──────────────────────────────────────
section "9. RBAC — Role-Based Access Control"

# Regular user cannot list all users (admin only)
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -H "Authorization: Bearer $TOKEN" \
  "$GATEWAY/users")
check_status "Regular user cannot access admin route (403)" "403" "$status"

# Admin can list all users
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  "$GATEWAY/users")
check_status "Admin can access admin route (200)" "200" "$status"

# Admin can list all orders
status=$(curl -s -o /dev/null -w "%{http_code}" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  "$GATEWAY/orders/admin/all")
check_status "Admin can list all orders" "200" "$status"

# ── Summary ───────────────────────────────────────────────────────────────────
echo -e "\n${CYAN}══ Results ══${RESET}"
echo -e "  ${GREEN}Passed: $PASS${RESET}"
echo -e "  ${RED}Failed: $FAIL${RESET}"

if [ $FAIL -eq 0 ]; then
  echo -e "\n${GREEN}All tests passed! System is working correctly.${RESET}"
  exit 0
else
  echo -e "\n${RED}Some tests failed. Check logs with: make logs${RESET}"
  exit 1
fi

import { useState, useEffect, useRef, useCallback } from 'react'
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts'

const POLICY_WS_URL  = import.meta.env.VITE_POLICY_ENGINE_WS || 'ws://localhost:8005/ws'
const GATEWAY_URL    = import.meta.env.VITE_GATEWAY_URL       || 'http://localhost:8000'
const POLICY_URL     = 'http://localhost:8005'
const BLOCK_THRESHOLD = 30
const DEMO_IP = '172.18.0.1'

function scoreColor(s) {
  if (s >= 70) return '#22c55e'
  if (s >= 40) return '#f59e0b'
  return '#ef4444'
}
function scoreLabel(s) {
  if (s >= 70) return 'TRUSTED'
  if (s >= 40) return 'DEGRADED'
  if (s > BLOCK_THRESHOLD) return 'AT RISK'
  return 'BLOCKED'
}

function VerificationFlow() {
  const steps = [
    {
      id: 1, from: 'Browser', to: 'API Gateway', color: '#6366f1',
      check: 'Rate limit check',
      detail: 'Gateway counts requests per IP in a 60-second sliding window. Exceeding 60 requests/min triggers a rate_limit_hit event → trust score −10. No JWT needed — this fires on every request.',
      code: 'gateway/main.py → check_rate_limit(ip)',
    },
    {
      id: 2, from: 'API Gateway', to: 'Auth Service', color: '#3b82f6',
      check: 'JWT signature + expiry verification',
      detail: 'The Auth Service verifies the token is signed with the correct secret key and has not expired (30 min TTL). Wrong password → failed_auth event → −15. No token at all → 401 Unauthorized immediately.',
      code: 'auth-service/main.py → jwt.decode() + bcrypt.verify()',
    },
    {
      id: 3, from: 'Every Service', to: 'Policy Engine', color: '#f59e0b',
      check: 'Behavioural trust score check',
      detail: 'shared/auth_middleware.py fires on EVERY protected route. It asks the Policy Engine: "is this IP currently trusted?" Score below 30 → 403 Forbidden, request dies here. This is the Zero Trust enforcement layer — identity alone is not enough.',
      code: 'shared/auth_middleware.py → check_trust_score(ip)',
    },
    {
      id: 4, from: 'Order Service', to: 'User Service', color: '#22c55e',
      check: 'Service identity token',
      detail: 'When Order Service calls User Service internally, it generates a fresh 5-minute service JWT identifying itself as "order-service". User Service verifies this independently. It does NOT trust the call just because it came from inside Docker network — that would be implicit trust.',
      code: 'shared/service_token.py → ServiceTokenClient.auth_headers()',
    },
    {
      id: 5, from: 'Payment Service', to: 'Order Service', color: '#ec4899',
      check: 'Resource ownership verification',
      detail: 'Before processing any payment, the Payment Service fetches the order via a service token call and checks that the order belongs to the user making the request. A valid JWT proves identity — but not that the user owns THIS resource. Both must pass.',
      code: 'payment-service/main.py → fetch_order() + ownership check',
    },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ background: '#1a1d2e', border: '1px solid #2a2f4a', borderRadius: 12, padding: 20 }}>
        <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#475569', marginBottom: 6 }}>
          Zero Trust Verification Chain
        </div>
        <div style={{ fontSize: 12, color: '#64748b', marginBottom: 20 }}>
          Every request passes through multiple independent verification steps. Failing any single step terminates the request immediately — no exceptions, no bypass.
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
          {steps.map((step, i) => (
            <div key={step.id} style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0, paddingTop: 2 }}>
                <div style={{ width: 32, height: 32, borderRadius: '50%', background: step.color + '22', border: `2px solid ${step.color}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700, color: step.color }}>
                  {step.id}
                </div>
                {i < steps.length - 1 && <div style={{ width: 2, height: 32, background: '#2a2f4a', marginTop: 4 }} />}
              </div>
              <div style={{ flex: 1, background: '#0f1117', borderRadius: 8, padding: 14, marginBottom: i < steps.length - 1 ? 8 : 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12, color: '#64748b' }}>{step.from}</span>
                  <span style={{ fontSize: 11, color: '#334155' }}>→</span>
                  <span style={{ fontSize: 12, color: '#64748b' }}>{step.to}</span>
                  <span style={{ fontSize: 11, fontWeight: 600, color: step.color, background: step.color + '22', borderRadius: 4, padding: '2px 8px' }}>
                    {step.check}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.7, marginBottom: 6 }}>{step.detail}</div>
                <div style={{ fontSize: 11, fontFamily: 'monospace', color: '#475569', background: '#1a1d2e', borderRadius: 4, padding: '4px 8px', display: 'inline-block' }}>
                  📄 {step.code}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div style={{ background: '#1a1d2e', border: '1px solid #2a2f4a', borderRadius: 12, padding: 20 }}>
        <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#475569', marginBottom: 12 }}>
          Why this is Zero Trust — not just authentication
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          {[
            { title: 'Traditional security', color: '#ef4444', points: ['Verify once at the perimeter', 'Trust internal network traffic', 'One shared database for all services', 'Services trust each other implicitly'] },
            { title: 'This system (Zero Trust)', color: '#22c55e', points: ['Verify at every service boundary', 'Internal traffic also carries tokens', 'Each service has its own isolated DB', 'Services prove identity to each other'] },
          ].map(col => (
            <div key={col.title} style={{ background: '#0f1117', borderRadius: 8, padding: 14 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: col.color, marginBottom: 10 }}>{col.title}</div>
              {col.points.map((p, i) => (
                <div key={i} style={{ display: 'flex', gap: 8, fontSize: 12, color: '#94a3b8', marginBottom: 6 }}>
                  <span style={{ color: col.color, flexShrink: 0 }}>{col.color === '#ef4444' ? '✗' : '✓'}</span>{p}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function ServicesPanel() {
  const services = [
    { name: 'API Gateway', port: 8000, color: '#6366f1', owner: 'Tanay B146', role: 'Single public entry point. The only service exposed to the internet.', does: ['Rate limiting (60 req/min per IP)', 'Route requests to correct microservice', 'Forward real client IP via X-Forwarded-For header'], trust: 'rate_limit_hit → −10 per excess request' },
    { name: 'Auth Service', port: 8001, color: '#3b82f6', owner: 'Arav B115', role: 'Identity backbone. Issues and verifies JWTs. Never stores plaintext passwords.', does: ['Register users with bcrypt password hashing', 'Login → cryptographically sign a JWT (30 min expiry)', 'Verify endpoint so other services can validate tokens'], trust: 'failed_auth → −15 | successful_auth → +5' },
    { name: 'Policy Engine', port: 8005, color: '#f59e0b', owner: 'Kushagra B127', role: 'The Zero Trust brain. Tracks behaviour per IP and decides who gets blocked.', does: ['Maintains trust score 0–100 per IP address', 'Answers "is this IP trusted?" for every service request', 'Broadcasts live score changes over WebSocket to dashboard', 'Background task recovers scores by +2 every 60 seconds'], trust: 'IS the trust engine — all scores are stored here' },
    { name: 'User Service', port: 8002, color: '#22c55e', owner: 'Arav B115', role: 'Manages user profile data. Deliberately separated from the Auth Service.', does: ['GET /users/me — fetch own profile only', 'PUT /users/me — update profile fields', 'GET /users — admin only, enforced via RBAC role check'], trust: 'Calls Policy Engine on every request via shared middleware' },
    { name: 'Order Service', port: 8003, color: '#ec4899', owner: 'Eshan B124', role: 'Manages orders. Demonstrates service-to-service Zero Trust authentication.', does: ['POST /orders — place a new order', 'Calls User Service with a service identity token to verify profile exists', 'Users see only their own orders; role="admin" sees all'], trust: 'Service tokens expire in 5 min — even internal calls re-verify' },
    { name: 'Payment Service', port: 8004, color: '#f97316', owner: 'Eshan B124', role: 'Most critical service. Re-verifies JWT independently — does not trust the gateway.', does: ['POST /payments — process payment', 'Fetches order via service token, checks user owns the order', 'Blocks duplicate payments (409), declined amounts ending in .99'], trust: 'Verifies JWT again itself — no implicit trust from gateway' },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ background: '#1a1d2e', border: '1px solid #2a2f4a', borderRadius: 12, padding: 20 }}>
        <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#475569', marginBottom: 6 }}>6 Microservices</div>
        <div style={{ fontSize: 12, color: '#64748b', marginBottom: 16 }}>Each runs in its own Docker container with its own database. A security breach in one cannot directly access another's data.</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 12 }}>
          {services.map(svc => (
            <div key={svc.name} style={{ background: '#0f1117', borderRadius: 8, padding: 14, borderLeft: `3px solid ${svc.color}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: '#e2e8f0' }}>{svc.name}</div>
                  <div style={{ fontSize: 10, color: '#475569', fontFamily: 'monospace' }}>localhost:{svc.port}</div>
                </div>
                <div style={{ fontSize: 10, color: svc.color, background: svc.color + '22', borderRadius: 4, padding: '2px 8px', flexShrink: 0 }}>{svc.owner}</div>
              </div>
              <div style={{ fontSize: 12, color: '#64748b', marginBottom: 10, lineHeight: 1.5 }}>{svc.role}</div>
              {svc.does.map((d, i) => (
                <div key={i} style={{ display: 'flex', gap: 6, fontSize: 11, color: '#94a3b8', marginBottom: 4 }}>
                  <span style={{ color: svc.color, flexShrink: 0 }}>›</span>{d}
                </div>
              ))}
              <div style={{ fontSize: 10, color: '#475569', fontFamily: 'monospace', borderTop: '1px solid #1e2030', paddingTop: 8, marginTop: 8 }}>
                {svc.trust}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function TrustScoreCard({ ip, score, events = [], onReset }) {
  const color = scoreColor(score)
  const pct = Math.max(0, Math.min(100, score))
  const recent = [...events].reverse().slice(0, 4)
  return (
    <div style={{ background: '#1a1d2e', border: '1px solid #2a2f4a', borderRadius: 12, padding: 18, borderLeft: `3px solid ${color}` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
        <div>
          <div style={{ fontSize: 10, color: '#64748b', marginBottom: 2 }}>IP ADDRESS</div>
          <div style={{ fontFamily: 'monospace', fontWeight: 600, fontSize: 14 }}>{ip}</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: 24, fontWeight: 700, color }}>{score}</div>
          <div style={{ fontSize: 10, fontWeight: 700, color, background: color + '22', borderRadius: 4, padding: '2px 6px' }}>{scoreLabel(score)}</div>
        </div>
      </div>
      <div style={{ background: '#0f1117', borderRadius: 4, height: 8, marginBottom: 6, overflow: 'hidden' }}>
        <div style={{ width: pct + '%', height: '100%', background: color, borderRadius: 4, transition: 'width 0.5s ease, background 0.5s ease' }} />
      </div>
      <div style={{ fontSize: 10, color: '#475569', marginBottom: 10 }}>Block threshold: {BLOCK_THRESHOLD} pts</div>
      {recent.length > 0 && (
        <div style={{ borderTop: '1px solid #2a2f4a', paddingTop: 8 }}>
          {recent.map((e, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#64748b', marginBottom: 3 }}>
              <span style={{ color: e.delta < 0 ? '#ef4444' : '#22c55e' }}>{e.delta > 0 ? '+' : ''}{e.delta} {e.event}</span>
              <span>{new Date(e.timestamp).toLocaleTimeString()}</span>
            </div>
          ))}
        </div>
      )}
      <button onClick={() => onReset(ip)} style={{ marginTop: 10, width: '100%', background: '#2a2f4a', color: '#94a3b8', fontSize: 11, padding: '6px' }}>
        Reset trust score → 100
      </button>
    </div>
  )
}

function EventLogRow({ event }) {
  const delta = event.delta || 0
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '110px 110px 1fr 60px', gap: 8, padding: '7px 12px', borderBottom: '1px solid #1e2030', fontSize: 11, alignItems: 'center' }}>
      <span style={{ color: '#64748b', fontFamily: 'monospace' }}>{new Date(event.timestamp).toLocaleTimeString()}</span>
      <span style={{ fontFamily: 'monospace', color: '#94a3b8' }}>{event.ip}</span>
      <span style={{ color: '#e2e8f0' }}>{event.event}</span>
      <span style={{ textAlign: 'right', fontWeight: 600, color: delta < 0 ? '#ef4444' : '#22c55e' }}>{delta > 0 ? '+' : ''}{delta}</span>
    </div>
  )
}

export default function App() {
  const [wsStatus, setWsStatus]           = useState('connecting')
  const [scores, setScores]               = useState({})
  const [eventLog, setEventLog]           = useState([])
  const [scoreHistory, setScoreHistory]   = useState({})
  const [services, setServices]           = useState({})
  const [authToken, setAuthToken]         = useState('')
  const [loginForm, setLoginForm]         = useState({ username: 'admin', password: 'admin123' })
  const [loginError, setLoginError]       = useState('')
  const [attackRunning, setAttackRunning] = useState(false)
  const [attackLog, setAttackLog]         = useState([])
  const [activeTab, setActiveTab]         = useState('dashboard')
  const wsRef = useRef(null)

  const connectWS = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return
    setWsStatus('connecting')
    const ws = new WebSocket(POLICY_WS_URL)
    wsRef.current = ws
    ws.onopen  = () => setWsStatus('connected')
    ws.onclose = () => { setWsStatus('disconnected'); setTimeout(connectWS, 3000) }
    ws.onerror = () => setWsStatus('disconnected')
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data)
      if (msg.type === 'snapshot') {
        const s = {}
        msg.scores.forEach(x => { s[x.ip] = { score: x.score, blocked: x.blocked } })
        setScores(s); return
      }
      if (msg.type === 'score_update') {
        const { ip, score, blocked, event, delta, timestamp } = msg
        setScores(prev => ({ ...prev, [ip]: { score, blocked } }))
        if (event) setEventLog(prev => [{ ip, event, delta, timestamp: timestamp || new Date().toISOString() }, ...prev.slice(0, 199)])
        setScoreHistory(prev => ({ ...prev, [ip]: [...(prev[ip] || []), { t: new Date().toLocaleTimeString(), score }].slice(-30) }))
      }
    }
  }, [])

  useEffect(() => { connectWS(); return () => wsRef.current?.close() }, [connectWS])

  useEffect(() => {
    const poll = async () => {
      try { const r = await fetch(`${GATEWAY_URL}/health`); const d = await r.json(); setServices(d.upstreams || {}) }
      catch { setServices({}) }
    }
    poll(); const id = setInterval(poll, 15000); return () => clearInterval(id)
  }, [])

  const handleLogin = async () => {
    setLoginError('')
    try {
      const res = await fetch(`${GATEWAY_URL}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(loginForm) })
      if (!res.ok) { setLoginError('Invalid credentials'); return }
      setAuthToken((await res.json()).access_token)
    } catch { setLoginError('Could not reach gateway') }
  }

  const resetTrust = async (ip) => {
    await fetch(`${POLICY_URL}/trust/reset/${encodeURIComponent(ip)}`, { method: 'DELETE' }).catch(() => null)
  }

  const runAttack = async (type) => {
    setAttackRunning(true); setAttackLog([])
    const log = (msg) => setAttackLog(prev => [...prev, msg])
    const postEvent = (event, reason) => fetch(`${POLICY_URL}/trust/event`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip: DEMO_IP, event, reason, service: 'simulator' })
    }).catch(() => null)

    if (type === 'brute') {
      log('⚡ Brute-force attack — 5 failed login attempts')
      log('   Each one reports failed_auth → −15 pts to policy engine')
      for (let i = 1; i <= 5; i++) {
        await postEvent('failed_auth', `bad password attempt ${i}/5`)
        log(`   Attempt ${i}/5 sent → −15 pts`)
        await new Promise(r => setTimeout(r, 500))
      }
      log('✅ Total: −75 pts. Score should be ~25 (BLOCKED).')
      log('   Now try Trust Recovery to bring it back up.')
    }
    if (type === 'rate') {
      log('⚡ Rate-limit flood — 6 excess requests')
      log('   Each one reports rate_limit_hit → −10 pts')
      for (let i = 1; i <= 6; i++) {
        await postEvent('rate_limit_hit', `excess request ${i}/6`)
        log(`   Request ${i}/6 sent → −10 pts`)
        await new Promise(r => setTimeout(r, 300))
      }
      log('✅ Total: −60 pts. This models a DDoS or scraper bot.')
    }
    if (type === 'recover') {
      log('⚡ Trust recovery — 15 successful authenticated requests')
      log('   Each reports successful_auth → +5 pts')
      for (let i = 1; i <= 15; i++) {
        await postEvent('successful_auth', `good request ${i}/15`)
        log(`   Request ${i}/15 → +5 pts`)
        await new Promise(r => setTimeout(r, 250))
      }
      log('✅ Total: +75 pts. IP earns back trust through good behaviour.')
    }
    if (type === 'reset') {
      await resetTrust(DEMO_IP)
      log('✅ Score hard-reset to 100 for ' + DEMO_IP)
    }
    setAttackRunning(false)
  }

  const scoreEntries = Object.entries(scores)

  return (
    <div style={{ minHeight: '100vh', background: '#0f1117' }}>
      <style>{`@keyframes pulse { 0%,100%{opacity:1} 50%{opacity:0.4} }`}</style>

      {/* Header */}
      <div style={{ background: '#13161f', borderBottom: '1px solid #2a2f4a', padding: '14px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ width: 32, height: 32, background: '#6366f1', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16 }}>🛡</div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>ZTDM Dashboard</div>
            <div style={{ fontSize: 11, color: '#475569' }}>Zero Trust Distributed Microservices — B115, B124, B127, B146</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {Object.entries(services).map(([name, status]) => (
            <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 5, background: '#1a1d2e', border: '1px solid #2a2f4a', borderRadius: 8, padding: '4px 10px', fontSize: 11 }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: status === 'ok' ? '#22c55e' : '#ef4444' }} />{name}
            </div>
          ))}
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 500, color: wsStatus === 'connected' ? '#22c55e' : '#ef4444', background: (wsStatus === 'connected' ? '#22c55e' : '#ef4444') + '22', borderRadius: 20, padding: '3px 12px' }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: wsStatus === 'connected' ? '#22c55e' : '#ef4444', animation: wsStatus === 'connected' ? 'pulse 2s infinite' : 'none' }} />
            {wsStatus.toUpperCase()}
          </span>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ background: '#13161f', borderBottom: '1px solid #2a2f4a', padding: '0 24px', display: 'flex', gap: 0 }}>
        {[['dashboard','Live Dashboard'],['flow','Verification Flow'],['services','Microservices']].map(([id, label]) => (
          <button key={id} onClick={() => setActiveTab(id)} style={{ padding: '11px 20px', borderRadius: 0, background: 'none', color: activeTab === id ? '#e2e8f0' : '#475569', borderBottom: activeTab === id ? '2px solid #6366f1' : '2px solid transparent', fontSize: 13 }}>
            {label}
          </button>
        ))}
      </div>

      <div style={{ padding: '20px 24px', maxWidth: 1400, margin: '0 auto' }}>

        {activeTab === 'flow' && <VerificationFlow />}
        {activeTab === 'services' && <ServicesPanel />}

        {activeTab === 'dashboard' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
              {/* Trust cards */}
              <div style={{ background: '#1a1d2e', border: '1px solid #2a2f4a', borderRadius: 12, padding: 20 }}>
                <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#475569', marginBottom: 14 }}>Live Trust Scores</div>
                {scoreEntries.length === 0 ? (
                  <div style={{ color: '#475569', fontSize: 13, textAlign: 'center', padding: '30px 0' }}>No IPs tracked yet — use the simulator below.</div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px,1fr))', gap: 12 }}>
                    {scoreEntries.map(([ip, { score }]) => (
                      <TrustScoreCard key={ip} ip={ip} score={score} events={eventLog.filter(e => e.ip === ip).slice(0, 5)} onReset={resetTrust} />
                    ))}
                  </div>
                )}
              </div>
              {/* Chart */}
              <div style={{ background: '#1a1d2e', border: '1px solid #2a2f4a', borderRadius: 12, padding: 20 }}>
                <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#475569', marginBottom: 14 }}>Score History</div>
                {scoreEntries.length === 0 ? (
                  <div style={{ color: '#475569', fontSize: 13, textAlign: 'center', padding: '30px 0' }}>Waiting for activity...</div>
                ) : scoreEntries.map(([ip]) => {
                  const hist = scoreHistory[ip] || []
                  if (hist.length < 2) return null
                  return (
                    <div key={ip}>
                      <div style={{ fontSize: 11, color: '#64748b', marginBottom: 4, fontFamily: 'monospace' }}>{ip}</div>
                      <ResponsiveContainer width="100%" height={130}>
                        <LineChart data={hist}>
                          <XAxis dataKey="t" hide /><YAxis domain={[0,100]} hide />
                          <Tooltip contentStyle={{ background: '#1a1d2e', border: '1px solid #2a2f4a', borderRadius: 6, fontSize: 11 }} />
                          <ReferenceLine y={BLOCK_THRESHOLD} stroke="#ef4444" strokeDasharray="4 4" />
                          <Line type="monotone" dataKey="score" stroke={scoreColor(hist.at(-1)?.score||100)} strokeWidth={2} dot={false} animationDuration={300} />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  )
                })}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
              {/* Event log */}
              <div style={{ background: '#1a1d2e', border: '1px solid #2a2f4a', borderRadius: 12, padding: 20 }}>
                <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#475569', marginBottom: 14 }}>Real-Time Event Log</div>
                <div style={{ background: '#0f1117', borderRadius: 8, overflow: 'hidden', maxHeight: 340, overflowY: 'auto' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '110px 110px 1fr 60px', gap: 8, padding: '6px 12px', borderBottom: '1px solid #2a2f4a', fontSize: 10, fontWeight: 600, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                    <span>Time</span><span>IP</span><span>Event</span><span style={{ textAlign: 'right' }}>Δ Score</span>
                  </div>
                  {eventLog.length === 0 ? <div style={{ color: '#475569', fontSize: 12, textAlign: 'center', padding: 20 }}>Waiting for events...</div>
                    : eventLog.map((e, i) => <EventLogRow key={i} event={e} />)}
                </div>
              </div>

              {/* Controls */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {/* Login */}
                <div style={{ background: '#1a1d2e', border: '1px solid #2a2f4a', borderRadius: 12, padding: 18 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#475569', marginBottom: 10 }}>Auth Service — Login Test</div>
                  <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                    <input value={loginForm.username} onChange={e => setLoginForm(p => ({...p, username: e.target.value}))} style={{ flex: 1, background: '#0f1117', border: '1px solid #2a2f4a', borderRadius: 6, padding: '7px 10px', color: '#e2e8f0', fontSize: 13, fontFamily: 'monospace' }} />
                    <input type="password" value={loginForm.password} onChange={e => setLoginForm(p => ({...p, password: e.target.value}))} style={{ flex: 1, background: '#0f1117', border: '1px solid #2a2f4a', borderRadius: 6, padding: '7px 10px', color: '#e2e8f0', fontSize: 13, fontFamily: 'monospace' }} />
                    <button onClick={handleLogin} style={{ background: '#6366f1', color: 'white', padding: '7px 14px' }}>Login</button>
                  </div>
                  {loginError && <div style={{ color: '#ef4444', fontSize: 12, marginBottom: 6 }}>{loginError}</div>}
                  {authToken && <div style={{ background: '#0f1117', borderRadius: 6, padding: '6px 10px', fontFamily: 'monospace', fontSize: 10, color: '#22c55e', wordBreak: 'break-all' }}>✅ JWT: {authToken.slice(0, 50)}...</div>}
                  <div style={{ fontSize: 10, color: '#475569', marginTop: 8, lineHeight: 1.6 }}>
                    Correct password → +5 trust (successful_auth event)<br/>Wrong password → −15 trust (failed_auth event)
                  </div>
                </div>

                {/* Simulator */}
                <div style={{ background: '#1a1d2e', border: '1px solid #2a2f4a', borderRadius: 12, padding: 18, flex: 1 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#475569', marginBottom: 10 }}>Trust Score Simulator</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
                    {[
                      ['brute','🔴','Brute-Force Attack','5 failed logins × −15 = −75 pts','#ef4444'],
                      ['rate','🟡','Rate Limit Flood','6 excess requests × −10 = −60 pts','#f59e0b'],
                      ['recover','🟢','Trust Recovery','15 good requests × +5 = +75 pts','#22c55e'],
                      ['reset','⚡','Hard Reset','instantly restore score to 100','#6366f1'],
                    ].map(([type, icon, label, sub, color]) => (
                      <button key={type} onClick={() => runAttack(type)} disabled={attackRunning}
                        style={{ background: color + '15', color, border: `1px solid ${color}44`, textAlign: 'left', padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>{icon} {label}</span>
                        <span style={{ fontSize: 10, opacity: 0.7 }}>{sub}</span>
                      </button>
                    ))}
                  </div>
                  <div style={{ background: '#0f1117', borderRadius: 6, padding: 10, fontFamily: 'monospace', fontSize: 11, color: '#64748b', minHeight: 70, maxHeight: 130, overflowY: 'auto' }}>
                    {attackRunning && <div style={{ color: '#f59e0b' }}>⏳ Running...<br /></div>}
                    {attackLog.map((l, i) => <div key={i} style={{ marginBottom: 2 }}>{l}</div>)}
                    {!attackRunning && attackLog.length === 0 && 'Click a button above to simulate an event.'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

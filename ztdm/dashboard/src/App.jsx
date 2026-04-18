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

// Service descriptors. `key` matches the backend SERVICE_NAME emitted on
// /trust/event payloads so live activity can be correlated per card.
const SERVICE_CATALOG = [
  { key: 'gateway',         name: 'API Gateway',     port: 8000, color: '#6366f1', owner: 'Tanay B146',    role: 'Single public entry point. The only service exposed to the internet.',                                    does: ['Rate limiting (60 req/min per IP)', 'Route requests to correct microservice', 'Forward real client IP via X-Forwarded-For header'],                                                          trust: 'rate_limit_hit → −10 | suspicious_payload → −20 | normal_request → +1' },
  { key: 'auth-service',    name: 'Auth Service',    port: 8001, color: '#3b82f6', owner: 'Arav B115',     role: 'Identity backbone. Issues and verifies JWTs. Never stores plaintext passwords.',                           does: ['Register users with bcrypt password hashing', 'Login → cryptographically sign a JWT (30 min expiry)', 'Verify endpoint so other services can validate tokens'],                                        trust: 'failed_auth → −15 | successful_auth → +5' },
  { key: 'policy-engine',   name: 'Policy Engine',   port: 8005, color: '#f59e0b', owner: 'Kushagra B127', role: 'The Zero Trust brain. Tracks behaviour per IP and decides who gets blocked.',                               does: ['Maintains trust score 0–100 per IP address', 'Answers "is this IP trusted?" for every service request', 'Broadcasts live score changes over WebSocket to dashboard', 'Background task recovers scores by +2 every 60 seconds'], trust: 'IS the trust engine — all scores are stored here' },
  { key: 'user-service',    name: 'User Service',    port: 8002, color: '#22c55e', owner: 'Arav B115',     role: 'Manages user profile data. Deliberately separated from the Auth Service.',                                 does: ['GET /users/me — fetch own profile only', 'PUT /users/me — update profile fields', 'GET /users — admin only, enforced via RBAC role check'],                                                          trust: 'normal_request → +1 on every authenticated access' },
  { key: 'order-service',   name: 'Order Service',   port: 8003, color: '#ec4899', owner: 'Eshan B124',    role: 'Manages orders. Demonstrates service-to-service Zero Trust authentication.',                                does: ['POST /orders — place a new order', 'Calls User Service with a service identity token to verify profile exists', 'Users see only their own orders; role="admin" sees all'],                                 trust: 'Service tokens expire in 5 min — even internal calls re-verify' },
  { key: 'payment-service', name: 'Payment Service', port: 8004, color: '#f97316', owner: 'Eshan B124',    role: 'Most critical service. Re-verifies JWT independently — does not trust the gateway.',                       does: ['POST /payments — process payment', 'Fetches order via service token, checks user owns the order', 'Blocks duplicate payments (409), declined amounts ending in .99'],                                   trust: 'Verifies JWT again itself — no implicit trust from gateway' },
]

// Colour lookup by backend service key — used by the event log badges.
const SERVICE_COLOR = SERVICE_CATALOG.reduce((acc, s) => {
  acc[s.key] = s.color
  return acc
}, { simulator: '#a78bfa', unknown: '#475569' })

// Order of the filter chip row above the event log.
const EVENT_FILTERS = ['all', ...SERVICE_CATALOG.map(s => s.key), 'simulator']

function ServiceCard({ svc, activity }) {
  const count = activity?.count ?? 0
  const [flashKey, setFlashKey] = useState(0)
  useEffect(() => {
    if (count > 0) setFlashKey(k => k + 1)
  }, [count])
  const lastTs = activity?.lastTimestamp
    ? new Date(activity.lastTimestamp).toLocaleTimeString()
    : null

  return (
    <div style={{ background: '#0f1117', borderRadius: 8, padding: 14, borderLeft: `3px solid ${svc.color}`, position: 'relative', overflow: 'hidden' }}>
      <div key={flashKey} style={{ position: 'absolute', inset: 0, background: svc.color, opacity: 0, animation: flashKey ? 'flash 0.6s ease-out' : 'none', pointerEvents: 'none' }} />
      <div style={{ position: 'relative' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600, color: '#e2e8f0' }}>{svc.name}</div>
            <div style={{ fontSize: 10, color: '#475569', fontFamily: 'monospace' }}>localhost:{svc.port}</div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' }}>
            <div style={{ fontSize: 10, color: svc.color, background: svc.color + '22', borderRadius: 4, padding: '2px 8px' }}>{svc.owner}</div>
            <div style={{ fontSize: 11, fontWeight: 700, color: count > 0 ? svc.color : '#334155', background: (count > 0 ? svc.color : '#1e2030') + '22', border: `1px solid ${count > 0 ? svc.color + '66' : '#2a2f4a'}`, borderRadius: 10, padding: '2px 10px' }}>
              {count} event{count === 1 ? '' : 's'}
            </div>
          </div>
        </div>
        {activity?.lastEvent && (
          <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 6 }}>
            last: <b style={{ color: '#e2e8f0' }}>{activity.lastEvent}</b>
            <span style={{ color: activity.lastDelta < 0 ? '#ef4444' : '#22c55e', marginLeft: 6 }}>
              ({activity.lastDelta > 0 ? '+' : ''}{activity.lastDelta})
            </span>
            <span style={{ color: '#475569', marginLeft: 6 }}>• {lastTs}</span>
          </div>
        )}
        <div style={{ fontSize: 12, color: '#64748b', marginBottom: 10, lineHeight: 1.5 }}>{svc.role}</div>
        {svc.does.map((d, i) => (
          <div key={i} style={{ display: 'flex', gap: 6, fontSize: 11, color: '#94a3b8', marginBottom: 4 }}>
            <span style={{ color: svc.color, flexShrink: 0 }}>›</span>{d}
          </div>
        ))}
        {activity?.recent?.length > 0 && (
          <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid #1e2030' }}>
            <div style={{ fontSize: 9, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#475569', marginBottom: 4 }}>Recent</div>
            {activity.recent.slice(0, 3).map((r, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#64748b', marginBottom: 2, fontFamily: 'monospace' }}>
                <span>
                  <span style={{ color: r.delta < 0 ? '#ef4444' : '#22c55e' }}>{r.delta > 0 ? '+' : ''}{r.delta}</span>
                  {' '}{r.event}
                </span>
                <span>{new Date(r.timestamp).toLocaleTimeString()}</span>
              </div>
            ))}
          </div>
        )}
        <div style={{ fontSize: 10, color: '#475569', fontFamily: 'monospace', borderTop: '1px solid #1e2030', paddingTop: 8, marginTop: 8 }}>
          {svc.trust}
        </div>
      </div>
    </div>
  )
}

function ServicesPanel({ serviceActivity = {} }) {
  const totalEvents = Object.values(serviceActivity).reduce((sum, a) => sum + (a?.count || 0), 0)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ background: '#1a1d2e', border: '1px solid #2a2f4a', borderRadius: 12, padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 6 }}>
          <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#475569' }}>6 Microservices — Live Activity</div>
          <div style={{ fontSize: 11, color: '#64748b' }}>
            {totalEvents} total event{totalEvents === 1 ? '' : 's'} tracked
          </div>
        </div>
        <div style={{ fontSize: 12, color: '#64748b', marginBottom: 16 }}>
          Each runs in its own Docker container with its own database. Event counts update in real time as requests flow through the system.
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 12 }}>
          {SERVICE_CATALOG.map(svc => (
            <ServiceCard key={svc.key} svc={svc} activity={serviceActivity[svc.key]} />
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
  const svc = event.service || 'unknown'
  const color = SERVICE_COLOR[svc] || SERVICE_COLOR.unknown
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '90px 110px 120px 1fr 50px', gap: 8, padding: '7px 12px', borderBottom: '1px solid #1e2030', fontSize: 11, alignItems: 'center' }}>
      <span style={{ color: '#64748b', fontFamily: 'monospace' }}>{new Date(event.timestamp).toLocaleTimeString()}</span>
      <span style={{ fontFamily: 'monospace', color: '#94a3b8' }}>{event.ip}</span>
      <span style={{ color, background: color + '22', border: `1px solid ${color}44`, borderRadius: 4, padding: '2px 6px', fontSize: 10, fontFamily: 'monospace', textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={svc}>{svc}</span>
      <span style={{ color: '#e2e8f0' }}>{event.event}</span>
      <span style={{ textAlign: 'right', fontWeight: 600, color: delta < 0 ? '#ef4444' : '#22c55e' }}>{delta > 0 ? '+' : ''}{delta}</span>
    </div>
  )
}

// ── Pure reducer: takes the current serviceActivity map + a new event and
//    returns a new copy with counts/recent list updated. Immutable by design.
function updateServiceActivity(prev, event) {
  const svc = event.service || 'unknown'
  const cur = prev[svc] || { count: 0, recent: [] }
  return {
    ...prev,
    [svc]: {
      count: cur.count + 1,
      lastEvent: event.event,
      lastDelta: event.delta,
      lastTimestamp: event.timestamp,
      recent: [
        { event: event.event, delta: event.delta, timestamp: event.timestamp, ip: event.ip },
        ...cur.recent,
      ].slice(0, 5),
    },
  }
}

export default function App() {
  const [wsStatus, setWsStatus]                   = useState('connecting')
  const [scores, setScores]                       = useState({})
  const [eventLog, setEventLog]                   = useState([])
  const [scoreHistory, setScoreHistory]           = useState({})
  const [services, setServices]                   = useState({})
  const [serviceActivity, setServiceActivity]     = useState({})
  const [serviceFilter, setServiceFilter]         = useState('all')
  const [authToken, setAuthToken]                 = useState('')
  const [loginForm, setLoginForm]                 = useState({ username: 'admin', password: 'admin123' })
  const [loginError, setLoginError]               = useState('')
  const [attackRunning, setAttackRunning]         = useState(false)
  const [attackLog, setAttackLog]                 = useState([])
  const [activeTab, setActiveTab]                 = useState('dashboard')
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
        let activity = {}
        const hydratedLog = []
        msg.scores.forEach(x => {
          s[x.ip] = { score: x.score, blocked: x.blocked }
          // Hydrate per-service counters from recent_events so reconnects keep history
          ;(x.recent_events || []).forEach(ev => {
            const logEntry = {
              ip: x.ip,
              event: ev.event,
              delta: ev.delta,
              timestamp: ev.timestamp,
              service: ev.service || 'unknown',
            }
            hydratedLog.push(logEntry)
            activity = updateServiceActivity(activity, logEntry)
          })
        })
        setScores(s)
        setServiceActivity(activity)
        if (hydratedLog.length) {
          hydratedLog.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1))
          setEventLog(hydratedLog.slice(0, 200))
        }
        return
      }
      if (msg.type === 'score_update') {
        const { ip, score, blocked, event, delta, timestamp, service } = msg
        const ts = timestamp || new Date().toISOString()
        const svc = service || 'unknown'
        setScores(prev => ({ ...prev, [ip]: { score, blocked } }))
        if (event) {
          const entry = { ip, event, delta, timestamp: ts, service: svc }
          setEventLog(prev => [entry, ...prev.slice(0, 199)])
          setServiceActivity(prev => updateServiceActivity(prev, entry))
        }
        setScoreHistory(prev => ({ ...prev, [ip]: [...(prev[ip] || []), { t: new Date().toLocaleTimeString(), score }].slice(-30) }))
        return
      }
      if (msg.type === 'score_reset') {
        const { ip, score } = msg
        setScores(prev => ({ ...prev, [ip]: { score, blocked: false } }))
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
    if (type === 'happy') {
      // Real E2E demo flow: register → login → profile → order → payment.
      // Every hop emits at least one trust event tagged with its service,
      // so the Microservices tab lights up all 6 cards.
      const uname = 'demo_' + Math.floor(Math.random() * 10000)
      const pw    = 'Demo123!'
      log('⚡ Happy Path — real E2E flow through the gateway')
      log(`   user: ${uname}`)

      try {
        const reg = await fetch(`${GATEWAY_URL}/auth/register`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: uname, email: `${uname}@ztdm.local`, password: pw }),
        })
        log(`   1/5 POST /auth/register → ${reg.status} (gateway → auth-service)`)

        const lr = await fetch(`${GATEWAY_URL}/auth/login`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: uname, password: pw }),
        })
        if (!lr.ok) { log(`   ✗ login failed (${lr.status})`); setAttackRunning(false); return }
        const { access_token: tok } = await lr.json()
        log(`   2/5 POST /auth/login → +5 successful_auth (auth-service)`)

        const hdr = { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }

        const me = await fetch(`${GATEWAY_URL}/users/me`, { headers: hdr })
        log(`   3/5 GET /users/me → ${me.status} (gateway → user-service, +1 each)`)

        const ordRes = await fetch(`${GATEWAY_URL}/orders`, {
          method: 'POST', headers: hdr,
          body: JSON.stringify({ item: 'Demo Widget', quantity: 1, price: 12.50 }),
        })
        if (!ordRes.ok) {
          log(`   ✗ order failed (${ordRes.status}) — may need to GET /users/me first time`)
          setAttackRunning(false); return
        }
        const order = await ordRes.json()
        log(`   4/5 POST /orders #${order.id} → +1 order-service (+ user-service via S2S)`)

        const payRes = await fetch(`${GATEWAY_URL}/payments`, {
          method: 'POST', headers: hdr,
          body: JSON.stringify({ order_id: order.id, amount: 12.50, method: 'card' }),
        })
        log(`   5/5 POST /payments → ${payRes.status} (+1 payment-service, + order-service via S2S)`)

        log('✅ All 6 services should now show activity in the Microservices tab.')
      } catch (err) {
        log(`   ✗ network error: ${err.message || err}`)
      }
    }
    if (type === 'suspicious') {
      log('⚡ Suspicious Payload — SQLi-style body sent to /auth/login')
      log('   Gateway pattern-matches and emits suspicious_payload → −20')
      log('   Then auth-service rejects credentials → failed_auth → −15')
      try {
        await fetch(`${GATEWAY_URL}/auth/login`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: "admin' OR 1=1 --", password: '<script>x</script>' }),
        })
        log('✅ Expect ~−35 pts on this IP and two events (gateway + auth-service).')
      } catch (err) {
        log(`   ✗ network error: ${err.message || err}`)
      }
    }
    setAttackRunning(false)
  }

  const scoreEntries = Object.entries(scores)
  const filteredEvents = serviceFilter === 'all'
    ? eventLog
    : eventLog.filter(e => (e.service || 'unknown') === serviceFilter)

  return (
    <div style={{ minHeight: '100vh', background: '#0f1117' }}>
      <style>{`
        @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:0.4} }
        @keyframes flash { 0%{opacity:0.5} 100%{opacity:0} }
      `}</style>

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
        {activeTab === 'services' && <ServicesPanel serviceActivity={serviceActivity} />}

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
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#475569' }}>Real-Time Event Log</div>
                  <div style={{ fontSize: 10, color: '#64748b' }}>{filteredEvents.length} shown</div>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                  {EVENT_FILTERS.map(f => {
                    const selected = serviceFilter === f
                    const color = SERVICE_COLOR[f] || '#6366f1'
                    return (
                      <button key={f} onClick={() => setServiceFilter(f)}
                        style={{
                          background: selected ? color + '33' : '#0f1117',
                          color: selected ? color : '#64748b',
                          border: `1px solid ${selected ? color + '66' : '#2a2f4a'}`,
                          borderRadius: 14, padding: '3px 10px', fontSize: 10,
                          fontFamily: 'monospace', cursor: 'pointer',
                        }}>
                        {f}
                      </button>
                    )
                  })}
                </div>
                <div style={{ background: '#0f1117', borderRadius: 8, overflow: 'hidden', maxHeight: 340, overflowY: 'auto' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '90px 110px 120px 1fr 50px', gap: 8, padding: '6px 12px', borderBottom: '1px solid #2a2f4a', fontSize: 10, fontWeight: 600, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                    <span>Time</span><span>IP</span><span>Service</span><span>Event</span><span style={{ textAlign: 'right' }}>Δ</span>
                  </div>
                  {filteredEvents.length === 0
                    ? <div style={{ color: '#475569', fontSize: 12, textAlign: 'center', padding: 20 }}>
                        {eventLog.length === 0 ? 'Waiting for events...' : `No events for "${serviceFilter}" yet.`}
                      </div>
                    : filteredEvents.map((e, i) => <EventLogRow key={i} event={e} />)}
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
                      ['happy','🟢','Happy Path Demo','real E2E flow → lights up all 6 services','#10b981'],
                      ['suspicious','🟣','Suspicious Payload','SQLi-like body → −20 + −15','#a855f7'],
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

#!/usr/bin/env node
// The outbox worker for a long-running deployment (AWS: the `worker` service
// in the Docker stack). It drains http_outbox -- the receptionist's calls and
// the clinics' webhooks, which the database used to make itself through
// pg_net (20261217210650_http_outbox_replaces_pg_net.sql) -- by calling the
// app's /api/platform/outbox-cron about once a second. The claiming, the
// sending and the retries all happen in that endpoint (server/utils/
// httpOutbox.ts); this only keeps calling it, so it needs nothing but Node.
//
//   node scripts/outbox-worker.mjs
//
// Environment:
//   OUTBOX_WORKER_APP_URL       the app, from inside the network: http://app:3000
//                               (not the public URL: Caddy and the internet
//                               are not in the way of an internal call)
//   NUXT_CRON_SECRET            the app's own, the x-cron-secret it checks
//   OUTBOX_WORKER_INTERVAL_MS   between passes when the last found little; 1000
//   OUTBOX_WORKER_MAX_INFLIGHT  passes running at once; 4. A receptionist reply
//                               takes 3-10 s, so a pass holding one must not
//                               stop the next row from being picked up.
//
// On Supabase nothing runs this: pg_cron's outbox-worker-minute calls the
// same endpoint. Running both is harmless -- rows are claimed with SKIP
// LOCKED, so each goes out once.
//
// Exits on SIGTERM/SIGINT after the passes in flight finish (at most a
// minute), so a deploy does not cut a reply off half way.

const appUrl = (process.env.OUTBOX_WORKER_APP_URL || 'http://app:3000').replace(/\/$/, '')
const secret = process.env.NUXT_CRON_SECRET || ''
const intervalMs = positive(process.env.OUTBOX_WORKER_INTERVAL_MS, 1000)
const maxInflight = positive(process.env.OUTBOX_WORKER_MAX_INFLIGHT, 4)
const BATCH = 20
const PASS_TIMEOUT_MS = 90_000

if (!secret) {
  console.error('[outbox-worker] NUXT_CRON_SECRET is not set; the app refuses every call without it.')
  process.exit(1)
}

let inflight = 0
let stopping = false
let failures = 0
let timer = null

async function pass() {
  inflight++
  try {
    const res = await fetch(`${appUrl}/api/platform/outbox-cron`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cron-secret': secret },
      body: JSON.stringify({ limit: BATCH }),
      signal: AbortSignal.timeout(PASS_TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`)
    const summary = await res.json()
    if (failures) console.log(`[outbox-worker] the app answers again after ${failures} failed passes`)
    failures = 0
    if (summary.claimed) console.log(`[outbox-worker] ${JSON.stringify(summary)}`)
    return summary.claimed >= BATCH
  } catch (err) {
    failures++
    // Every pass while the app is down would say the same thing.
    if (failures === 1 || failures % 60 === 0) console.error(`[outbox-worker] pass failed (${failures} in a row): ${err?.message ?? err}`)
    return false
  } finally {
    inflight--
  }
}

function schedule(ms) {
  if (stopping) return
  clearTimeout(timer)
  timer = setTimeout(tick, ms)
}

function tick() {
  if (stopping) return
  if (inflight < maxInflight) {
    // A full batch means more is waiting: go again at once rather than in a second.
    pass().then((full) => { if (full) schedule(0) })
  }
  // While the app is down, back off to half a minute rather than calling it every second.
  schedule(failures ? Math.min(intervalMs * 2 ** Math.min(failures, 5), 30_000) : intervalMs)
}

function stop(signal) {
  if (stopping) return
  stopping = true
  clearTimeout(timer)
  console.log(`[outbox-worker] ${signal}: finishing ${inflight} pass(es) in flight`)
  const deadline = Date.now() + 60_000
  const wait = setInterval(() => {
    if (inflight === 0 || Date.now() > deadline) {
      clearInterval(wait)
      process.exit(0)
    }
  }, 200)
}

function positive(raw, fallback) {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

process.on('SIGTERM', () => stop('SIGTERM'))
process.on('SIGINT', () => stop('SIGINT'))

console.log(`[outbox-worker] draining ${appUrl}/api/platform/outbox-cron every ${intervalMs} ms, up to ${maxInflight} at once`)
tick()

// Every HTTP cron the app has, as one typed list.
//
// Today these are pg_cron jobs on Supabase that `net.http_post` a
// `*-cron` endpoint with the NUXT_CRON_SECRET header. On AWS, pg_net does not
// exist, so each one becomes an EventBridge Scheduler schedule that drops a
// small JSON message on the cron SQS queue; the worker container on the EC2
// host takes it off the queue and POSTs the endpoint on the app container,
// with the same secret header (see README.md, "Crons").
//
// Copied from production's `cron.job` on 17 Dec 2026 (cron.timezone = GMT, so
// every schedule below is UTC). `scripts/check-crons-scheduled.mjs` checks
// pg_cron, not this list; the unit test in test/crons.test.ts checks that
// every `*-cron.post.ts` under server/api has an entry here and that no entry
// names an endpoint that does not exist.
//
// Not here, on purpose: the four pg_cron jobs that only run SQL
// (close-expired-bonos, prune-api-request-logs, prune-cron-run-details,
// refresh-segment-members). RDS supports pg_cron, so they stay in the
// database exactly as they are; the parameter group preloads it.

export interface CronJob {
  /** The pg_cron job name it replaces; becomes the schedule's name. */
  readonly name: string
  /** Five-field Unix cron, as pg_cron has it (UTC). */
  readonly cron: string
  /** The endpoint the worker POSTs, relative to the app's origin. */
  readonly path: `/api/${string}-cron`
  /**
   * pg_cron only called it when a query found work (`where exists (...)`).
   * A schedule cannot run a query, so these now fire every time and the
   * endpoint has to return quickly when there is nothing to do. Cheap on our
   * own host, where a call no longer costs a function invocation.
   */
  readonly wasConditional?: string
}

export const CRON_JOBS: readonly CronJob[] = [
  { name: 'appointment-hours-before-15min', cron: '2,17,32,47 * * * *', path: '/api/automations/hours-before-cron' },
  { name: 'appointment-reminders-15min', cron: '*/15 * * * *', path: '/api/automations/appointment-reminders-cron' },
  { name: 'appointment-review-request-15min', cron: '3,18,33,48 * * * *', path: '/api/automations/review-request-cron' },
  { name: 'appointment-same-day-15min', cron: '1,16,31,46 * * * *', path: '/api/automations/same-day-cron' },
  { name: 'audit-archive-10min', cron: '5,15,25,35,45,55 * * * *', path: '/api/platform/audit-archive-cron' },
  { name: 'birthday-automations-daily', cron: '0 8 * * *', path: '/api/automations/birthday-cron' },
  { name: 'gocardless-reconcile-daily', cron: '30 4 * * *', path: '/api/gocardless/reconcile-cron' },
  {
    name: 'import-jobs-1min',
    cron: '* * * * *',
    path: '/api/import/import-jobs-cron',
    wasConditional: 'an import_jobs row queued or running',
  },
  { name: 'lead-sequence-15min', cron: '5,20,35,50 * * * *', path: '/api/automations/lead-sequence-cron' },
  // The pg_net outbox (#1719). On AWS the worker container drains it every
  // second; this is the backstop for when the worker is down, as
  // outbox-worker-minute is on Supabase. Claims are FOR UPDATE SKIP LOCKED,
  // so a tick that lands beside the worker's own call costs nothing.
  { name: 'outbox-worker-minute', cron: '* * * * *', path: '/api/platform/outbox-cron' },
  {
    name: 'practicehub-web-1min',
    cron: '* * * * *',
    path: '/api/import/practicehub-web-cron',
    wasConditional: 'a PracticeHub website job recorded in account_secrets',
  },
  // Production also has receptionist-draft-15min, an unconditional call to
  // the same endpoint at 6,21,36,51. It was the fallback for the conditional
  // every-minute job; with this one now unconditional it would only make two
  // runs start in the same minute four times an hour, so it is not carried
  // over.
  {
    name: 'receptionist-draft-minute',
    cron: '* * * * *',
    path: '/api/automations/receptionist-draft-cron',
    wasConditional: 'an enabled receptionist_config with something to draft',
  },
  { name: 'receptionist-handover-reminder-15min', cron: '8,23,38,53 * * * *', path: '/api/automations/handover-reminder-cron' },
  { name: 'receptionist-overage-hourly-on-the-1st', cron: '15 * 1 * *', path: '/api/billing/receptionist-overage-cron' },
  { name: 'supabase-usage-15min', cron: '9,24,39,54 * * * *', path: '/api/platform/supabase-usage-cron' },
  { name: 'trial-expiry-cron', cron: '5 8 * * *', path: '/api/billing/trial-expiry-cron' },
  { name: 'verifactu-1min', cron: '* * * * *', path: '/api/automations/verifactu-cron' },
  { name: 'waitlist-expire-15min', cron: '4,19,34,49 * * * *', path: '/api/waitlist/expire-cron' },
]

/**
 * Unix `m h dom mon dow` -> EventBridge `cron(m h dom mon dow year)`.
 *
 * EventBridge differs in three ways that matter here: it has a sixth (year)
 * field, exactly one of day-of-month / day-of-week must be `?`, and its
 * day-of-week counts 1-7 from Sunday where Unix counts 0-6. `*` + `/n` is
 * written `0/n`. Anything this does not understand throws, so a schedule is
 * never silently wrong.
 */
export function toEventBridgeCron(unix: string): string {
  const fields = unix.trim().split(/\s+/)
  if (fields.length !== 5) throw new Error(`Expected five cron fields, got "${unix}"`)
  for (const f of fields) {
    if (!/^(\*|\*\/\d+|\d+(-\d+)?(,\d+(-\d+)?)*)$/.test(f)) throw new Error(`Unsupported cron field "${f}" in "${unix}"`)
  }
  const [minute, hour, dom, month, dow] = fields.map((f) => f.replace(/^\*\/(\d+)$/, '0/$1')) as [
    string, string, string, string, string,
  ]
  if (dom !== '*' && dow !== '*') throw new Error(`EventBridge cannot express both day-of-month and day-of-week: "${unix}"`)
  const ebDow = dow === '*' ? '?' : dow.replace(/\d+/g, (d) => String((Number(d) % 7) + 1))
  const ebDom = dow === '*' ? dom : '?'
  return `cron(${minute} ${hour} ${ebDom} ${month} ${ebDow} *)`
}

/** What the worker receives in each SQS message body. */
export interface CronMessage {
  readonly kind: 'cron'
  readonly job: string
  readonly path: string
}

export function cronMessage(job: CronJob): CronMessage {
  return { kind: 'cron', job: job.name, path: job.path }
}

// What one tick of the VeriFactu cron (server/api/automations/verifactu-cron.post.ts)
// works on. Pure, so the choices are tested without a database.

/**
 * The clinics a tick sends for: those that owe the AEAT something AND have
 * VeriFactu on ('test' or 'live').
 *
 * A clinic with VeriFactu off still has its facturas chained, so it can owe
 * hundreds of records -- on 15 Dec 2026 twelve of them owed 412 -- and both
 * the sender and the record alerts stop at once for it. Asking each of them
 * per tick cost two reads of `accounts` a minute per clinic, 34,500 a day,
 * for nothing. One read for all of them answers the same question.
 */
export function verifactuTransmittingAccountIds(
  owing: { account_id: string }[],
  modes: { id: string; verifactu_mode: string | null }[],
): string[] {
  const on = new Set(modes.filter((m) => m.verifactu_mode === 'test' || m.verifactu_mode === 'live').map((m) => m.id))
  return owing.map((row) => row.account_id).filter((id) => on.has(id))
}

/**
 * Whether this tick also does the housekeeping that has nothing to do with
 * the four-minute window: certificates about to expire (alerted at 30 and 7
 * days), colaboración social documents waiting for review (two working days)
 * and the VeriFactu fee on the clinic's subscription. Every quarter hour
 * rather than every minute -- none of them is measured in minutes, and each
 * was a query a minute, all day and all night.
 *
 * By the clock rather than a counter, because each tick is its own function
 * call with nothing kept between them. A tick that misses its quarter (pg_net
 * or the function failing) leaves the work to the next one, fifteen minutes
 * on: the alerts are claimed once each, so nothing is lost or sent twice.
 */
export function isVerifactuHousekeepingTick(now: Date): boolean {
  return now.getUTCMinutes() % 15 === 0
}

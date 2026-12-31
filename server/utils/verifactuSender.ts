// Actually sending the records.
//
// Everything either side of the wire already exists and is tested: the
// registro (#326), the RegistroAlta XML (#330), the envelope and the response
// parser (#331). This is the part in between -- deciding what to send, sending
// it over a certificate, and writing down what came back.
//
// THE FOUR-MINUTE WINDOW -- read this before scheduling anything.
//
// The AEAT's preproduction service, on the first real submission, returned:
//
//   2004  El valor del campo FechaHoraHusoGenRegistro debe ser la fecha
//         actual del sistema de la AEAT, admitiéndose un margen de error
//         de: 240 segundos.
//
// A record must reach the AEAT within FOUR MINUTES of being generated. That
// appears nowhere in the record design or the web service description; only
// the live service says it.
//
// It is not fatal -- the records came back AceptadoConErrores, which means
// registered, with a CSV. But a fiscal record registered with a complaint
// about its own timestamp is not a thing to ship deliberately, and it makes
// the obvious schedule wrong: a cron every 15 minutes would earn this error
// on nearly every record.
//
// So whatever calls this must run about every minute. That sits comfortably
// with the other constraint, TiempoEsperaEnvio, which has been 60 seconds on
// every response so far: send no more often than the AEAT allows, and no
// less often than it tolerates.
//
// The 53 records backfilled on 18 Sep can never satisfy this -- their
// generated_at is historical and the record is immutable, which is the whole
// point of it. They will register with 2004 whenever they go, and that is
// the correct outcome rather than a bug to work around: the alternative is
// restating when they were generated, which would be false.
//
// It cannot send anything yet, and says so rather than failing obscurely at
// the first record. What is missing is not code: a configured certificate,
// and the passphrase for it.
import { Agent, request as httpsRequest } from 'node:https'
import { readFileSync } from 'node:fs'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { buildRegistroAlta, buildRegistroAnulacion } from '~/utils/registroAlta'
import { PASSPHRASE_SECRET_NAME, decryptSecret } from './verifactuCertificate'
import { isDelegated, verifactuPlatformAccountId } from './verifactuPlatform'
import {
  MAX_RECORDS_PER_SUBMISSION,
  hasCertificate,
  type BlockedReason,
  type SenderConfig,
  buildRegFactuEnvelope,
  certificateAccountFor,
  chooseChain,
  describeUnjudged,
  parseVerifactuResponse,
  sendableBeforeAnulacionWait,
  transmissionBlockedBy,
  verifactuEndpoint,
} from '~/utils/verifactuSoap'

/**
 * The mTLS agent. Built per send rather than held, so a rotated certificate
 * is picked up without a restart -- certificates expire, and the failure mode
 * of a cached one is every record silently failing until someone redeploys.
 */
export function buildAgent(config: SenderConfig): Agent {
  // Base64 first: that is what production uses. The path is for a developer
  // with the .p12 on their own machine.
  const pfx = config.certificateBase64
    ? Buffer.from(config.certificateBase64, 'base64')
    : config.certificatePath
      ? readFileSync(config.certificatePath)
      : null
  if (!pfx) throw new Error('verifactu: no certificate configured')

  // A certificate written by an older tool is PKCS#12 in the legacy format
  // (RC2-40-CBC), which the OpenSSL 3 that Node links against refuses
  // outright -- with an "unsupported" error that names an algorithm and not
  // the certificate. Columnaquiro's was exactly that, and had to be
  // re-wrapped with AES before Node would load it. Worth knowing, because
  // the message gives no hint of the fix.
  return new Agent({ pfx, passphrase: config.certificatePassphrase, keepAlive: false })
}

/**
 * Everything the sender needs for one clinic, from that clinic's own settings
 * (Settings > VeriFactu): whether it transmits at all, and the certificate it
 * transmits with.
 *
 * Read per send rather than cached: a renewed certificate or a changed mode is
 * a row update, and the next tick should pick it up without a redeploy. That
 * matters -- a certificate tied to an individual can be revoked before its
 * expiry with no warning to us.
 *
 * This used to be one deploy-wide setting (NUXT_VERIFACTU_ENVIRONMENT, plus
 * the passphrase as an environment variable), which fits exactly one clinic.
 */
export async function accountSenderConfig(
  supabase: SupabaseClient<Database>,
  accountId: string,
  secretKey: string,
): Promise<{ mode: 'off' | 'test' | 'live'; config: SenderConfig; blocked: BlockedReason | null }> {
  const { data: account } = await supabase.from('accounts').select('verifactu_mode, verifactu_sender').eq('id', accountId).maybeSingle()
  const mode = account?.verifactu_mode === 'live' ? 'live' : account?.verifactu_mode === 'test' ? 'test' : 'off'
  // Placeholder environment: the chain being sent decides the service, per submission.
  const empty: SenderConfig = { environment: 'test', certificateType: 'representative' }
  if (mode === 'off') return { mode, config: empty, blocked: 'verifactu-off' }

  // Whose certificate: see certificateAccountFor.
  const delegated = isDelegated(account?.verifactu_sender)
  const [{ data: delegation }, platformAccountId] = delegated
    ? await Promise.all([
        supabase.from('verifactu_delegations').select('route, accepted_at').eq('account_id', accountId).maybeSingle(),
        verifactuPlatformAccountId(supabase),
      ])
    : [{ data: null }, null]
  const whose = certificateAccountFor({
    accountId,
    sender: account?.verifactu_sender,
    delegation: delegation ? { route: delegation.route, acceptedAt: delegation.accepted_at } : null,
    platformAccountId,
  })
  if (whose.blocked) return { mode, config: empty, blocked: whose.blocked }
  const certificateAccountId = whose.accountId

  const [{ data: cert }, { data: secret }] = await Promise.all([
    supabase.from('verifactu_certificates').select('pkcs12_base64, certificate_type, not_after').eq('account_id', certificateAccountId).maybeSingle(),
    supabase.from('account_secrets').select('value').eq('account_id', certificateAccountId).eq('name', PASSPHRASE_SECRET_NAME).maybeSingle(),
  ])

  const config: SenderConfig = {
    ...empty,
    certificateBase64: cert?.pkcs12_base64 || undefined,
    certificateType: cert?.certificate_type === 'seal' ? 'seal' : 'representative',
    certificateNotAfter: cert?.not_after ? new Date(cert.not_after) : undefined,
  }

  // No certificate is transmissionBlockedBy's to say; only the passphrase is
  // new here.
  if (!cert) {
    return { mode, config, blocked: certificateAccountId === accountId ? null : 'no-platform-certificate' }
  }
  if (!secret?.value) return { mode, config, blocked: 'no-passphrase' }
  try {
    config.certificatePassphrase = decryptSecret(secret.value, secretKey)
  } catch {
    // The platform key is missing, or is not the one it was stored under.
    // Either way nothing can be sent, and retrying will not change that.
    return { mode, config, blocked: 'no-platform-key' }
  }
  return { mode, config, blocked: null }
}

/**
 * POST the envelope with the client certificate attached.
 *
 * node:https rather than fetch, and this is not a style choice. Node's fetch
 * is undici, which IGNORES an https.Agent passed as `agent` -- silently. The
 * request goes out with no client certificate, the AEAT refuses an anonymous
 * caller, and what comes back is not a VERI*FACTU response at all.
 *
 * That is exactly what happened in production: 1,153 ticks, every one
 * "succeeded", not one record transmitted and not one row explaining why. The
 * hazard was written down in the throwaway probe -- which used node:https for
 * this reason -- and then not applied here, behind a @ts-expect-error that
 * said undici "accepts a dispatcher/agent". It does not.
 */
function postWithCertificate(
  url: string,
  body: string,
  config: SenderConfig,
): Promise<{ status: number; body: string }> {
  const agent = buildAgent(config)
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      url,
      {
        method: 'POST',
        agent,
        headers: {
          'Content-Type': 'text/xml; charset=utf-8',
          SOAPAction: '',
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => (data += chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }))
      },
    )
    req.on('error', reject)
    req.write(body)
    req.end()
  })
}

// The fields of factura_records_awaiting_aeat this actually uses, not its
// whole shape. `last_status` is deliberately absent: it is what the removed
// `afterRejection` was computed from, and nothing here should be deciding what
// to PUT IN a record based on the verdict on the last one.
interface PendingRecord {
  factura_record_id: string
  sequence: number
  serie_number: string
  /**
   * The AEAT has refused this record identically ten times. Still owed --
   * factura_records_awaiting_aeat goes on returning it, because it is -- but
   * no longer offered, because nothing about resending an immutable record
   * byte-for-byte makes the eleventh answer differ from the tenth.
   */
  parked: boolean
}

/**
 * Sends one batch for one account and records what happened.
 *
 * One account per call because Cabecera names a single obligado -- a batch
 * cannot span clinics however convenient that would be.
 */
export async function sendPendingRecords(
  supabase: SupabaseClient<Database>,
  accountId: string,
  secretKey: string,
): Promise<{ sent: number; parked: number; blocked: BlockedReason | null; estadoEnvio: string | null; writeErrors?: string[] }> {
  // Failures to WRITE down what the AEAT said. The AEAT's answer is the
  // fiscal evidence; losing it silently is how a refusal went unrecorded for
  // two days. Returned with the tick's result, so the cron response says so.
  const writeErrors: string[] = []
  const noteWrite = (what: string, error: { message: string } | null) => {
    if (error) writeErrors.push(`${what}: ${error.message}`)
  }
  const account = await accountSenderConfig(supabase, accountId, secretKey)
  if (account.blocked === 'verifactu-off') return { sent: 0, parked: 0, blocked: account.blocked, estadoEnvio: null }

  const { data: pendingRaw } = await supabase.rpc('factura_records_awaiting_aeat', { p_account_id: accountId })

  // Parked records are dropped HERE rather than by the query, so the thing
  // that counts what is owed and the thing that decides what to send do not
  // disagree about the word "outstanding". They are still owed; they are just
  // not going out again until someone looks at them.
  const owed = (pendingRaw ?? []) as PendingRecord[]
  const parked = owed.filter((p) => p.parked).length
  const sendable = owed.filter((p) => !p.parked)

  // One chain per submission, sent to that chain's own service -- see
  // chooseChain. The test chain drains first; the production one waits until
  // the clinic is live.
  const { data: chainRows } = owed.length
    ? await supabase.from('factura_records').select('id, environment, record_type, factura_id').in('id', owed.map((p) => p.factura_record_id))
    : { data: [] as { id: string; environment: string; record_type: string; factura_id: string }[] }
  const environmentOf = new Map((chainRows ?? []).map((r) => [r.id, r.environment === 'production' ? 'production' : 'test'] as const))
  const rowOf = new Map((chainRows ?? []).map((r) => [r.id, r]))
  // Facturas whose alta the AEAT does not hold yet: an anulación of one of
  // them has to wait (sendableBeforeAnulacionWait).
  const unacceptedAltas = new Set(
    (chainRows ?? []).filter((r) => r.record_type === 'alta').map((r) => r.factura_id),
  )
  const chain = chooseChain(
    sendable.map((p) => ({ sequence: p.sequence, environment: environmentOf.get(p.factura_record_id) ?? 'test' })),
    account.mode === 'live' ? 'production' : 'test',
  )
  if (chain.blocked === 'production-not-enabled') return { sent: 0, parked, blocked: chain.blocked, estadoEnvio: null }
  const pending = sendableBeforeAnulacionWait(
    sendable
      .filter((p) => (environmentOf.get(p.factura_record_id) ?? 'test') === chain.environment)
      .map((p) => ({ ...p, recordType: rowOf.get(p.factura_record_id)?.record_type ?? 'alta', facturaId: rowOf.get(p.factura_record_id)?.factura_id ?? '' })),
    unacceptedAltas,
  ).slice(0, MAX_RECORDS_PER_SUBMISSION)

  const { data: readyAtRaw } = await supabase.rpc('factura_submission_ready_at', { p_account_id: accountId })
  const readyAt = new Date((readyAtRaw as unknown as string) ?? Date.now())

  // The chain decides the service: once a clinic is live, a test record still
  // owed goes to the test service it was chained for.
  const effective: SenderConfig = { ...account.config, environment: chain.environment ?? 'test' }

  const blocked = transmissionBlockedBy({ config: effective, pendingCount: pending.length, readyAt }) ?? account.blocked
  if (blocked) return { sent: 0, parked, blocked, estadoEnvio: null }

  const built = await buildRecordsFor(supabase, accountId, pending, effective)
  if (built.registros.length === 0) return { sent: 0, parked, blocked: 'nothing-to-send', estadoEnvio: null }

  // One envelope's worth, split out so a batch the AEAT refuses WHOLESALE can
  // be sent again a record at a time -- see the caller below.
  const submit = async (
    registros: string[],
    attempts: { recordId: string; attempt: number; serieNumber: string; operation: 'Alta' | 'Anulacion' }[],
  ): Promise<{ sent: number; estadoEnvio: string | null; schemaFault: boolean }> => {
    const envelope = buildRegFactuEnvelope({ obligado: built.obligado, registros })
    const sentAt = new Date().toISOString()

    let responseXml: string
    let httpStatus = 0
    try {
      const res = await postWithCertificate(
        verifactuEndpoint(effective.environment, effective.certificateType ?? 'representative'),
        envelope,
        effective,
      )
      httpStatus = res.status
      responseXml = res.body
    } catch (err) {
      // Nothing was judged, so nothing is known about the payload. Recorded as
      // its own status precisely so it is not mistaken for a rejection, and so
      // it does not set a pace that holds the retry back.
      writeErrors.push(...await recordAttempts(supabase, accountId, attempts, {
        status: 'transport_error',
        sentAt,
        errorMessage: err instanceof Error ? err.message : String(err),
      }))
      return { sent: 0, estadoEnvio: null, schemaFault: false }
    }

    const parsed = parseVerifactuResponse(responseXml)

    // A response with no EstadoEnvio is not a VERI*FACTU response: an error
    // page, a refusal, a gateway. Previously this fell through the per-record
    // loop, matched nothing, wrote nothing, and left the records owed with no
    // record of having tried -- indistinguishable from never having run.
    //
    // Recorded as a transport error, because that is what it is: the payload
    // was never judged. The status and the first of the body go in the message,
    // since the whole point is that somebody can read what came back.
    if (!parsed.estadoEnvio) {
      writeErrors.push(...await recordAttempts(supabase, accountId, attempts, {
        status: 'transport_error',
        sentAt,
        errorMessage: describeUnjudged(httpStatus, responseXml),
      }))
      return { sent: 0, estadoEnvio: null, schemaFault: true }
    }

    // Matched by serie number, which is what the AEAT echoes back. A line with
    // no match is not silently dropped -- it is left for the next run to retry,
    // because a record we cannot confirm was accepted is a record still owed.
    // The same rejection, every minute, is one fact and not fourteen hundred.
    //
    // Repeated transport errors were collapsed already; AEAT answers were not,
    // on the reasoning that no two are redundant. That holds for DIFFERENT
    // answers and fails badly for the same one: 21 records refused for the same
    // field grew this table by 145 rows in ten minutes, and would have added
    // thirty thousand a day. The same flood, wearing a different status.
    //
    // So an identical verdict on the same record refreshes its row. A verdict
    // that CHANGES -- rejected then accepted, or a different error -- is always
    // a new row, because that transition is the history worth keeping.
    const { data: existing } = await supabase
      .from('factura_record_submissions')
      .select('id, factura_record_id, status, error_code, repeats')
      .in('factura_record_id', attempts.map((a) => a.recordId))

    for (const attempt of attempts) {
      // By number AND operation: an anulación names the same factura as its
      // alta, so in one response the two answers share a serie number.
      const matched = parsed.lines.find(
        (l) => l.serieNumber === attempt.serieNumber && (l.operation ?? 'Alta') === attempt.operation,
      )
      // The AEAT refused the submission as a whole and said nothing about this
      // record by name. That used to write nothing at all -- the reason was
      // read, discarded, and the record went on being refused every minute
      // with no trace of why. Seen on 26 Sep 2026: F-2026-0064 came back
      // Incorrecto on every tick after the certificate was re-uploaded, and
      // the table's newest row for it was from the 23rd. Recorded now as a
      // refusal of this record, with the AEAT's own words, so it is visible,
      // collapses like any other repeated verdict, and parks after ten.
      const line =
        matched?.estado
          ? matched
          : parsed.estadoEnvio === 'Incorrecto'
            ? { estado: 'Incorrecto' as const, errorCode: 'envio', errorMessage: `La AEAT rechazó el envío completo: ${responseText(responseXml)}` }
            : null
      if (!line?.estado) continue

      const same = (existing ?? []).find(
        (e) =>
          e.factura_record_id === attempt.recordId &&
          e.status === line.estado &&
          (e.error_code ?? null) === (line.errorCode ?? null),
      )
      if (same) {
        // error_message too, and it is not cosmetic. The row is matched on
        // status and error_code, so the SAME code arriving with a DIFFERENT
        // explanation refreshes this row -- and without this line it keeps the
        // explanation it was created with, for ever.
        //
        // That happened on 23 Sep and cost a wrong diagnosis. Sixteen F1s were
        // rejected 1239 for NIF:00000000T; the stand-in was then changed, they
        // were rejected 1239 again for a different reason entirely, and the
        // table still read "NIF:00000000T" -- a value the deployed code could
        // no longer produce. Only the rectificativas showed the true message,
        // and only because their code had changed from 1114, forcing a new
        // row. Reading the table honestly meant comparing created_at against
        // sent_at to work out that the text predated the code.
        //
        // The transport_error path a few lines down already updates it, so
        // this was an inconsistency rather than a rule.
        //
        // `repeats` is the one thing the collapse would otherwise destroy.
        // Folding identical verdicts into one row is what keeps this table
        // readable, but it also erases how many times the AEAT has said the
        // same thing -- and that count is the only honest signal for when to
        // stop asking. Counting rows cannot recover it: a record stuck on
        // 3002 for a day has exactly one 3002 row.
        const { error: updateError } = await supabase
          .from('factura_record_submissions')
          .update({
            sent_at: sentAt,
            responded_at: new Date().toISOString(),
            wait_seconds: parsed.waitSeconds,
            error_message: line.errorMessage,
            repeats: (same.repeats ?? 1) + 1,
          })
          .eq('id', same.id)
        noteWrite(`${attempt.serieNumber} repeat`, updateError)
        continue
      }

      const { error: insertError } = await supabase.from('factura_record_submissions').insert({
        account_id: accountId,
        factura_record_id: attempt.recordId,
        attempt: attempt.attempt,
        status: line.estado,
        aeat_csv: parsed.csv,
        error_code: line.errorCode,
        error_message: line.errorMessage,
        wait_seconds: parsed.waitSeconds,
        sent_at: sentAt,
        responded_at: new Date().toISOString(),
      })
      noteWrite(`${attempt.serieNumber} attempt ${attempt.attempt}`, insertError)
    }

    return {
      sent: parsed.lines.filter((l) => l.estado === 'Correcto' || l.estado === 'AceptadoConErrores').length,
      estadoEnvio: parsed.estadoEnvio,
      schemaFault: false,
    }
  }

  // A schema fault condemns the ENVELOPE, not every record inside it. The AEAT
  // validates the document before it judges anything in it, so one malformed
  // registro is answered with a SOAP Fault and NOTHING is evaluated -- the
  // valid records batched alongside it are refused for a defect they do not
  // have.
  //
  // #379 fixed the one that caused this: a Destinatarios block carrying a name
  // and no NIF. It took 27 records off the air when 22 were wrong, and among
  // the five it had no business touching were F2 simplificadas, which carry no
  // Destinatarios at all. The field is fixed; the amplification is not, and it
  // is the part that turns the next such mistake into an outage.
  //
  // So when the envelope comes back unjudged, send them again one at a time.
  // Nothing in a fault says WHICH record was malformed, so letting each earn
  // its own answer is also the only way to find out. The blast radius becomes
  // one record instead of the queue.
  //
  // Only on THIS outcome: a genuine transport failure means the service was
  // never reached, and retrying it once per record would multiply an outage
  // rather than isolate anything.
  const outcome = await submit(built.registros, built.attempts)
  if (!outcome.schemaFault || built.registros.length === 1) {
    return { sent: outcome.sent, parked, blocked: null, estadoEnvio: outcome.estadoEnvio, ...(writeErrors.length ? { writeErrors } : {}) }
  }

  let sent = 0
  let estadoEnvio: string | null = null
  for (let i = 0; i < built.registros.length; i++) {
    const one = await submit([built.registros[i]], [built.attempts[i]])
    sent += one.sent
    estadoEnvio = one.estadoEnvio ?? estadoEnvio
  }
  return { sent, parked, blocked: null, estadoEnvio, ...(writeErrors.length ? { writeErrors } : {}) }
}

/**
 * The readable text of an AEAT response, for a row a person will read: tags
 * dropped, whitespace collapsed, and cut short. The envelope's own markup is
 * noise; the codes and descriptions inside it are the explanation.
 */
function responseText(xml: string): string {
  return xml
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500)
}

/**
 * Writes one row per record for this attempt.
 *
 * A transport error that persists is NOT written every tick. The sender runs
 * every minute and an outage lasts as long as it lasts: 63 owed records times
 * 1,440 ticks is ninety thousand rows a day, all saying the same thing, in
 * the table whose job is to make the exceptional visible. So a repeated
 * transport error refreshes the existing row instead of adding to it -- the
 * evidence is that it is still failing, not how many times it has been tried.
 *
 * An answer FROM the AEAT is always a new row. Those are the fiscal record of
 * what was said about each registro, and none of them is redundant.
 */
async function recordAttempts(
  supabase: SupabaseClient<Database>,
  accountId: string,
  attempts: { recordId: string; attempt: number; serieNumber: string; operation: 'Alta' | 'Anulacion' }[],
  outcome: { status: string; sentAt: string; errorMessage?: string },
): Promise<string[]> {
  const errors: string[] = []
  if (outcome.status === 'transport_error') {
    const ids = attempts.map((a) => a.recordId)
    const { data: latest } = await supabase
      .from('factura_record_submissions')
      .select('factura_record_id, status')
      .in('factura_record_id', ids)
      .eq('status', 'transport_error')
    const alreadyFailing = new Set((latest ?? []).map((r) => r.factura_record_id))

    const fresh = attempts.filter((a) => !alreadyFailing.has(a.recordId))
    if (fresh.length === 0) {
      // Still broken, already on record. Refresh when it was last seen so the
      // row does not read as stale, and write nothing new.
      const { error } = await supabase
        .from('factura_record_submissions')
        .update({ sent_at: outcome.sentAt, error_message: outcome.errorMessage ?? null })
        .in('factura_record_id', ids)
        .eq('status', 'transport_error')
      if (error) errors.push(`transport_error refresh: ${error.message}`)
      return errors
    }
    attempts = fresh
  }

  for (const a of attempts) {
    const { error } = await supabase.from('factura_record_submissions').insert({
      account_id: accountId,
      factura_record_id: a.recordId,
      attempt: a.attempt,
      status: outcome.status,
      error_message: outcome.errorMessage ?? null,
      sent_at: outcome.sentAt,
    })
    if (error) errors.push(`${a.serieNumber} attempt ${a.attempt}: ${error.message}`)
  }
  return errors
}

/**
 * Turns pending records into RegistroAlta elements, in chain order.
 *
 * Reads each record's own stored values rather than recomputing anything: the
 * record is the fiscal artifact, and the huella it carries is what the AEAT
 * will check. Rebuilding those numbers from the factura would risk sending
 * something that disagrees with the hash.
 */
async function buildRecordsFor(
  supabase: SupabaseClient<Database>,
  accountId: string,
  pending: PendingRecord[],
  config: SenderConfig,
) {
  const ids = pending.map((p) => p.factura_record_id)
  const { data: records } = await supabase
    .from('factura_records')
    .select('id, factura_id, record_type, sequence, issuer_nif, serie_number, issued_on, invoice_type, cuota_total_cents, importe_total_cents, generated_at, previous_huella, huella')
    .in('id', ids)
    .order('sequence')

  const { data: clinic } = await supabase
    .from('clinics')
    .select('legal_name, name, tax_id')
    .eq('account_id', accountId)
    .order('created_at')
    .limit(1)
    .maybeSingle()

  const { data: indicador } = await supabase.rpc('sif_indicador_multiples_ot')

  const facturaIds = (records ?? []).map((r) => r.factura_id)
  const { data: facturas } = await supabase
    .from('facturas')
    .select('id, patient_id, recipient_patient_id, description, tax_base_cents, tax_rate_bp, tax_amount_cents, tax_exemption_code, tax_type, recipient_name, recipient_nif, rectifies_factura_id, rectification_type, rectified_base_cents, rectified_tax_cents')
    .in('id', facturaIds)

  // The factura each rectificativa corrects, identified by its own RECORD
  // rather than by the factura row. FacturasRectificadas names the invoice the
  // way the AEAT knows it -- emisor, serie, date -- and the record is what was
  // actually transmitted under those three, so reading them from there cannot
  // drift from what the AEAT holds.
  const rectifiedIds = [...new Set((facturas ?? []).map((f) => f.rectifies_factura_id).filter(Boolean))] as string[]
  const { data: rectified } = rectifiedIds.length
    ? await supabase
        .from('factura_records')
        .select('factura_id, issuer_nif, serie_number, issued_on')
        .in('factura_id', rectifiedIds)
        // Its alta: once annulled it has a second record under the same number.
        .eq('record_type', 'alta')
    : { data: [] as { factura_id: string; issuer_nif: string; serie_number: string; issued_on: string }[] }

  // The patient behind each factura, for the recipient name. A factura that
  // has not been delivered carries no frozen recipient -- the name resolves
  // from the patient at render time, and the record has to resolve it the
  // same way or it sends an empty NombreRazon and is refused.
  // A factura addressed to a minor's tutor (recipient_patient_id) names the
  // tutor, as its PDF does (facturaData.ts).
  const addresseeOf = (f: { patient_id: string; recipient_patient_id?: string | null }) => f.recipient_patient_id ?? f.patient_id
  const patientIds = [...new Set((facturas ?? []).map(addresseeOf).filter(Boolean))]
  const { data: patients } = patientIds.length
    ? await supabase.from('patients').select('id, first_name, last_name, national_id').in('id', patientIds)
    : { data: [] as { id: string; first_name: string; last_name: string | null; national_id: string | null }[] }

  const registros: string[] = []
  const attempts: { recordId: string; attempt: number; serieNumber: string; operation: 'Alta' | 'Anulacion' }[] = []

  for (const r of records ?? []) {
    const f = (facturas ?? []).find((x) => x.id === r.factura_id)
    if (!f) continue
    const operation = r.record_type === 'anulacion' ? ('Anulacion' as const) : ('Alta' as const)

    // The predecessor in full: the AEAT re-walks the chain, so its huella
    // alone does not identify it.
    //
    // Within the same chain. The first production record has none, and goes
    // as PrimerRegistro -- naming the last TEST record here would point the
    // production service at a record it never received.
    const { data: prev } = await supabase
      .from('factura_records')
      .select('issuer_nif, serie_number, issued_on')
      .eq('account_id', accountId)
      .eq('environment', config.environment)
      .lt('sequence', r.sequence)
      .order('sequence', { ascending: false })
      .limit(1)
      .maybeSingle()

    registros.push(operation === 'Anulacion'
      ? buildRegistroAnulacion({
          record: {
            issuerNif: r.issuer_nif,
            serieNumber: r.serie_number,
            issuedOn: r.issued_on,
            generatedAt: r.generated_at,
            previousHuella: r.previous_huella,
            huella: r.huella,
          },
          previousRecord: prev ? { issuerNif: prev.issuer_nif, serieNumber: prev.serie_number, issuedOn: prev.issued_on } : null,
          accountId,
          indicadorMultiplesOt: (indicador as unknown as string) ?? 'S',
        })
      : buildRegistroAlta({
        record: {
          issuerNif: r.issuer_nif,
          serieNumber: r.serie_number,
          issuedOn: r.issued_on,
          invoiceType: r.invoice_type,
          cuotaTotalCents: r.cuota_total_cents,
          importeTotalCents: r.importe_total_cents,
          generatedAt: r.generated_at,
          previousHuella: r.previous_huella,
          huella: r.huella,
        },
        previousRecord: prev ? { issuerNif: prev.issuer_nif, serieNumber: prev.serie_number, issuedOn: prev.issued_on } : null,
        factura: {
          description: f.description,
          taxBaseCents: f.tax_base_cents ?? 0,
          taxRateBp: f.tax_rate_bp ?? 0,
          taxAmountCents: f.tax_amount_cents ?? 0,
          taxExemptionCode: f.tax_exemption_code,
          taxType: f.tax_type,
          recipientName: f.recipient_name,
          recipientNif: f.recipient_nif,
          patientName: (() => {
            const p = (patients ?? []).find((x) => x.id === addresseeOf(f))
            return p ? [p.first_name, p.last_name].filter(Boolean).join(' ') : null
          })(),
          // '' is a NIF taken off on purpose («Corregir factura»); only one
          // never fixed (null) is read from the record.
          patientNif: f.recipient_nif === null ? ((patients ?? []).find((x) => x.id === addresseeOf(f))?.national_id ?? null) : null,
        },
        replaces: f.rectification_type === 'S' ? { baseCents: f.rectified_base_cents ?? 0, taxCents: f.rectified_tax_cents ?? 0 } : null,
        rectifies: (() => {
          const o = (rectified ?? []).find((x) => x.factura_id === f.rectifies_factura_id)
          return o ? { issuerNif: o.issuer_nif, serieNumber: o.serie_number, issuedOn: o.issued_on } : null
        })(),
        issuerName: clinic?.legal_name || clinic?.name || '',
        accountId,
        indicadorMultiplesOt: (indicador as unknown as string) ?? 'S',
        // Nothing is flagged on a resend, and the omission IS the fix.
        //
        // This passed `afterRejection: p?.last_status === 'Incorrecto'`, which
        // put Subsanacion and RechazoPrevio on every record the AEAT had
        // refused. That pair says "amend the registro you hold"; the AEAT held
        // none of them, having rejected them, and answered 3002 "No existe el
        // registro de facturación" -- itself an Incorrecto, which set the flag
        // again on the next tick, and the one after. Twenty-two records
        // reached a state no future attempt could get them out of.
        //
        // A rejected record was never registered, so it goes again as an
        // ordinary alta carrying nothing. See `subsanacion` in registroAlta.ts
        // for the flag that remains, and what it is actually for.
        // Anything that is not production gets a stand-in destinatario. The
        // environment has only ever chosen the endpoint -- the document was
        // built the same either way -- so real patients were being identified
        // to the AEAT's test service. Defaulting on the NOT-production side is
        // the safe direction: a mistake leaves preproduction holding a name
        // nobody has, rather than production holding the wrong one.
        anonymiseRecipient: config.environment !== 'production',
      }),
    )

    // Attempt numbers continue AFTER the highest one the record has, which is
    // not the same as counting its rows. (factura_record_id, attempt) is
    // unique, and repeated verdicts are folded into one row, so rows and
    // attempts drift apart: F-2026-0064 had 19 rows numbered 12..30, so "rows
    // + 1" was always 20 -- taken -- and every answer the AEAT gave it from
    // 26 Sep was refused by the database and silently lost.
    const { data: lastAttempt } = await supabase
      .from('factura_record_submissions')
      .select('attempt')
      .eq('factura_record_id', r.id)
      .order('attempt', { ascending: false })
      .limit(1)
      .maybeSingle()
    attempts.push({ recordId: r.id, attempt: (lastAttempt?.attempt ?? 0) + 1, serieNumber: r.serie_number, operation })
  }

  return {
    registros,
    attempts,
    obligado: { nif: clinic?.tax_id ?? '', nombreRazon: clinic?.legal_name || clinic?.name || '' },
  }
}

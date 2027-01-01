#!/usr/bin/env node
// Fails when the latest migration restating a function has lost something an
// earlier migration put into it.
//
// A plpgsql function that many features extend gets restated in full by
// whichever migration touches it next, copied from whatever version the
// author was looking at. A copy taken from an older file silently undoes
// every change made since, and nothing else notices: the function still
// works, every test still passes. patients_matching lost its account
// narrowing that way -- 20261111191500 added it, 20261118122723 restated the
// function from an older copy -- and the 15-minute segment refresh went back
// to reading every clinic's patients for every segment, in production, for
// eleven days.
//
// Each entry names a function and the lines its latest restatement must
// still carry. When you add something a later restatement must keep, add a
// marker for it here.
import { readdirSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dir = join(root, 'supabase/migrations')

const REQUIRED = {
  patients_matching: [
    // 20261111191500: the cron says which account it reads.
    "current_setting('quiroflow.matching_account', true)",
    // 20261129121500: a segment's conditions, through the one evaluator.
    'public.audience_rule_ids(',
    // 20261118122723: a phone search reduced to its digits.
    'phone_search',
    // 20261207090000: who is still coming (utils/patientActivity.ts).
    "f->>'activity'",
    // 20270101182000: how the home exercises go (Ejercicios › Pacientes).
    "f->>'exerciseDone'",
  ],
  anonymize_patient: [
    // 20261127110640: the name someone goes by.
    'preferred_name = null',
    // 20261211161402: what an integration attached through the API.
    "metadata = '{}'::jsonb",
  ],
  merge_patients: [
    // 20261106053857: who may act for whom in the app. 20261109181443: the
    // types a patient has. Both were lost to a copy, and back since
    // 20261228210000 with the rest of these.
    'update patient_managers set manager_patient_id = p_survivor_id',
    'update patient_type_members set patient_id = p_survivor_id',
    'update whatsapp_calendar_links set sent_to_patient_id = p_survivor_id',
    'retention_kept_until   = greatest(',
    // 20261228131500: a practitioner's own patients.
    'update patient_own_claims set patient_id = p_survivor_id',
  ],
  webhook_public_fields: [
    // 20261211161402: webhooks carry the API's metadata.
    "'metadata'",
  ],
  fn_dispatch_webhook_event: [
    // 20261214074836: sample patients and their visits fire no webhook.
    'is_sample',
    // 20261217210650: sent through the outbox, pg_net only as the fallback.
    'insert into http_outbox',
    'public.pg_net_post(',
  ],
  create_public_booking: [
    // 20261224081500: when a lead is attached to an existing record.
    'v_patient_is_new',
    'lead_number_fits_patient(',
  ],
  leads_follow_appointments: ['lead_number_fits_patient('],
  dispatch_receptionist_reply: [
    // 20261217210650: through the outbox, pg_net only where it exists.
    'insert into public.http_outbox',
    'public.http_outbox_worker_live()',
  ],
}

const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
const failures = []
for (const [fn, markers] of Object.entries(REQUIRED)) {
  const pattern = new RegExp(`create\\s+or\\s+replace\\s+function\\s+(public\\.)?${fn}\\s*\\(`, 'i')
  const latest = [...files].reverse().find((f) => pattern.test(readFileSync(join(dir, f), 'utf8')))
  if (!latest) {
    failures.push(`${fn}: no migration defines it`)
    continue
  }
  // What later migrations patched into it in place (pg_get_functiondef and
  // replace) counts too: they run after it.
  const patched = files.filter((f) => f > latest).map((f) => readFileSync(join(dir, f), 'utf8')).filter((s) => s.includes(`pg_get_functiondef('public.${fn}(`))
  const sql = [readFileSync(join(dir, latest), 'utf8'), ...patched].join('\n')
  for (const m of markers) if (!sql.includes(m)) failures.push(`${fn}: ${latest} restates it without \`${m}\``)
}

if (failures.length) {
  console.error('A restated function lost part of an earlier migration:\n')
  for (const f of failures) console.error(`  - ${f}`)
  console.error('\nRestate it from the latest migration that defines it, not an older copy.')
  process.exit(1)
}
console.log(`check-function-restatements: ${Object.keys(REQUIRED).length} function(s) keep what they should.`)

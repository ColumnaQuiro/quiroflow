import { createHmac, randomUUID } from 'node:crypto'
import { automationFieldValue as recipientFieldValue, withAnswerFallback, recallSignerId, recallHoldReason, RECALL_HOLD_DAYS, leadAnswersFromEvents, type MergeContext } from '~/utils/automationFields'
import { toE164 } from '~/utils/phone'
import { accountRegion } from '~/utils/money'
import { renderTemplateFields } from '~/utils/docFields'
import { docInLanguage, docTranslationsOf } from '~/utils/docTranslations'
import { formStillValid, openCopyToReuse, type OpenFormCopy } from '~/utils/formCopy'
import { patientAttributeLinkValues, patientAttributeMergeVars } from '~/utils/patientAttributes'
import { templateLanguageToSend, templateVariantForLanguage } from '~/utils/templateLanguage'
import { phoneForUrlButton } from '~/utils/whatsappUrlButton'
import { isFormButton } from '~/utils/whatsappTemplateDraft'
import { slotOrder } from '~/utils/whatsappTemplateSlots'
import { metaSendErrorMessage } from '~/utils/whatsappTemplateSend'
import { fillSessionText, inServiceWindow, sessionMessageOf, type SessionMessage } from '~/utils/whatsappSessionMessage'
import { sendWhatsAppMediaLink, sendWhatsAppText } from '~/server/utils/whatsappSend'
import { postToPublicUrl } from '~/server/utils/httpOutbox'
import { templateForm } from '~/server/utils/whatsappTemplateForms'
import { fillTemplateComponents, templateSendValues } from '~/server/utils/whatsappTemplateFill'
import { sendableEmailAddress } from '~/utils/emailAddress'
import { automationEmailHtml, unsubscribeHeaders, type UnsubscribeLinks } from '~/utils/automationEmail'
import { asEmailDesign, emailDesignHasContent, emailDesignHtml, emailDesignTokens, emailStepSendsForm, type EmailBranding } from '~/utils/emailDesign'
import { serviceSupabase } from '~/server/utils/serviceSupabase'
import { unsubscribeLinks } from '~/server/utils/unsubscribe'
import { contactableTutor, tutorEmailNote } from '~/server/utils/minorTutor'
import { EmailDeferred } from '~/server/utils/emailBudget'
import { isAnswered } from '~/server/utils/reminderAnswers'
import { emailFromOf, emailSenderFor, fallbackEmailConfig, sentByEmailDetail, whatsAppFallbackApplies, type WhatsAppMiss } from '~/utils/automationFallback'

// The server runs in UTC, so formatting a UTC Date with toLocaleString and no
// timeZone renders the UTC wall-clock time, not the clinic's -- a booking at
// 16:00 Madrid time (CEST, UTC+2) would merge into a message as "14:00".
// There's no per-account timezone column yet, so this is hardcoded the same
// way same-day-cron.post.ts and appointmentNotifications.ts hardcode it.

// Shared by both the trigger-based fire endpoint and the one-off "Send Now"
// endpoint: both ultimately just need to run one rule's actions for one
// patient. Kept here (server/utils/*.ts auto-imports into server routes per
// Nitro convention, same as requirePermission.ts) so neither endpoint
// duplicates the WhatsApp/email/webhook sending logic.
export interface PatientForAction {
  id: string
  first_name: string
  last_name: string | null
  email: string | null
  is_minor?: boolean
  do_not_contact?: boolean
  marketing_channels?: string[]
  date_of_birth?: string | null
  address?: string | null
  city?: string | null
  postal_code?: string | null
  country?: string | null
  national_id?: string | null
  occupation?: string | null
  gender?: string | null
  emergency_contact?: string | null
  /** 'es', 'en'… -- which version of a form or a template they are sent. */
  preferred_language?: string | null
}
/**
 * A lead, for the purposes of being messaged. Deliberately not shaped like a
 * patient: a lead has one name field, carries its own phone rather than a
 * patient_contact_numbers row, and has no clinical or billing history to
 * merge into anything.
 */
export interface LeadForAction {
  id: string
  full_name: string
  email: string | null
  /** Bare E.164 as the leads table stores it. */
  phone: string | null
  marketing_consent_at?: string | null
}

/**
 * Who a rule is being run for.
 *
 * The engine was written when the only answer was "a patient", and nine call
 * sites still pass one. Rather than rewrite those, both kinds are narrowed to
 * this shape at the door, and everything downstream reads the shape instead
 * of the row. `patient` is present only for patient-backed recipients, and is
 * what the patient-only features (doc-template links, contact numbers) check
 * before doing anything -- so a lead cannot silently acquire a health-history
 * form or a patient's phone number.
 */
interface Recipient {
  kind: 'patient' | 'lead'
  id: string
  firstName: string
  lastName: string | null
  email: string | null
  /** Set when the recipient carries its own number, as a lead does. */
  phone?: string
  canContact: boolean
  /** Channels this recipient may receive *marketing* on. */
  marketingChannels: string[]
  patient?: PatientForAction
  /**
   * The patient record the message is delivered to and filed under: the
   * patient's own, or a minor's tutor's. Its phone numbers are the ones
   * tried, and its thread is where the message (and any reply) lives.
   */
  contactPatientId?: string
  /** The language the person reading it prefers -- the tutor's, for a minor. */
  preferredLanguage: string | null
  /** Set when a minor's message is going to their tutor instead. */
  viaTutor: boolean
}

/**
 * A patient as somebody to message.
 *
 * A do-not-contact patient gets nothing. A minor is never messaged
 * themselves: a rule that is not marketing reaches their tutor instead
 * (minorTutor.ts) -- the tutor's phone, email and language, under the tutor's
 * own do-not-contact flag -- while every merge field (first_name, the
 * appointment, a form link) still describes the minor, whose care it is about.
 * A minor without a tutor who can be contacted gets nothing, as before, and
 * marketing never reaches a minor or goes to their tutor on their account.
 */
async function patientRecipient(supabase: any, patient: PatientForAction, isMarketing: boolean): Promise<Recipient> {
  const own: Recipient = {
    kind: 'patient',
    id: patient.id,
    firstName: patient.first_name ?? '',
    lastName: patient.last_name ?? null,
    email: patient.email ?? null,
    canContact: !patient.is_minor && !patient.do_not_contact,
    marketingChannels: patient.marketing_channels ?? [],
    patient,
    contactPatientId: patient.id,
    preferredLanguage: patient.preferred_language ?? null,
    viaTutor: false,
  }
  if (!patient.is_minor) return own
  const tutor = patient.do_not_contact || isMarketing ? null : await contactableTutor(supabase, patient.id)
  if (!tutor) return { ...own, canContact: false, marketingChannels: [] }
  return {
    ...own,
    email: tutor.email,
    canContact: true,
    marketingChannels: [],
    contactPatientId: tutor.id,
    preferredLanguage: tutor.preferredLanguage ?? patient.preferred_language ?? null,
    viaTutor: true,
  }
}

function leadRecipient(lead: LeadForAction): Recipient {
  // A lead who enquired can be answered -- that is transactional, and it is
  // the entire reason they gave us a number. Marketing is a separate
  // question, and the answer is only yes where consent was recorded at
  // capture: LSSI-CE and GDPR want evidence, not an inference from the fact
  // that a row exists.
  const consented = Boolean(lead.marketing_consent_at)
  return {
    kind: 'lead',
    id: lead.id,
    firstName: (lead.full_name ?? '').trim().split(/\s+/)[0] ?? '',
    lastName: (lead.full_name ?? '').trim().split(/\s+/).slice(1).join(' ') || null,
    email: lead.email ?? null,
    phone: lead.phone ?? undefined,
    canContact: Boolean(lead.phone || lead.email),
    marketingChannels: consented ? ['whatsapp', 'email'] : [],
    preferredLanguage: null,
    viaTutor: false,
  }
}

export interface ActionRow {
  id: string
  // 'delay' is handled by the sequence runner before it ever reaches here --
  // it is a pause, not something to send -- but it shares the table and so
  // the type.
  action_type: 'whatsapp_template' | 'email' | 'webhook' | 'delay'
  config: Record<string, any>
}
/**
 * An action that was deliberately not delivered, as opposed to one that
 * failed: no consent, no number to send to, a channel the clinic never
 * connected. Retrying cannot change any of these, so the drip carries on past
 * them -- but the reason is kept, because "why did this lead get nothing" is
 * exactly the question the Executions tab exists to answer.
 */
export class ActionSkipped extends Error {
  /** For a WhatsApp step: why, in the terms its email fallback decides on (utils/automationFallback.ts). */
  constructor(message: string, readonly miss?: WhatsAppMiss) {
    super(message)
  }
}

/** Meta refused a WhatsApp message that was sent: a failure, and one a step's email fallback covers. */
export class WhatsAppRefused extends Error {}

/** Why a WhatsApp send threw, when it is a reason its email fallback can stand in for. */
function whatsAppMissOf(e: unknown): WhatsAppMiss | null {
  if (e instanceof WhatsAppRefused) return 'refused'
  if (e instanceof ActionSkipped) return e.miss ?? null
  return null
}

/** What one action did, for the sequence runner's execution history. */
export interface ActionOutcome {
  actionId: string
  actionType: ActionRow['action_type']
  /**
   * 'deferred': not sent because the day's email budget is spent (or the
   * providers refused on quota). Only ever inside an emailBudget scope, which
   * only the automation engine opens: it parks the run until `retryAt`.
   */
  status: 'sent' | 'dry_run' | 'skipped' | 'failed' | 'deferred'
  detail: string | null
  retryAt?: string
}

export interface TriggerBody {
  triggerEvent: string
  patientId: string
  appointmentId?: string
  invoiceId?: string
  membershipId?: string
}

export async function runRuleActions(
  supabase: any,
  accountId: string,
  ruleId: string,
  patient: PatientForAction,
  origin: string,
  appointmentId?: string,
  triggerBody?: TriggerBody,
  extraContext?: Partial<MergeContext>,
) {
  const [{ data: rule }, { data: actions }] = await Promise.all([
    supabase.from('automation_rules').select('is_marketing, dry_run').eq('id', ruleId).maybeSingle(),
    supabase.from('automation_actions').select('id, action_type, config').eq('rule_id', ruleId).order('position'),
  ])

  await runActionsList(supabase, accountId, (actions ?? []) as ActionRow[], patient, origin, rule?.is_marketing ?? false, appointmentId, triggerBody, undefined, extraContext, rule?.dry_run ?? false, ruleId)
}

// Split out from runRuleActions so a caller that already has an in-memory
// list of actions (the editor drawer's "Send test to me", which tests the
// unsaved draft on screen) can run them without needing a persisted
// automation_actions/automation_rules row to read back -- test sends
// shouldn't have the side effect of writing a real, enabled rule to the
// database just so it can be read back out again.
export async function runActionsList(
  supabase: any,
  accountId: string,
  actions: ActionRow[],
  patient: PatientForAction,
  origin: string,
  isMarketing = false,
  appointmentId?: string,
  triggerBody?: TriggerBody,
  whatsappOverrideNumber?: string,
  // Caller-supplied merge values that can't be derived from appointmentId/
  // accountId alone -- e.g. waitlistOffer.ts's claim link and slot time,
  // which describe an appointment that doesn't exist as a row yet (claiming
  // is what creates it). Auto-resolved fields below still win their own keys
  // unconditionally rather than merging under extraContext, since only
  // waitlistOffer.ts (which never sets appointmentId) has any reason to pass
  // those two keys.
  extraContext?: Partial<MergeContext>,
  dryRun = false,
  // Set by runRuleActions, which knows the campaign. Left undefined by the
  // editor's "send test to me" -- counting a staff member's own test open
  // against the campaign would flatter every metric on the page.
  ruleId?: string,
) {
  const { problems } = await runForRecipient(supabase, accountId, actions, await patientRecipient(supabase, patient, isMarketing), origin, isMarketing, appointmentId, triggerBody, whatsappOverrideNumber, extraContext, dryRun, ruleId)
  return problems
}

/**
 * Runs a rule's actions for a lead rather than a patient.
 *
 * Its own entry point instead of a union on the existing one, so the nine
 * patient call sites keep their exact signature and a lead can never arrive
 * at one of them by accident.
 */
export async function runLeadRuleActions(
  supabase: any,
  accountId: string,
  ruleId: string,
  lead: LeadForAction,
  origin: string,
  extraContext?: Partial<MergeContext>,
  // A sequence runs one step at a time and has already read the rule's
  // actions to find where it got to, so it passes the step rather than
  // making this re-read them and run the lot.
  only?: ActionRow[],
): Promise<ActionOutcome[]> {
  const [{ data: rule }, { data: actions }, { data: formEvents }] = await Promise.all([
    supabase.from('automation_rules').select('is_marketing, dry_run').eq('id', ruleId).maybeSingle(),
    only
      ? Promise.resolve({ data: only })
      : supabase.from('automation_actions').select('id, action_type, config').eq('rule_id', ruleId).order('position'),
    // What they answered on the form they came in through (a Meta lead ad's
    // questions -- /api/public/v1/leads stores them as a 'qualification'
    // event), so each answer can fill a variable: {{answer_<question>}}.
    supabase.from('lead_events').select('body').eq('lead_id', lead.id).eq('kind', 'qualification').order('occurred_at'),
  ])

  const { outcomes } = await runForRecipient(
    supabase,
    accountId,
    (actions ?? []) as ActionRow[],
    leadRecipient(lead),
    origin,
    rule?.is_marketing ?? false,
    undefined,
    undefined,
    undefined,
    { ...extraContext, leadAnswers: leadAnswersFromEvents(formEvents ?? []) },
    rule?.dry_run ?? false,
    ruleId,
  )
  return outcomes
}

/**
 * Runs chosen steps of a rule for a patient and says what each one did.
 *
 * The automation engine's way in (server/utils/automationEngine.ts): a rule
 * that waits runs one step at a time, the way a lead drip always has, and has
 * to tell "not delivered on purpose" from "failed" to know whether to retry.
 * Everything below -- consent, dry run, templates, doc links, header media,
 * email tracking -- is the same code runRuleActions reaches; runRuleActions
 * itself is untouched, and still what every rule that does not wait goes
 * through.
 */
export async function runPatientRuleActions(
  supabase: any,
  accountId: string,
  ruleId: string,
  patient: PatientForAction,
  origin: string,
  appointmentId: string | undefined,
  triggerBody: TriggerBody | undefined,
  extraContext: Partial<MergeContext> | undefined,
  only: ActionRow[],
): Promise<ActionOutcome[]> {
  const { data: rule } = await supabase.from('automation_rules').select('is_marketing, dry_run').eq('id', ruleId).maybeSingle()
  const { outcomes } = await runForRecipient(
    supabase,
    accountId,
    only,
    await patientRecipient(supabase, patient, rule?.is_marketing ?? false),
    origin,
    rule?.is_marketing ?? false,
    appointmentId,
    triggerBody,
    undefined,
    extraContext,
    rule?.dry_run ?? false,
    ruleId,
  )
  return outcomes
}

/**
 * Everything a step's merge fields are filled from, for one recipient: the
 * appointment, the clinic, the account's links, and the patient's
 * practitioners and last visit.
 *
 * Resolved once per rule firing, not per action. The patient lookups run only
 * when `uses` says a step needs them -- one more read each, for a patient --
 * so a confirmation does not pay for a recall's fields. Shared by the send
 * and by the email editor's "Ver como" (previewMergeValues), so a preview
 * fills a field exactly the way the send will.
 */
async function buildMergeContext(
  supabase: any,
  accountId: string,
  recipient: Recipient,
  opts: {
    origin: string
    appointmentId?: string
    extraContext?: Partial<MergeContext>
    ruleId?: string
    /** A dry run, a test send or a preview: nothing that counts as sent is minted. */
    rehearsal: boolean
    uses: (source: string) => boolean
  },
): Promise<MergeContext> {
  const { origin, appointmentId, extraContext, ruleId, rehearsal, uses } = opts
  // The {{next_appointment}} merge token always refers to the appointment
  // that triggered this rule -- there's no other appointment in scope an
  // email action could mean instead.
  let nextAppointmentAt: string | undefined
  // The clinic behind the message: the appointment's own, else the account's
  // first active one. Its time zone formats the appointment variables, and its
  // name, phone and address are variables of their own (clinic_*), so a
  // clinic's WhatsApp template can say how to reach that location. Its email
  // is where a reply to an automated email goes.
  let clinic: { name: string | null; phone: string | null; address: string | null; timezone: string | null; email?: string | null; logo_storage_path?: string | null } | null = null
  // {{appointment_practitioner_first_name}}: who this appointment is with --
  // the team member, else the name an import or the API left on the row.
  let appointmentPractitionerFirstName: string | undefined
  if (appointmentId) {
    const { data: appt } = await supabase
      .from('appointments')
      .select('starts_at, practitioner_name, team_members(full_name), clinics(name, phone, address, timezone, email, logo_storage_path)')
      .eq('id', appointmentId)
      .maybeSingle()
    nextAppointmentAt = appt?.starts_at ?? undefined
    const practitioner = String((appt?.team_members as { full_name?: string } | null)?.full_name ?? appt?.practitioner_name ?? '').trim()
    appointmentPractitionerFirstName = practitioner.split(/\s+/)[0] || undefined
    clinic = (appt?.clinics as typeof clinic) ?? null
  }
  if (!clinic) {
    const { data } = await supabase.from('clinics').select('name, phone, address, timezone, email, logo_storage_path').eq('account_id', accountId).is('archived_at', null).order('created_at').limit(1).maybeSingle()
    clinic = data ?? null
  }
  // Also resolved once per firing, not per-action -- backs {{google_review_link}}
  // for the appointment.review_request campaign (and any other campaign that
  // wants it). A cheap extra query even when unused, same tradeoff as
  // nextAppointmentAt above, kept simple rather than conditioned on whether
  // any action actually references the token.
  const { data: account } = await supabase.from('accounts').select('google_review_url, slug, email_branding, region').eq('id', accountId).maybeSingle()
  const googleReviewUrl = await trackedReviewLink(supabase, accountId, recipient, origin, account?.google_review_url ?? null, {
    appointmentId,
    // Only when this rule actually sends the link. Minting on every firing
    // would put a review_requests row behind every appointment reminder the
    // clinic sends, and the Reputation funnel counts rows -- "412 review
    // requests sent" when four went out is worse than the blank it replaces.
    //
    // A test send and a dry run are excluded for the same reason: neither
    // reaches anybody, and both would still be counted.
    record: !rehearsal && uses('google_review_link'),
  })

  // {{satisfaction_link}}: the visit's "how did we do" page. Minted only when
  // a step here sends it, for a real patient and a real visit -- a test send
  // or a dry run reaches nobody, and Reputation counts the rows as sent.
  const satisfactionUrl =
    !rehearsal && appointmentId && recipient.kind === 'patient' && uses('satisfaction_link')
      ? await satisfactionLink(supabase, accountId, appointmentId, origin, ruleId)
      : undefined

  // {{video_link}}: an online visit's link, /v/<code>. The row is made with
  // the visit (video_visits); a visit at the clinic has none, and the field
  // is then empty.
  let videoCode: string | undefined
  if (appointmentId && (uses('video_link') || uses('video_code'))) {
    const { data: video } = await supabase.from('video_visits').select('join_code').eq('appointment_id', appointmentId).maybeSingle()
    videoCode = (video as { join_code?: string } | null)?.join_code ?? undefined
  }

  // The patient's own practitioner, read once for the fields that name them.
  const needsUsual = uses('practitioner_first_name') || uses('usual_practitioner_name')
  let usual: string | null = null
  if (recipient.kind === 'patient' && needsUsual) {
    const { data: p } = await supabase.from('patients').select('default_practitioner_id').eq('id', recipient.id).maybeSingle()
    usual = p?.default_practitioner_id ?? null
  }

  // {{practitioner_first_name}} and {{last_visit_month}}, the two a recall
  // reads: who the patient sees, and when they last came.
  let practitionerFirstName: string | undefined
  if (recipient.kind === 'patient' && uses('practitioner_first_name')) {
    // Their own practitioner unless they are away (recallSignerId); the rest
    // is read only then.
    const today = new Date().toISOString().slice(0, 10)
    const { data: absences } = await supabase
      .from('staff_absences')
      .select('team_member_id')
      .eq('account_id', accountId)
      .eq('status', 'approved')
      .lte('starts_on', today)
      .gte('ends_on', today)
    const away = new Set<string>(((absences ?? []) as { team_member_id: string }[]).map((a) => a.team_member_id))
    let signer = usual
    if (!usual || away.has(usual)) {
      const [{ data: visits }, { data: team }] = await Promise.all([
        supabase.from('appointments').select('practitioner_id').eq('patient_id', recipient.id).eq('status', 'completed').is('deleted_at', null).not('practitioner_id', 'is', null).order('starts_at', { ascending: false }).limit(20),
        supabase.from('team_members').select('id').eq('account_id', accountId).eq('is_practitioner', true).is('deleted_at', null).order('created_at'),
      ])
      signer = recallSignerId({
        usual,
        recentWith: ((visits ?? []) as { practitioner_id: string | null }[]).map((v) => v.practitioner_id).filter((id): id is string => Boolean(id)),
        away,
        practitioners: ((team ?? []) as { id: string }[]).map((m) => m.id),
      })
    }
    if (signer) {
      const { data: member } = await supabase.from('team_members').select('full_name').eq('id', signer).maybeSingle()
      practitionerFirstName = String(member?.full_name ?? '').trim().split(/\s+/)[0] || undefined
    }
  }
  // {{usual_practitioner_name}}: the one on the record, away or not -- and
  // what an email "from their practitioner" is signed with.
  let usualPractitionerName: string | undefined
  if (usual && uses('usual_practitioner_name')) {
    const { data: member } = await supabase.from('team_members').select('full_name').eq('id', usual).maybeSingle()
    usualPractitionerName = String(member?.full_name ?? '').trim() || undefined
  }
  // {{last_visit_month}}, {{time_since_last_visit}} and {{last_practitioner_name}}:
  // their last completed visit, and who saw them at it.
  let lastVisitAt: string | undefined
  let lastPractitionerName: string | undefined
  if (recipient.kind === 'patient' && (uses('last_visit_month') || uses('time_since_last_visit') || uses('last_practitioner_name'))) {
    const { data: last } = await supabase
      .from('appointments')
      .select('starts_at, practitioner_name, team_members(full_name)')
      .eq('patient_id', recipient.id)
      .eq('status', 'completed')
      .is('deleted_at', null)
      .order('starts_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    lastVisitAt = last?.starts_at ?? undefined
    lastPractitionerName = String((last?.team_members as { full_name?: string } | null)?.full_name ?? last?.practitioner_name ?? '').trim() || undefined
  }

  return {
    ...extraContext,
    nextAppointmentAt,
    googleReviewUrl,
    satisfactionUrl,
    videoCode,
    videoUrl: videoCode ? `${origin}/v/${videoCode}` : undefined,
    practitionerFirstName,
    appointmentPractitionerFirstName,
    lastVisitAt,
    usualPractitionerName,
    lastPractitionerName,
    // The language an email goes out in. A WhatsApp step overrides it with
    // the template language it settles on.
    language: recipient.preferredLanguage ?? 'es',
    clinicName: clinic?.name ?? undefined,
    clinicPhone: clinic?.phone ?? undefined,
    clinicAddress: clinic?.address ?? undefined,
    clinicTimezone: clinic?.timezone ?? undefined,
    // A US clinic's dates and times are written month first, on a 12-hour clock.
    region: accountRegion(account?.region),
    clinicEmail: clinic?.email ?? undefined,
    // For an email step's logo and booking button (automationEmailHtml), and
    // the {{booking_link}} variable.
    clinicLogoUrl: clinic?.logo_storage_path ? supabase.storage.from('clinic-logos').getPublicUrl(clinic.logo_storage_path).data.publicUrl : undefined,
    bookingUrl: account?.slug ? `${origin}/book/${account.slug}` : undefined,
    // The clinic's colours and typeface, for an email built from blocks.
    emailBranding: (account?.email_branding as EmailBranding | null) ?? undefined,
  }
}

async function runForRecipient(
  supabase: any,
  accountId: string,
  actions: ActionRow[],
  recipient: Recipient,
  origin: string,
  isMarketing = false,
  appointmentId?: string,
  triggerBody?: TriggerBody,
  whatsappOverrideNumber?: string,
  extraContext?: Partial<MergeContext>,
  dryRun = false,
  // Which campaign this firing belongs to, so a sent email can be counted
  // against it later. Undefined for a test send and for the one-off sends that
  // are not a campaign.
  ruleId?: string,
) {
  const canContact = recipient.canContact
  // Marketing rules (birthday campaigns, a lead welcome drip, or any rule
  // staff flagged as promotional rather than transactional) only reach a
  // recipient who opted that channel in -- LSSI-CE and GDPR require real
  // opt-in for unsolicited commercial communications, distinct from
  // transactional ones like an appointment confirmation.
  const channelAllowed = (channel: string) => !isMarketing || recipient.marketingChannels.includes(channel)

  const context = await buildMergeContext(supabase, accountId, recipient, {
    origin,
    appointmentId,
    extraContext,
    ruleId,
    // A test send and a dry run reach nobody, so they mint no review or
    // satisfaction link that Reputation would count as sent.
    rehearsal: dryRun || Boolean(whatsappOverrideNumber),
    uses: (source) =>
      actionsUse(actions, source) ||
      // An email signed by the patient's practitioner needs their name.
      (source === 'usual_practitioner_name' && actions.some((a) => emailConfigsOf(a).some((c) => emailFromOf(c).kind === 'practitioner'))),
  })

  // Why an action did nothing, in the sender's words. Actions stay
  // best-effort -- one failure must not stop the rest of a rule -- but the
  // reason is no longer thrown away. "Send test to me" shows this list; a
  // real automated send logs it and carries on.
  const problems: string[] = []
  // The same information, per action and machine-readable, for the sequence
  // runner: it has to tell "not delivered on purpose" (carry on) from "tried
  // and failed" (retry, then stop and say so) -- which a list of sentences
  // cannot.
  const outcomes: ActionOutcome[] = []
  const skipped = (channel: string) =>
    !canContact
      ? `${channel}: this recipient is marked do-not-contact, or is a minor with no tutor who can be contacted.`
      : `${channel}: this is a marketing rule and the recipient has not opted in to ${channel}.`

  // One email, whether it is an email step or the email a WhatsApp step sends
  // instead (`config` is then its fallback_email). actionId attributes the
  // row to the step either way, so a WhatsApp step's journey shows the email
  // it sent.
  const sendEmail = async (config: Record<string, any>, actionId: string) => {
    // Recorded with the service role, whoever fired the rule. The row is
    // what the campaign's email metrics count, and email_messages has no
    // staff insert policy -- so a rule fired from the app (fire.post.ts,
    // send-now, with the caller's own client) used to send the email
    // and silently lose the row, while the same rule run by a cron
    // recorded it. A test send (no ruleId) records nothing, as before.
    if (!extraContext?.samples) await skipIfFormDone(supabase, accountId, recipient, config, [config.doc_template_id])
    const record = ruleId ? { supabase: serviceSupabase() ?? supabase, accountId, ruleId, actionId } : undefined
    // A marketing email carries a way out: the footer link and the
    // List-Unsubscribe headers, signed for this one recipient. A service
    // notice carries one only when its design asks for it.
    const unsubscribe = (isMarketing || config.design?.unsubscribe === true) && ruleId ? unsubscribeLinks(origin, recipient.kind, recipient.id) : null
    // {{form_link}}: this step's own form, so resolved per step rather
    // than once per firing like the links above -- and by the email
    // itself, once it knows it can go out (see emailFormLink).
    const formLink = emailStepSendsForm(config)
      ? () => emailFormLink(supabase, accountId, recipient, config, origin, { rehearsal: dryRun || Boolean(extraContext?.samples) })
      : undefined
    return runEmailAction(recipient, config, context, record, dryRun, unsubscribe, formLink)
  }

  for (const action of actions) {
    const outcome = (status: ActionOutcome['status'], detail: string | null, retryAt?: Date) =>
      outcomes.push({ actionId: action.id, actionType: action.action_type, status, detail, ...(retryAt ? { retryAt: retryAt.toISOString() } : {}) })
    try {
      if (action.action_type === 'whatsapp_template') {
        // Why WhatsApp did not go out, when it did not.
        let miss: WhatsAppMiss
        let missMessage: string
        if (!canContact) {
          miss = 'do_not_contact'
          missMessage = skipped('WhatsApp')
        } else if (!channelAllowed('whatsapp')) {
          miss = 'no_consent'
          missMessage = skipped('WhatsApp')
        } else {
          try {
            const result = await runWhatsAppAction(supabase, accountId, recipient, action.config, origin, appointmentId, whatsappOverrideNumber, context, dryRun, { ruleId, actionId: action.id })
            outcome(result, null)
            continue
          } catch (e: any) {
            const m = whatsAppMissOf(e)
            // Anything else -- a step set up wrong, a form that could not be
            // made -- is the step's own failure, and an email would only hide it.
            if (!m || !whatsAppFallbackApplies(action.config, m)) throw e
            miss = m
            missMessage = e.message
          }
        }
        if (!whatsAppFallbackApplies(action.config, miss)) {
          problems.push(missMessage)
          outcome('skipped', missMessage)
          continue
        }
        // "Si no se puede por WhatsApp: enviarlo por email", through every
        // gate an email step has: consent for marketing email, the minor's
        // tutor (the recipient already is them), the unsubscribe link, test mode.
        if (!channelAllowed('email')) {
          const message = `${missMessage} Nor by email instead: ${skipped('email')}`
          problems.push(message)
          outcome('skipped', message)
          continue
        }
        try {
          const result = await sendEmail(fallbackEmailConfig(action.config), action.id)
          outcome(result, sentByEmailDetail(miss, result === 'dry_run'))
        } catch (e: any) {
          if (e instanceof EmailDeferred) throw e
          const message = `${missMessage} By email instead: ${e?.message ?? String(e)}`
          throw e instanceof ActionSkipped ? new ActionSkipped(message) : new Error(message, { cause: e })
        }
      } else if (action.action_type === 'email') {
        if (canContact && channelAllowed('email')) {
          const result = await sendEmail(action.config, action.id)
          outcome(result, null)
        } else {
          problems.push(skipped('Email'))
          outcome('skipped', skipped('Email'))
        }
    } else if (action.action_type === 'webhook') {
        const result = await runWebhookAction(action.config, triggerBody ?? { triggerEvent: 'manual', patientId: recipient.id, appointmentId }, dryRun)
        outcome(result, result === 'dry_run' ? 'Test mode: the webhook was not called.' : null)
      }
    } catch (e: any) {
      // Best-effort: one failed action shouldn't stop the rest of the rule.
      const message = e?.message ?? String(e)
      problems.push(`${action.action_type}: ${message}`)
      if (e instanceof ActionSkipped) {
        outcome('skipped', message)
      } else if (e instanceof EmailDeferred) {
        outcome('deferred', message, e.retryAt)
      } else {
        outcome('failed', message)
        console.error(`[automations] ${action.action_type} action failed for ${recipient.kind} ${recipient.id}: ${message}`)
      }
    }
  }

  return { problems, outcomes }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The automation and step a message row belongs to -- the only thing that
 * lets the Automations screen count a rule's sends per rule rather than by
 * template name. Only real ids: "Send test to me" passes made-up step ids
 * ("test-0") and no rule, and a non-uuid in a uuid column would fail the
 * whole insert and lose the message row with it.
 */
function attributionColumns(a?: { ruleId?: string; actionId?: string }) {
  return {
    rule_id: a?.ruleId && UUID.test(a.ruleId) ? a.ruleId : null,
    automation_action_id: a?.actionId && UUID.test(a.actionId) ? a.actionId : null,
  }
}

/**
 * One dynamic URL button's value, for a template that configures them.
 *
 * `phone` is digits only. Meta appends this to the stored URL verbatim, so a
 * `+34...` arrives as `?phone=+34...`, and a `+` in a query string decodes to
 * a space -- the page then reads a number starting with a space and matches
 * nobody. The n8n flow this mirrors strips it for the same reason. Leads
 * carry a number normalised at ingest; a patient's comes back from toE164
 * with the plus, so both are stripped here rather than trusting either.
 *
 * `text` is passed through untouched, so a fixed suffix can carry its own
 * `&`-separated pairs. Anything else is URL-encoded, since a name with a
 * space or an accent would otherwise end the value early.
 */
function buttonParamValue(
  param: { source: string; text?: string },
  to: string,
  recipient: Recipient,
  context?: MergeContext,
  /** The template's button, whose example says what surrounds the phone (phoneForUrlButton). */
  button?: { url?: string; example?: string[] },
): string {
  if (param.source === 'text') return param.text ?? ''
  if (param.source === 'phone') return phoneForUrlButton(to.replace(/\D/g, ''), button?.url, button?.example?.[0])
  return encodeURIComponent(recipientFieldValue(recipient, param.source, context))
}

/**
 * The header of a template, when it has one that needs filling.
 *
 * Two kinds, because the welcome drip this was written for uses both: a video
 * on the first message and the clinic's location on the third. A template
 * whose header is plain text or fixed needs nothing here and gets an empty
 * list.
 *
 * Media is sent as a `link` rather than an uploaded media id, deliberately.
 * Meta's /media ids expire after about 30 days, so the id route means either
 * re-uploading the same video per send or keeping a cache with its own
 * expiry bookkeeping. A link is fetched by Meta at send time and the problem
 * disappears -- and a signed URL means the file can stay in the private
 * whatsapp-media bucket instead of a public one, which is the right default
 * for anything we send to patients.
 *
 * config.header:
 *   { type: 'video' | 'image' | 'document', storage_path: 'welcome/saludo.mp4' }
 *   { type: 'location', latitude, longitude, name, address }
 */
const SIGNED_URL_SECONDS = 60 * 60

async function buildHeaderComponent(supabase: any, header: Record<string, any> | undefined): Promise<Record<string, any>[]> {
  if (!header || typeof header !== 'object') return []
  const type = String(header.type ?? '')

  if (type === 'location') {
    const latitude = Number(header.latitude)
    const longitude = Number(header.longitude)
    // No graceful degradation is available here, and pretending otherwise
    // would be worse than the truth: a template whose header is required is
    // rejected by Meta with 132000 whether the header is malformed or
    // missing. So an unbuildable header means the send fails -- what this
    // returns decides only which error lands in
    // whatsapp_messages.error_message, and "parameters do not match" is a
    // better trail than a rejected location object.
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return []
    return [{
      type: 'header',
      parameters: [{
        type: 'location',
        location: {
          latitude: String(latitude),
          longitude: String(longitude),
          name: header.name ?? '',
          address: header.address ?? '',
        },
      }],
    }]
  }

  if (type !== 'video' && type !== 'image' && type !== 'document') return []

  const storagePath: string | undefined = header.storage_path
  if (!storagePath) return []

  const { data, error } = await supabase.storage.from('whatsapp-media').createSignedUrl(storagePath, SIGNED_URL_SECONDS)
  if (error || !data?.signedUrl) return []

  const media: Record<string, any> = { link: data.signedUrl }
  if (type === 'document' && header.filename) media.filename = header.filename

  return [{ type: 'header', parameters: [{ type, [type]: media }] }]
}

/**
 * The email configs an action can send: an email step's own, and the email a
 * WhatsApp step sends instead when it falls back.
 */
function emailConfigsOf(action: ActionRow): Record<string, any>[] {
  const config = action.config ?? {}
  if (action.action_type === 'email') return [config]
  if (action.action_type === 'whatsapp_template' && config.fallback === 'email') return [fallbackEmailConfig(config)]
  return []
}

/** Whether any action sends this variable: in a WhatsApp template, or an email's subject, body or blocks. */
function actionsUse(actions: ActionRow[], source: string) {
  const token = `{{${source}}}`
  return actions.some((action) => {
    const config = action.config ?? {}
    if (Array.isArray(config.variables) && config.variables.some((v: { source?: string }) => v?.source === source)) return true
    if (Array.isArray(config.button_params) && config.button_params.some((v: { source?: string }) => v?.source === source)) return true
    return emailConfigsOf(action).some((email) => {
      if (typeof email.subject === 'string' && email.subject.includes(token)) return true
      if (typeof email.body === 'string' && email.body.includes(token)) return true
      const design = asEmailDesign(email.design)
      return !!design && emailDesignTokens(design).has(source)
    })
  })
}

/**
 * The visit's satisfaction page: one survey per appointment, so a second
 * firing for the same visit sends the same link rather than a second
 * question. Undefined when it cannot be stored -- the step then sends an
 * empty variable rather than a link that leads nowhere.
 */
async function satisfactionLink(supabase: any, accountId: string, appointmentId: string, origin: string, ruleId?: string): Promise<string | undefined> {
  const { data: existing } = await supabase.from('satisfaction_surveys').select('token').eq('appointment_id', appointmentId).maybeSingle()
  if (existing?.token) return `${origin}/valorar/${existing.token}`
  const token = randomUUID().replace(/-/g, '')
  const { error } = await supabase.from('satisfaction_surveys').insert({ account_id: accountId, appointment_id: appointmentId, rule_id: ruleId ?? null, token })
  if (error) {
    // Two firings racing for the same visit: the other one's row stands.
    const { data: again } = await supabase.from('satisfaction_surveys').select('token').eq('appointment_id', appointmentId).maybeSingle()
    return again?.token ? `${origin}/valorar/${again.token}` : undefined
  }
  return `${origin}/valorar/${token}`
}

/**
 * The review link a patient is actually sent.
 *
 * {{google_review_link}} used to resolve straight to the clinic's Google
 * page, which works -- the patient lands where they should -- but means
 * nothing observes that it happened. review_requests was only ever read, by
 * the redirect; nothing wrote to it, so the Reputation funnel reported
 * 0 sent and 0 opened however many review requests went out. Two of its three
 * steps were permanently blank for a feature that was already running.
 *
 * Routing through /api/r/<token> fixes that without changing what the patient
 * experiences: they still arrive at the same Google page, and we learn the
 * request was sent and whether the link was opened. The third step -- whether
 * they then wrote a review -- still belongs to Google, and the screen still
 * says so.
 *
 * Falls back to the raw URL if a token cannot be stored. A patient who cannot
 * be counted should still be able to leave a review.
 */
async function trackedReviewLink(
  supabase: any,
  accountId: string,
  recipient: Recipient,
  origin: string,
  googleReviewUrl: string | null,
  opts: { appointmentId?: string; record: boolean },
): Promise<string | undefined> {
  if (!googleReviewUrl) return undefined
  if (!opts.record || recipient.kind !== 'patient') return googleReviewUrl

  const token = randomUUID().replace(/-/g, '')
  const { error } = await supabase.from('review_requests').insert({
    account_id: accountId,
    patient_id: recipient.id,
    appointment_id: opts.appointmentId ?? null,
    token,
    // Which channel carries it is not knowable here -- the link is resolved
    // once for the rule, before any individual action runs, and a rule can
    // have both a WhatsApp and an email action. Left at the column default;
    // nothing reads it yet, and a guess would be worse than a default.
  })
  if (error) return googleReviewUrl

  return `${origin}/api/r/${token}`
}

// Creates the patient's copy of a doc template (health history, consent,
// etc.) and returns its public_token, or null if the template is gone.
// Returns just the token, not the full URL, since callers need it in two
// shapes: appended as `${origin}/doc/${token}` in a message body, or as the
// bare token substituted into a WhatsApp URL button's {{n}} placeholder
// (Meta stores the rest of the URL, e.g. ".../doc/{{1}}", on the button itself).
/**
 * A form as it goes to a patient in `language`: its own translation into it
 * (doc_templates.translations), else -- for a form translated the old way,
 * as a template of its own pointing at it -- that template, else the form.
 */
async function docTemplateForLanguage(
  supabase: any,
  docTemplateId: string,
  language: string | null | undefined,
): Promise<{ templateId: string; title: string; fields: unknown; language: string | null; updatedAt: string | null } | null> {
  const { data: template } = await supabase.from('doc_templates').select('title, fields, translations, updated_at').eq('id', docTemplateId).maybeSingle()
  if (!template) return null
  if (language && !docTranslationsOf(template.translations)[language]) {
    // Superseded by translations (20261116144215), whose migration folded
    // every one there was; kept for one made by a release that predates it.
    const { data: legacy } = await supabase
      .from('doc_templates')
      .select('title, fields')
      .eq('translation_of', docTemplateId)
      .eq('language', language)
      .limit(1)
      .maybeSingle()
    if (legacy) return { templateId: docTemplateId, title: legacy.title, fields: legacy.fields, language, updatedAt: null }
  }
  const sent = docInLanguage(template, language)
  return { templateId: docTemplateId, ...sent, updatedAt: template.updated_at ?? null }
}

export async function generateDocLink(supabase: any, accountId: string, patient: PatientForAction | undefined, docTemplateId: string): Promise<string | null> {
  return (await patientFormCopy(supabase, accountId, patient, docTemplateId))?.token ?? null
}

/**
 * The patient's open copy of a form: the one they already have (see
 * utils/formCopy.ts), or a new one. `created` tells a caller that gives up on
 * the send whether the copy is its own to delete -- one that was already
 * there may hold the patient's answers.
 */
export async function patientFormCopy(
  supabase: any,
  accountId: string,
  patient: PatientForAction | undefined,
  docTemplateId: string,
): Promise<{ token: string; created: boolean } | null> {
  // Patient-only by construction. A doc is the patient's own copy of a health
  // history or consent form and hangs off patient_id, so a lead has nothing
  // to attach one to -- the button falls back to Meta's example suffix
  // rather than the send being rejected.
  if (!patient) return null
  // In the patient's own language, when the form has a translation into it.
  // The copy names the form itself, so a wait or a branch on it sees it.
  const template = await docTemplateForLanguage(supabase, docTemplateId, patient.preferred_language)
  if (!template) return null
  const { data: open } = await supabase
    .from('patient_docs')
    .select('public_token, created_at, updated_at, language')
    .eq('account_id', accountId)
    .eq('patient_id', patient.id)
    .eq('template_id', docTemplateId)
    .is('completed_at', null)
    .is('cancelled_at', null)
    .order('updated_at', { ascending: false })
    .limit(20)
  const reuse = openCopyToReuse((open ?? []) as (OpenFormCopy & { public_token: string })[], template)
  if (reuse) return { token: reuse.public_token, created: false }
  const { data: custom } = await supabase.from('patient_attribute_values').select('value, patient_attributes(key, kind)').eq('patient_id', patient.id)
  const rendered = renderTemplateFields(template.fields, {
    ...patientAttributeMergeVars(custom ?? []),
    first_name: patient.first_name ?? '',
    last_name: patient.last_name ?? '',
    email: patient.email ?? '',
    date_of_birth: patient.date_of_birth ?? '',
    address: patient.address ?? '',
    city: patient.city ?? '',
    postal_code: patient.postal_code ?? '',
    country: patient.country ?? '',
    national_id: patient.national_id ?? '',
    occupation: patient.occupation ?? '',
    gender: patient.gender ?? '',
    emergency_contact: patient.emergency_contact ?? '',
  }, patientAttributeLinkValues(custom ?? []))
  const { data: doc } = await supabase
    .from('patient_docs')
    .insert({ account_id: accountId, patient_id: patient.id, title: template.title, fields: rendered, template_id: template.templateId, language: template.language })
    .select('public_token')
    .single()
  return doc?.public_token ? { token: doc.public_token, created: true } : null
}

/**
 * "Do not send it if the form is already filled in" (config.skip_if_form_done,
 * the box under the step's form). Off unless ticked: a form sent every few
 * weeks, a re-examination or a pain score, is meant to be asked again.
 *
 * Any copy counts, whichever message or person sent it, while the form's
 * validity lasts. Asked before anything is prepared, and never of a test send.
 */
async function skipIfFormDone(supabase: any, accountId: string, recipient: Recipient, config: Record<string, any>, formIds: (string | null | undefined)[]) {
  const ids = [...new Set(formIds.filter(Boolean))] as string[]
  if (config.skip_if_form_done !== true || !ids.length || !recipient.patient) return
  // The service role: whoever fired the rule may not see every form of the patient's.
  const service = serviceSupabase() ?? supabase
  const [{ data: forms }, { data: done }] = await Promise.all([
    service.from('doc_templates').select('id, translation_of, valid_months').eq('account_id', accountId).or(`id.in.(${ids.join(',')}),translation_of.in.(${ids.join(',')})`),
    service.from('patient_docs').select('template_id, completed_at').eq('account_id', accountId).eq('patient_id', recipient.patient.id).not('completed_at', 'is', null),
  ])
  const all = (forms ?? []) as { id: string; translation_of: string | null; valid_months: number | null }[]
  const filledIn = (id: string) => {
    const versions = all.filter((f) => f.id === id || f.translation_of === id).map((f) => f.id)
    const validMonths = all.find((f) => f.id === id)?.valid_months
    return ((done ?? []) as { template_id: string | null; completed_at: string }[]).some((d) => d.template_id && versions.includes(d.template_id) && formStillValid(d.completed_at, validMonths))
  }
  if (ids.every(filledIn)) throw new ActionSkipped('The patient has already filled in this form, so it was not asked for again.')
}

/**
 * The link an email step's form goes out as: the patient's own copy of the
 * form the step chose (config.doc_template_id), at /doc/<token>.
 *
 * Throws rather than send an email whose whole point is a form with a dead
 * button in it: a step with no form chosen fails (fixable, and the builder
 * says so too), and a lead is skipped -- a form hangs off a patient record
 * and a lead has none (generateDocLink), and no retry will give them one.
 *
 * Minted only for a real send. A dry run reaches nobody, and "Send test to
 * me" runs against the staff member, who is not a patient -- a copy made for
 * either would sit on nobody's record or on the wrong one. Both still run the
 * checks above, and a test send shows the example link (MergeContext.samples).
 *
 * An unfilled copy the patient already has is sent again rather than a second
 * one made (patientFormCopy): a confirmation and its reminders carry one form
 * to fill.
 */
async function emailFormLink(
  supabase: any,
  accountId: string,
  recipient: Recipient,
  config: Record<string, any>,
  origin: string,
  opts: { rehearsal: boolean },
): Promise<string | undefined> {
  const docTemplateId: string | undefined = config.doc_template_id || undefined
  if (!docTemplateId) throw new Error('This email links to a form, but no form is chosen for the step, so it was not sent.')
  if (recipient.kind !== 'patient' || !recipient.patient) {
    throw new ActionSkipped('This email carries a form, and a lead has no patient record to attach one to, so it was not sent.')
  }
  if (opts.rehearsal) return undefined
  const token = await generateDocLink(supabase, accountId, recipient.patient, docTemplateId)
  if (!token) throw new Error('The form chosen for this email could not be prepared for this patient (it may have been deleted), so the email was not sent.')
  return `${origin}/doc/${token}`
}

// The token of the example form link a test send carries (mergeFieldSamples' form_link).
const SAMPLE_DOC_TOKEN = 'ejemplo'

async function runWhatsAppAction(
  supabase: any,
  accountId: string,
  recipient: Recipient,
  config: Record<string, any>,
  origin: string,
  appointmentId?: string,
  toOverride?: string,
  context?: MergeContext,
  dryRun = false,
  // Which automation and step sent it, recorded on the row so the Automations
  // screen can count sends per rule and per step (see attributionColumns).
  attribution?: { ruleId?: string; actionId?: string },
): Promise<'sent' | 'dry_run'> {
  const templateName: string | undefined = config.template_name
  let templateLanguage: string = config.template_language || 'es'
  if (!templateName) throw new Error('No WhatsApp template is chosen for this step.')
  if (!toOverride && !context?.samples) await skipIfFormDone(supabase, accountId, recipient, config, Array.isArray(config.doc_template_ids) ? config.doc_template_ids : [])

  const { data: account } = await supabase
    .from('accounts')
    .select(
      'whatsapp_phone_number_id, whatsapp_access_token, whatsapp_business_account_id, whatsapp_confirmation_template_name, whatsapp_reminder_template_name, whatsapp_recall_template_name',
    )
    .eq('id', accountId)
    .maybeSingle()
  await withMessagingTokens(accountId, account)
  // A dry run is allowed to proceed without WhatsApp credentials: rehearsing
  // the rule before the channel is connected is a legitimate thing to want,
  // and is the order a clinic actually does things in. It does prove less --
  // the live template lookup below needs those credentials, so an
  // unconnected account cannot catch a wrong variable count. Worth having
  // anyway, and worth not pretending otherwise.
  if (!dryRun && (!account?.whatsapp_phone_number_id || !account?.whatsapp_access_token)) {
    throw new ActionSkipped('WhatsApp is not connected for this clinic.', 'not_connected')
  }

  let to = toOverride
  // A lead carries its own number, already normalised at ingest. Only a
  // patient has contact-number rows to look through.
  if (!to) to = recipient.phone
  // A patient's own numbers -- or, for a minor, their tutor's.
  if (!to && recipient.contactPatientId) {
    const { data: numbers } = await supabase
      .from('patient_contact_numbers')
      .select('number, country_code, is_whatsapp')
      .eq('patient_id', recipient.contactPatientId)
    const target = numbers?.find((n: any) => n.is_whatsapp) ?? numbers?.[0]
    if (!target) throw new ActionSkipped('No phone number to send WhatsApp to.', 'no_phone')
    to = toE164(target.number, target.country_code) ?? undefined
  }
  if (!to) throw new ActionSkipped('No phone number to send WhatsApp to.', 'no_phone')

  // Already talking to the clinic: inside WhatsApp's 24-hour window the step
  // may send its free text or voice note instead of the template -- what an
  // agency flow does ("if they answered, the audio; if not, the template").
  // Never for a test send (the staff member's own window says nothing about
  // the patient's) or a recall (whose hold rules are about the template).
  // Refused by Meta, it falls through to the template below.
  // Nor a confirmation or reminder template: its Confirmar/Cambiar/Cancelar
  // buttons, and the appointment marked pending below, are the point of it.
  const asksToConfirm = templateName === account?.whatsapp_confirmation_template_name || templateName === account?.whatsapp_reminder_template_name
  const session = sessionMessageOf(config, accountId)
  if (session && !toOverride && config.purpose !== 'recall' && !asksToConfirm && (await lastInboundWithinWindow(supabase, recipient))) {
    const outcome = await sendSessionMessage(supabase, accountId, account, recipient, to, session, appointmentId, context, dryRun, attribution)
    if (outcome) return outcome
  }

  // Each configured variable slot maps to a patient field (first_name,
  // last_name, email) or fixed text -- lets a template with more than one
  // {{n}} placeholder be filled correctly, matching however many variables
  // that specific template actually needs (Meta doesn't expose this to us
  // to validate against, so the config is where staff match it themselves).
  const configuredVariables: { source: string; text?: string; fallback?: string }[] = Array.isArray(config.variables) && config.variables.length > 0
    ? config.variables
    : [{ source: 'first_name' }]
  // Resolved against the language the template goes out in -- which the live
  // lookup below may change to the patient's own -- so {{last_visit_month}}
  // says "June" in the English variant and "junio" in the Spanish one.
  const variablesFor = (language: string): string[] =>
    configuredVariables.map((v) =>
      v.source === 'text' ? (v.text ?? '') : withAnswerFallback(v.source, recipientFieldValue(recipient, v.source, { ...context, language }), v.fallback),
    )
  let variables = variablesFor(templateLanguage)

  // One doc-template slot per configured link. A template with URL buttons
  // that carry a {{n}} placeholder maps each slot to a button by position
  // (new_patient_arrived_tasks has two separate "fill this form" buttons);
  // a template with no such buttons instead treats slot 0 (if set) as one
  // more body variable, appended last -- the original single-link design.
  const docTemplateIds: (string | null)[] = Array.isArray(config.doc_template_ids) ? config.doc_template_ids : []
  // A form's copy for this recipient, as the token its /doc/ link carries.
  // "Send test to me" runs against the staff member, who is not a patient:
  // a copy made for them fails patient_docs' foreign key, so every test of a
  // template with a form button failed with "could not be prepared for this
  // patient" (Sentry JAVASCRIPT-NUXT-2P/2Q/2V), and one that went in would
  // sit on the wrong record. A test checks the form still exists and sends
  // the example link instead, as an email step's test does (emailFormLink).
  const formTokens: string[] = []
  const docLink = async (docTemplateId: string): Promise<string | null> => {
    if (!context?.samples) {
      const token = await generateDocLink(supabase, accountId, recipient.patient, docTemplateId)
      if (token) formTokens.push(token)
      return token
    }
    return (await docTemplateForLanguage(supabase, docTemplateId, recipient.preferredLanguage)) ? SAMPLE_DOC_TOKEN : null
  }

  // What goes in a dynamic URL button's {{n}} blank, one entry per button.
  //
  // Meta stores the fixed half of the link and appends whatever we send, so
  // the right value depends entirely on the template: quiroads_welcome_message_3
  // ends in `/` and wants `?phone=<number>` in the blank (phoneForUrlButton reads
  // that from its example), which the booking page reads back to prefill the
  // field, while new_patient_arrived_tasks ends in `/doc/` and wants a
  // document token. Nothing in the API says which, and Meta validates only
  // that a parameter is present -- never that it suits the URL. So a wrong
  // value here sends cleanly and arrives as a link that quietly does nothing,
  // which is why this is configured rather than guessed.
  //
  // Unset keeps the older behaviour every rule written before this relies on:
  // the doc-template token when the slot has one, and otherwise Meta's own
  // example suffix for these buttons.
  const buttonParams: { source: string; text?: string }[] = Array.isArray(config.button_params) ? config.button_params : []

  // Fetch the live approved template so the send always matches what Meta
  // actually expects, rather than trusting the staff-entered config alone:
  // (a) a template can carry URL buttons whose link needs a per-recipient
  // suffix -- Meta requires a "button" component for every URL button that
  // has a {{n}} placeholder, or the whole send is rejected with error
  // 131008 "Required parameter is missing" (found via new_patient_arrived_tasks's
  // onboarding-form links, built this way); a button with no doc template
  // configured for its slot falls back to Meta's own example suffix for
  // these buttons, a `?name=<name>&id=<id>` query string. (b) the body's own
  // placeholder count can differ from what staff configured (e.g.
  // new_patient_arrived_tasks_2 has no {{n}} at all but was configured with
  // a first_name slot anyway), which Meta rejects with error 132000 "Number
  // of parameters does not match" -- so the configured variables are
  // trimmed/padded to match.
  const bodyComponents: Record<string, any>[] = []
  const buttonComponents: Record<string, any>[] = []
  // The message as the person reads it, variables filled in -- kept on the
  // row so the Inbox and an automation's journey show what went out, not
  // only which template. Null when the template could not be read from Meta.
  let sentBody: string | null = null
  const headerComponents = await buildHeaderComponent(supabase, config.header)
  // The variant being sent, as Meta lists it: what fillTemplateComponents
  // reads to fill whatever the step itself does not (a heading, a place, a
  // code to copy, a link the step has no setting for).
  let liveTemplate: { name: string; language: string; components: any[] } | null = null
  if (account?.whatsapp_business_account_id) {
    const templates = await $fetch<{ data: { name: string; language: string; components: any[] }[] }>(
      `${useRuntimeConfig().metaGraphBaseUrl}/${account.whatsapp_business_account_id}/message_templates`,
      { params: { name: templateName, fields: 'name,language,components,status' }, headers: { Authorization: `Bearer ${account.whatsapp_access_token}` } },
    ).catch(() => null)
    // Meta's `name` query param is a fuzzy/substring match, not an exact
    // filter -- e.g. querying "new_patient_arrived_tasks" also returns
    // "new_patient_arrived_tasks_2" -- so the exact name has to be checked
    // again client-side or the wrong template's body/buttons get used.
    const candidates = (templates?.data ?? []).filter((t: { name: string }) => t.name === templateName)
    // Meta approves a template one language at a time under the same name.
    // A step that sends in the patient's language picks theirs when it is
    // approved -- exact, then by base language ('en' for 'en_US') -- and
    // otherwise the language the step was set to, exactly as before.
    const own = templateVariantForLanguage(candidates, config.match_patient_language ? recipient.preferredLanguage : null)
    if (own && own !== templateLanguage) {
      templateLanguage = own
      variables = variablesFor(templateLanguage)
    }
    // 'es' on the step, 'es_ES' at Meta: send the code Meta holds.
    const sendAs = templateLanguageToSend(candidates, templateLanguage)
    if (sendAs !== templateLanguage) {
      templateLanguage = sendAs
      variables = variablesFor(templateLanguage)
    }
    const match = candidates.find((t: { language: string }) => t.language === templateLanguage) ?? candidates[0]
    liveTemplate = match ?? null

    const buttons = match?.components?.find((c: any) => c.type === 'BUTTONS')?.buttons ?? []
    const dynamicUrlButtonIndexes = buttons
      .map((b: any, index: number) => ({ b, index }))
      .filter(({ b }: any) => b.type === 'URL' && /\{\{\d+\}\}/.test(b.url ?? ''))
      .map(({ index }: any) => index)

    // No dynamic URL button to attach a doc link to -- fall back to the
    // older behaviour of tacking it onto the message body instead.
    // Only when the body has a blank left for it: a text that says "look in
    // your email" has none, the link was trimmed off below, and the form made
    // for it sat on the patient's record as pending with nobody holding it.
    const bodyText: string = match?.components?.find((c: any) => c.type === 'BODY')?.text ?? ''
    const bodySlots = new Set<string>()
    for (const m of bodyText.matchAll(/\{\{(\d+)\}\}/g)) bodySlots.add(m[1])
    if (dynamicUrlButtonIndexes.length === 0 && docTemplateIds[0] && bodySlots.size > variables.length) {
      const token = await docLink(docTemplateIds[0])
      if (token) variables.push(`${origin}/doc/${token}`)
    }

    if (bodySlots.size > 0) {
      // A step's list follows the template it was written on. One that lists
      // the message's own blanks instead (the deposit notices) is put in the
      // order of those the clinic left in.
      const order = config.variables_by_slot
        ? slotOrder(bodySlots.size, (await templateSendValues(supabase, accountId, templateName, match?.language ?? templateLanguage).catch(() => null))?.slots)
        : slotOrder(bodySlots.size, null)
      const trimmed = order.map((n) => variables[n - 1] ?? recipient.firstName ?? '')
      bodyComponents.push({ type: 'body', parameters: trimmed.map((v) => ({ type: 'text', text: v })) })
      sentBody = bodyText.replace(/\{\{(\d+)\}\}/g, (m, n) => trimmed[Number(n) - 1] ?? m)
    } else if (bodyText) {
      sentBody = bodyText
    }

    // A form button made in QuiroFlow's template creator knows its own form
    // (whatsapp_template_forms): a step that chose nothing else for it sends
    // that one, rather than Meta's example suffix and a link to no form.
    const ownForm = buttons.some((b: any) => isFormButton(b)) ? await templateForm(supabase, accountId, templateName, templateLanguage) : null
    // A link made in the creator says what ends it (the phone, the name, a
    // fixed text); fillTemplateComponents sends that for a step that set
    // nothing of its own, instead of the older `name=&id=` guess below.
    const keptValues = dynamicUrlButtonIndexes.length ? await templateSendValues(supabase, accountId, templateName, templateLanguage).catch(() => null) : null

    for (let i = 0; i < dynamicUrlButtonIndexes.length; i++) {
      const button = buttons[dynamicUrlButtonIndexes[i]]
      const docTemplateId = docTemplateIds[i] ?? (!buttonParams[i] && ownForm && isFormButton(button) ? ownForm : null)
      const token = docTemplateId ? await docLink(docTemplateId) : null
      const configured = buttonParams[i]
      if (!token && !configured && keptValues?.buttons?.[dynamicUrlButtonIndexes[i]]?.suffix) continue
      // A form button (`<app>/doc/{{1}}`) opens nothing but a document token:
      // the `name=&id=` guess below lands on /doc/name=…&id=…, which is never
      // a form. One patient opened such a link eight times in three days
      // (Sentry JAVASCRIPT-NUXT-1E). For a patient a form could have been
      // made, so the step is misconfigured (no form chosen for the button, or
      // the chosen one is gone): fail it where the journey shows it, rather
      // than send a link that quietly does nothing. A lead has no patient to
      // hang a form on and keeps the older fallback (see generateDocLink).
      if (!token && !configured && recipient.patient && isFormButton(button)) {
        throw new Error(
          docTemplateId
            ? `The form for the "${templateName}" button could not be prepared for this patient, so the message was not sent.`
            : `The "${templateName}" template has a form button, but no form is chosen for it in this step, so the message was not sent.`,
        )
      }
      const paramText = token
        ? token
        : configured
          ? buttonParamValue(configured, to, recipient, context, buttons[dynamicUrlButtonIndexes[i]])
          : `name=${encodeURIComponent(recipient.firstName ?? '')}&id=${recipient.id}`
      buttonComponents.push({ type: 'button', sub_type: 'url', index: String(dynamicUrlButtonIndexes[i]), parameters: [{ type: 'text', text: paramText }] })
    }
  } else {
    // No business-account id on file to look the template up against --
    // fall back to sending exactly what was configured, same as before.
    if (docTemplateIds[0]) {
      const token = await docLink(docTemplateIds[0])
      if (token) variables.push(`${origin}/doc/${token}`)
    }
    if (variables.length > 0) bodyComponents.push({ type: 'body', parameters: variables.map((v) => ({ type: 'text', text: v })) })
  }

  // Same template-name -> purpose mapping the manual staff send
  // (api/whatsapp/send.post.ts) uses, instead of flatly recording every
  // automation send as 'other' -- a rule that fires the account's own
  // reminder template is a reminder, and the inbox and reporting reads on
  // this column should be able to say so.
  //
  // A step can say what it is as well: the recall starter flows flag theirs
  // `purpose: 'recall'` (the "Counts as a recall" box in the step's panel),
  // so Reports > Communications groups them with the ones sent by hand and
  // the Recalls page shows the send as the patient's last contact, whichever
  // template the clinic chose for the step.
  const purpose =
    config.purpose === 'recall'
      ? 'recall'
      : templateName === account?.whatsapp_confirmation_template_name
        ? 'confirmation'
        : templateName === account?.whatsapp_reminder_template_name
          ? 'reminder'
          : templateName === account?.whatsapp_recall_template_name
            ? 'recall'
            : 'other'

  // A recall waits when the person has just cancelled, has been handed to a
  // person, or already got it on this phone (recallHoldReason). Not for "Send
  // test to me", which goes to the sender's own number.
  if (purpose === 'recall' && recipient.kind === 'patient' && !toOverride) {
    const hold = recallHoldReason(await recallHoldFacts(supabase, accountId, recipient, templateName, to))
    if (hold) throw new ActionSkipped(hold, 'held')
  }

  // Everything the step did not fill, from what QuiroFlow kept with the
  // template. A template whose parts the step already fills goes out exactly
  // as it did before this existed.
  let components = [...headerComponents, ...bodyComponents, ...buttonComponents]
  if (liveTemplate) {
    components = (await fillTemplateComponents(supabase, accountId, liveTemplate, components, { firstName: recipient.firstName, phone: to })).components
  }

  let wamid: string | null = null
  let errorMessage: string | null = null

  // Everything above still ran: the recipient, the consent gate, the live
  // template lookup, the variable trimming, the header. Only the call to
  // Meta is skipped, so a dry run exercises every part that can be wrong
  // except the one that cannot be taken back.
  if (dryRun) {
    await supabase.from('whatsapp_messages').insert({
      account_id: accountId,
      patient_id: recipient.contactPatientId ?? null,
      lead_id: recipient.kind === 'lead' ? recipient.id : null,
      appointment_id: appointmentId ?? null,
      wamid: null,
      purpose,
      template_name: templateName,
      body_preview: sentBody,
      status: 'would_send',
      phone_number: to,
      ...attributionColumns(attribution),
    })
    return 'dry_run'
  }

  try {
    const response = await $fetch<{ messages?: { id: string }[] }>(
      `${useRuntimeConfig().metaGraphBaseUrl}/${account.whatsapp_phone_number_id}/messages`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${account.whatsapp_access_token}` },
        body: {
          messaging_product: 'whatsapp',
          to,
          type: 'template',
          template: {
            name: templateName,
            language: { code: templateLanguage },
            // Header first: Meta rejects a template whose components are
            // out of order with 132000 rather than reordering them.
            components,
          },
        },
      },
    )
    wamid = response?.messages?.[0]?.id ?? null
  } catch (e: any) {
    errorMessage = metaSendErrorMessage(e)
    await noteRefusedWhatsAppSend(account.whatsapp_phone_number_id, e)
  }


  // Only the confirmation and reminder templates carry the Confirmar/
  // Cambiar/Cancelar reply buttons. Everything else an automation might send
  // (first-visit info, arrival tasks...) happens to be appointment-linked
  // too but asks for nothing, so it must not touch confirmation state.
  const asksForConfirmation = purpose === 'confirmation' || purpose === 'reminder'

  // Logged against whichever it was sent to. lead_id is what puts a drip
  // message into the lead's own Inbox thread rather than nowhere -- the
  // column exists for exactly this, from the merged-inbox work. A minor's goes
  // in their tutor's thread, where the tutor's reply arrives; appointment_id
  // still names the minor's visit, which is what a Confirmar reply resolves.
  await supabase.from('whatsapp_messages').insert({
    account_id: accountId,
    patient_id: recipient.contactPatientId ?? null,
    lead_id: recipient.kind === 'lead' ? recipient.id : null,
    appointment_id: appointmentId ?? null,
    wamid,
    purpose,
    template_name: templateName,
    body_preview: sentBody,
    status: wamid ? 'sent' : 'failed',
    error_message: errorMessage,
    phone_number: to,
    ...attributionColumns(attribution),
  })

  // A recall that went out is outreach, the same as one a person sends from
  // the Recalls page (api/whatsapp/send.post.ts logs those). Without this the
  // page's "Último contacto" said "Aún sin contacto" for a patient an
  // automation had just messaged -- and "Sin contactar" offered them again.
  if (wamid && purpose === 'recall' && recipient.patient?.id) {
    await supabase.from('contact_log').insert({
      account_id: accountId,
      patient_id: recipient.patient.id,
      action: 'sent_whatsapp',
      note: `Automation · template: ${templateName}`,
    })
  }

  // A confirmation/reminder template carries the Confirmar/Cambiar/Cancelar
  // reply buttons, so the appointment has to be marked 'pending' before it
  // goes out -- the webhook resolves "which appointment is this reply about"
  // partly off that flag, and until this was set an automation-sent reminder
  // (e.g. a "3 days before" rule, which fires well before the built-in 24h
  // reminder has set it) left the appointment at NULL, so a genuine
  // "Confirmar" reply silently no-opped. appointmentNotifications.ts already
  // does this for the built-in sends; this is the same guard for the
  // automation-rule path. Skip if the patient already confirmed or
  // asked to change it, so a later message doesn't wipe that answer.
  if (wamid && appointmentId && asksForConfirmation) {
    const { data: current } = await supabase.from('appointments').select('confirmation_status').eq('id', appointmentId).maybeSingle()
    if (!current || !isAnswered(current)) {
      await supabase.from('appointments').update({ confirmation_status: 'pending' }).eq('id', appointmentId)
    }
  }

  // Raised only now, after the failed send is logged against the recipient:
  // the whatsapp_messages row is what the Inbox shows, and it must exist
  // whether or not anyone upstream is listening. Before this, a refusal from
  // Meta ended here as a normal return and a drip counted it as delivered.
  if (!wamid) throw new WhatsAppRefused(`Meta refused the WhatsApp message: ${errorMessage ?? 'no message id returned'}`)
  await recordDocSends(serviceSupabase() ?? supabase, { accountId, tokens: formTokens, channel: 'whatsapp', to, ruleId: attributionColumns(attribution).rule_id })
  return 'sent'
}

/** Whether they wrote to the clinic in the last 24 hours, on the thread this step sends to. */
async function lastInboundWithinWindow(supabase: any, recipient: Recipient): Promise<boolean> {
  const column = recipient.kind === 'lead' ? 'lead_id' : 'patient_id'
  const id = recipient.kind === 'lead' ? recipient.id : (recipient.contactPatientId ?? recipient.id)
  const { data } = await supabase
    .from('whatsapp_messages')
    .select('created_at')
    .eq(column, id)
    .eq('direction', 'inbound')
    // A text message does not open WhatsApp's window.
    .neq('channel', 'sms')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return inServiceWindow(data?.created_at ?? null)
}

/**
 * The step's free text, then its voice note, logged like any message so the
 * Inbox and the journey show them. Null when Meta refused the first part:
 * the caller then sends the template, which needs no open window.
 */
async function sendSessionMessage(
  supabase: any,
  accountId: string,
  account: { whatsapp_phone_number_id: string; whatsapp_access_token: string },
  recipient: Recipient,
  to: string,
  session: SessionMessage,
  appointmentId: string | undefined,
  context: MergeContext | undefined,
  dryRun: boolean,
  attribution?: { ruleId?: string; actionId?: string },
): Promise<'sent' | 'dry_run' | null> {
  const text = session.text ? fillSessionText(session.text, (key) => recipientFieldValue(recipient, key, context)) : ''
  const base = {
    account_id: accountId,
    patient_id: recipient.contactPatientId ?? null,
    lead_id: recipient.kind === 'lead' ? recipient.id : null,
    appointment_id: appointmentId ?? null,
    purpose: 'other',
    template_name: null,
    phone_number: to,
    ...attributionColumns(attribution),
  }
  const audioColumns = session.audio
    ? { media_type: 'audio', media_storage_path: session.audio.storage_path, media_mime_type: session.audio.mime_type ?? null, media_filename: session.audio.filename ?? null }
    : null

  if (dryRun) {
    if (text) await supabase.from('whatsapp_messages').insert({ ...base, wamid: null, body_preview: text, status: 'would_send' })
    if (audioColumns) await supabase.from('whatsapp_messages').insert({ ...base, ...audioColumns, wamid: null, body_preview: null, status: 'would_send' })
    return 'dry_run'
  }

  let sentAny = false
  if (text) {
    let wamid: string | null = null
    let errorMessage: string | null = null
    try {
      wamid = await sendWhatsAppText(account, to, text)
    } catch (e) {
      errorMessage = metaSendErrorMessage(e)
    }
    await supabase.from('whatsapp_messages').insert({ ...base, wamid, body_preview: text, status: wamid ? 'sent' : 'failed', error_message: errorMessage })
    if (!wamid) return null
    sentAny = true
  }
  if (session.audio && audioColumns) {
    let wamid: string | null = null
    let errorMessage: string | null = null
    const { data: signed } = await supabase.storage.from('whatsapp-media').createSignedUrl(session.audio.storage_path, SIGNED_URL_SECONDS)
    if (!signed?.signedUrl) errorMessage = 'The voice note could not be read from storage.'
    else {
      try {
        wamid = await sendWhatsAppMediaLink(account, to, 'audio', signed.signedUrl)
      } catch (e) {
        errorMessage = metaSendErrorMessage(e)
      }
    }
    await supabase.from('whatsapp_messages').insert({ ...base, ...audioColumns, wamid, body_preview: null, status: wamid ? 'sent' : 'failed', error_message: errorMessage })
    sentAny = sentAny || !!wamid
  }
  return sentAny ? 'sent' : null
}

/**
 * What recallHoldReason decides on. Both the patient the recall is about and
 * the one whose phone it goes to (a minor's tutor) count: the tutor is the
 * person who reads it, and the thread it lands in is theirs.
 */
async function recallHoldFacts(supabase: any, accountId: string, recipient: Recipient, templateName: string, to: string) {
  const people = [...new Set([recipient.id, recipient.contactPatientId].filter((id): id is string => Boolean(id)))]
  const since = new Date(Date.now() - RECALL_HOLD_DAYS * 86_400_000).toISOString()
  const [{ count: cancelled }, { count: handovers }, { count: sent }] = await Promise.all([
    supabase.from('appointments').select('id', { count: 'exact', head: true }).in('patient_id', people).eq('status', 'cancelled').is('deleted_at', null).gte('starts_at', since),
    supabase.from('inbox_reply_drafts').select('conversation_key', { count: 'exact', head: true }).in('conversation_key', people).gte('handed_over_at', since),
    supabase
      .from('whatsapp_messages')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('phone_number', to)
      .eq('template_name', templateName)
      // Went out: not a failed send, and not a dry run's would_send.
      .in('status', ['sent', 'delivered', 'read'])
      .gte('created_at', new Date(Date.now() - 86_400_000).toISOString()),
  ])
  return { cancelledRecently: (cancelled ?? 0) > 0, handedOver: (handovers ?? 0) > 0, alreadySentToPhone: (sent ?? 0) > 0 }
}

// Email clients disagree about what an unstyled <a> looks like, and some
// render it in the surrounding body colour -- which is how a link staff
// inserted arrives looking like ordinary text. A <style> block is no help
// either: Gmail and Outlook strip them. So the colour goes inline, on every
// anchor that doesn't already carry a style of its own.
function styleLinks(html: string) {
  return html.replace(/<a\b(?![^>]*\sstyle=)/gi, '<a style="color:#4F46E5;text-decoration:underline;"')
}

/**
 * `record` is how the send becomes measurable: Resend returns an id, and that
 * id is the only thing its delivery webhook carries that can find its way back
 * to a campaign. Optional, because one caller has no business recording
 * anything -- a "send test to me" would otherwise put the staff member's own
 * open into the campaign's open rate.
 *
 * Under `dryRun` everything up to the Resend call still runs -- the subject,
 * body and address checks, the merge -- and the message is recorded as a
 * dry_run row instead of sent. It used to ignore dry run entirely, so a rule
 * in test mode with an email step emailed real people.
 */
async function runEmailAction(
  recipient: Recipient,
  config: Record<string, any>,
  context?: MergeContext,
  record?: { supabase: any; accountId: string; ruleId?: string; actionId?: string },
  dryRun = false,
  unsubscribe?: UnsubscribeLinks | null,
  // The step's form link (emailFormLink), asked for only once nothing else
  // stands in the email's way: a copy of the form is made on the patient's
  // record by asking, and one for an email that was never going to leave is
  // a form nobody was sent.
  formLink?: () => Promise<string | undefined>,
): Promise<'sent' | 'dry_run'> {
  const subject: string | undefined = config.subject
  const rawBody: string | undefined = config.body
  // These used to be silent returns. Every one of them is a reason an email
  // never arrived, and the caller now turns a thrown reason into something
  // the sender can read -- see the problems list in runForRecipient.
  // Built from blocks (utils/emailDesign.ts) when it has a design; written
  // in the plain editor otherwise, as every email was before the blocks.
  const design = asEmailDesign(config.design)
  if (!subject) throw new Error('The email action has no subject.')
  if (design ? !emailDesignHasContent(design) : !rawBody) throw new Error('The email action has no body.')
  // Skipped rather than failed: retrying cannot give a lead an address.
  if (!recipient.email) throw new ActionSkipped('No email address to send to.')
  // Skipped too: a malformed address is refused by the provider on every
  // attempt, so failing (and retrying) it only repeats the error.
  const to = sendableEmailAddress(recipient.email)
  if (!to) throw new ActionSkipped(`The email address on record ("${recipient.email}") is not a valid address. Correct it on the record to send.`)

  const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const mergePlain = (text: string) => text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => recipientFieldValue(recipient, key, context))
  // rawBody is HTML produced by the account's own rich-text editor (bold/
  // italic/underline/link/image, no freeform tag entry -- its paste handler
  // strips markup rather than carrying it in), so unlike the plain
  // subject it's trusted and must NOT be escaped wholesale -- that would
  // turn every tag into literal text. Only the substituted variable values
  // (patient-controlled data) get escaped.
  const mergeHtml = (html: string) => html.replace(/\{\{(\w+)\}\}/g, (_, key: string) => escapeHtml(recipientFieldValue(recipient, key, context)))

  const runtimeConfig = useRuntimeConfig()
  // No key means nothing has ever been sent from this deployment. Silence
  // here reads exactly like a delivery failure, which is the harder thing to
  // diagnose of the two. A dry run does not need one, for the same reason a
  // WhatsApp dry run does not need Meta credentials: rehearsing before the
  // channel is set up is the order a clinic actually does things in.
  if (!dryRun && !runtimeConfig.resendApiKey && !runtimeConfig.brevoApiKey) throw new Error('Email sending is not configured (no Resend API key on this deployment).')

  let formToken: string | null = null
  if (formLink) {
    const formUrl = await formLink()
    if (formUrl) {
      context = { ...context, formUrl }
      formToken = formUrl.slice(formUrl.lastIndexOf('/') + 1)
    }
  }

  // A tutor is told whose message this is: the body was written for the
  // patient and need not name them.
  const tutorNote = recipient.viaTutor ? tutorEmailNote(recipient.firstName, recipient.preferredLanguage) : ''
  // A design is compiled with its merge fields still in, then merged whole:
  // the same escaping as a plain body, and it covers button links and the
  // preview text too.
  const html = design
    ? mergeHtml(
        emailDesignHtml(design, {
          unsubscribe,
          clinicName: context?.clinicName,
          logoUrl: context?.clinicLogoUrl,
          branding: context?.emailBranding,
          prefixHtml: tutorNote || undefined,
          language: context?.language,
        }),
      )
    : automationEmailHtml(tutorNote + styleLinks(mergeHtml(rawBody!)), {
        unsubscribe,
        clinicName: context?.clinicName,
        logoUrl: config.include_logo ? context?.clinicLogoUrl : null,
        button: config.booking_button && context?.bookingUrl ? { text: config.booking_button_text ?? '', url: context.bookingUrl } : null,
        // The step's form. Its link is the example in a test send, and none
        // in a dry run, which sends nothing to click.
        formButton: config.form_button ? { text: config.form_button_text ?? '', url: recipientFieldValue(recipient, 'form_link', context) } : null,
      })

  // Deliberately NOT `.catch(() => null)` any more. Resend refuses sends for
  // reasons that are entirely fixable and entirely invisible from here -- an
  // unverified sending domain, a key scoped to the wrong domain, a recipient
  // on the suppression list -- and each one used to end as a no-op with a
  // green tick on it. The caller decides what to do with the failure; a real
  // automated send still swallows it so one bad address can't halt a rule.
  const mergedSubject = mergePlain(subject)

  // Recorded where real emails are, so the patient's thread shows what would
  // have gone out. No provider id, because nothing reached the provider, and
  // flagged so the campaign metrics do not count it as a send.
  if (dryRun) {
    if (record) {
      const { error } = await record.supabase.from('email_messages').insert({
        account_id: record.accountId,
        provider_message_id: null,
        dry_run: true,
        rule_id: record.ruleId ?? null,
        automation_action_id: attributionColumns(record).automation_action_id,
        patient_id: recipient.contactPatientId ?? null,
        lead_id: recipient.kind === 'lead' ? recipient.id : null,
        recipient_email: recipient.email,
        subject: mergedSubject,
      })
      if (error) console.error(`[automations] could not record dry-run email: ${error.message}`)
    }
    return 'dry_run'
  }

  try {
    // Resend first, Brevo when Resend is over its quota; SES for the
    // clinics NUXT_EMAIL_SES_REGIONS lists -- see deliverEmail. Outside an
    // automation's scope the clinic comes from the record.
    const sent = await deliverEmail({
      to,
      accountId: record?.accountId ?? null,
      subject: mergedSubject,
      html,
      // As the clinic (or the patient's practitioner, or a name the step
      // sets), from our own address, with replies going to the clinic.
      ...emailSenderFor(config, context ?? {}),
      ...(unsubscribe ? { headers: unsubscribeHeaders(unsubscribe) } : {}),
    })

    if (record && formToken) {
      await recordDocSends(record.supabase, { accountId: record.accountId, tokens: [formToken], channel: 'email', to, ruleId: attributionColumns(record).rule_id })
    }

    // Best-effort, and deliberately after the send rather than around it: the
    // email has already gone by this point, and failing the action over a
    // bookkeeping row would make the caller believe it never sent and, on a
    // retry, send it twice.
    if (record && sent?.id) {
      const { error } = await record.supabase.from('email_messages').insert({
        account_id: record.accountId,
        provider_message_id: sent.id,
        rule_id: record.ruleId ?? null,
        automation_action_id: attributionColumns(record).automation_action_id,
        patient_id: recipient.contactPatientId ?? null,
        lead_id: recipient.kind === 'lead' ? recipient.id : null,
        recipient_email: recipient.email,
        subject: mergedSubject,
      })
      if (error) console.error(`[automations] could not record email ${sent.id}: ${error.message}`)
    }
  } catch (e: any) {
    // Not a failure: there is no budget for it today, and the run waits.
    if (e instanceof EmailDeferred) throw e
    // deliverEmail already names the provider and carries its own message.
    throw new Error(e?.message || 'The email provider rejected the email.', { cause: e })
  }
  return 'sent'
}

/**
 * Under dry run a webhook is not called at all. There is no "record instead"
 * for it: whatever is on the other end -- n8n, Zapier, the clinic's own
 * system -- does its own thing with the event, sending messages and writing
 * records we cannot see or take back, and that is exactly what test mode
 * promises will not happen. Nor can a flag in the payload stand in for it;
 * a receiver written before the flag existed would act on it anyway.
 */
async function runWebhookAction(config: Record<string, any>, body: TriggerBody, dryRun = false): Promise<'sent' | 'dry_run'> {
  const url: string | undefined = config.url
  if (!url) throw new Error('The webhook step has no URL.')

  if (dryRun) {
    console.info(`[automations] test mode: webhook not called for ${body.triggerEvent}`)
    return 'dry_run'
  }

  const payload = {
    event: body.triggerEvent,
    fired_at: new Date().toISOString(),
    data: { patient_id: body.patientId, appointment_id: body.appointmentId ?? null, invoice_id: body.invoiceId ?? null },
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-QuiroFlow-Event': body.triggerEvent }
  if (config.secret) {
    headers['X-QuiroFlow-Signature'] = createHmac('sha256', config.secret).update(JSON.stringify(payload)).digest('hex')
  }

  // Not swallowed any more: an endpoint that is down or refusing is exactly
  // what a sequence needs to know, to retry it and then say so. A rule that
  // runs straight through still carries on past it -- runForRecipient catches
  // per action.
  let status: number
  try {
    ;({ status } = await postToPublicUrl(url, { headers, body: JSON.stringify(payload), timeoutMs: 10_000 }))
  } catch (e: any) {
    throw new Error(`The webhook did not accept the call: ${e?.message ?? 'unknown error'}`, { cause: e })
  }
  if (status < 200 || status >= 300) throw new Error(`The webhook did not accept the call (HTTP ${status})`)
  return 'sent'
}

/**
 * The email editor's "Ver como": every merge field filled with one real
 * patient's data, the way a send to them would fill it -- the same context
 * builder, with nothing minted (no review or satisfaction link is counted as
 * sent by a preview). The appointment is their next booked one, which is
 * what an appointment reminder would be about.
 *
 * Only the fields that have a value come back: the editor shows the example
 * for the rest, rather than a gap that reads like a bug.
 */
export async function previewMergeValues(
  supabase: any,
  accountId: string,
  patientId: string,
  origin: string,
  keys: string[],
): Promise<{ values: Record<string, string>; sender: { clinicName: string | null; clinicEmail: string | null; usualPractitionerName: string | null }; viaTutor: boolean } | null> {
  const { data: patient } = await supabase
    .from('patients')
    .select('id, first_name, last_name, email, is_minor, do_not_contact, marketing_channels, preferred_language')
    .eq('id', patientId)
    .eq('account_id', accountId)
    .maybeSingle()
  if (!patient) return null
  const { data: next } = await supabase
    .from('appointments')
    .select('id')
    .eq('patient_id', patientId)
    .eq('status', 'booked')
    .is('deleted_at', null)
    .gte('starts_at', new Date().toISOString())
    .order('starts_at')
    .limit(1)
    .maybeSingle()
  const recipient = await patientRecipient(supabase, patient as PatientForAction, false)
  const context = await buildMergeContext(supabase, accountId, recipient, { origin, appointmentId: next?.id ?? undefined, rehearsal: true, uses: () => true })
  const values: Record<string, string> = {}
  for (const key of keys) {
    const value = recipientFieldValue(recipient, key, context)
    if (value) values[key] = value
  }
  return {
    values,
    sender: { clinicName: context.clinicName ?? null, clinicEmail: context.clinicEmail ?? null, usualPractitionerName: context.usualPractitionerName ?? null },
    viaTutor: recipient.viaTutor,
  }
}

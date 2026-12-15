import type { H3Event } from 'h3'
import { serverSupabaseServiceRole } from '#supabase/server'
import { toE164 } from '~/utils/phone'
import { sendWhatsAppTemplate } from '~/server/utils/whatsappSend'
import { TemplateCreateError, createWhatsAppTemplate } from '~/server/utils/whatsappTemplateCreate'
import { WhatsAppTemplatesError, fetchWhatsAppTemplates } from '~/server/utils/whatsappTemplates'
import { metaSendErrorMessage } from '~/utils/whatsappTemplateSend'
import {
  FORM_SEND_TEMPLATE_NAME,
  formSendComponents,
  formSendPreview,
  formSendTemplateDraft,
  formSendTemplateLanguage,
  type FormSendTemplateLanguage,
} from '~/utils/whatsappFormTemplate'
import type { requirePermission } from '~/server/utils/requirePermission'

// A patient's form, sent in QuiroFlow's own WhatsApp template when the 24-hour
// window is closed and a plain message cannot go (utils/whatsappFormTemplate.ts
// says why). The template is submitted to the clinic's Business Account the
// first time it is needed, in the form's language; until Meta approves it
// nothing is sent and the caller is told so, with `reason` for the dialog.

type Access = Pick<Awaited<ReturnType<typeof requirePermission>>, 'supabase' | 'teamMember'>

export interface FormDoc {
  id: string
  patient_id: string
  title: string
  language: string | null
  public_token: string
}

type TemplateState = { status: 'approved' } | { status: 'pending' } | { status: 'rejected'; reason: string | null }

function stateOf(status: string, rejectedReason: string | null): TemplateState {
  if (status === 'APPROVED') return { status: 'approved' }
  // REJECTED, PAUSED and DISABLED all mean it will not send until somebody
  // looks at it; only PENDING (and IN_APPEAL) is worth waiting for.
  if (status === 'PENDING' || status === 'IN_APPEAL') return { status: 'pending' }
  return { status: 'rejected', reason: rejectedReason ?? status }
}

/**
 * Where the template stands at the clinic's Business Account, submitting it
 * when it is not there yet. `origin` is where its button links: the app the
 * desk is using now, as for a template made in Settings.
 */
async function ensureFormTemplate(admin: any, accountId: string, language: FormSendTemplateLanguage, origin: string): Promise<TemplateState> {
  const find = async () => {
    try {
      return (await fetchWhatsAppTemplates(admin, accountId)).find((t) => t.name === FORM_SEND_TEMPLATE_NAME && t.language === language) ?? null
    } catch (err) {
      if (err instanceof WhatsAppTemplatesError) throw createError({ statusCode: err.statusCode, statusMessage: err.message })
      throw err
    }
  }

  const existing = await find()
  if (existing) return stateOf(existing.status, existing.rejectedReason)

  try {
    const created = await createWhatsAppTemplate(admin, accountId, formSendTemplateDraft(language, origin), null, origin)
    return stateOf(created.status, null)
  } catch (err) {
    if (!(err instanceof TemplateCreateError)) throw err
    // Two forms sent at once both find it missing, and the second submission
    // is refused because the first is already there: read it again.
    const raced = await find()
    if (raced) return stateOf(raced.status, raced.rejectedReason)
    throw createError({ statusCode: err.statusCode, statusMessage: err.message })
  }
}

export async function sendFormInTemplate(event: H3Event, { supabase, teamMember }: Access, doc: FormDoc): Promise<void> {
  const { data: account } = await supabase.from('accounts').select('whatsapp_phone_number_id, whatsapp_access_token').eq('id', teamMember.account_id).maybeSingle()
  await withMessagingTokens(teamMember.account_id, account)
  if (!account?.whatsapp_phone_number_id || !account?.whatsapp_access_token) {
    throw createError({ statusCode: 400, statusMessage: 'WhatsApp is not connected. Connect it in Settings > Integrations.' })
  }

  const { data: patient } = await supabase.from('patients').select('id, first_name, is_minor').eq('id', doc.patient_id).maybeSingle()
  if (!patient) throw createError({ statusCode: 404, statusMessage: 'Patient not found' })
  // "Do not contact" does not stop it: somebody at the desk chose to send this
  // patient this form, as a send from their record (send.post's `personal`).
  if (patient.is_minor) throw createError({ statusCode: 400, statusMessage: 'This patient cannot be contacted (under age or marked do not contact).' })

  // The number a template goes to, as every template send picks it: their
  // WhatsApp number, else the first one, oldest first so it is always the same.
  const { data: numbers } = await supabase.from('patient_contact_numbers').select('number, country_code, is_whatsapp').eq('patient_id', doc.patient_id).order('created_at')
  const target = numbers?.find((n) => n.is_whatsapp) ?? numbers?.[0]
  if (!target) throw createError({ statusCode: 400, statusMessage: 'This patient has no phone number on file' })
  const to = toE164(target.number, target.country_code)
  if (!to) throw createError({ statusCode: 400, statusMessage: "This patient's phone number could not be formatted for WhatsApp" })

  const language = formSendTemplateLanguage(doc.language)
  const state = await ensureFormTemplate(serverSupabaseServiceRole(event), teamMember.account_id, language, getRequestURL(event).origin)
  if (state.status === 'pending') {
    throw createError({
      statusCode: 409,
      statusMessage: 'WhatsApp is still reviewing the template forms are sent in. It usually takes a few minutes; until then, send it by email or open it in WhatsApp on this computer.',
      data: { reason: 'template_pending' },
    })
  }
  if (state.status === 'rejected') {
    throw createError({
      statusCode: 409,
      statusMessage: `WhatsApp did not approve the template forms are sent in (${state.reason ?? 'no reason given'}). Send it by email or open it in WhatsApp on this computer.`,
      data: { reason: 'template_rejected' },
    })
  }

  let wamid: string | null
  try {
    wamid = await sendWhatsAppTemplate(
      { whatsapp_phone_number_id: account.whatsapp_phone_number_id, whatsapp_access_token: account.whatsapp_access_token },
      to,
      FORM_SEND_TEMPLATE_NAME,
      language,
      [],
      undefined,
      async () => formSendComponents(patient.first_name, doc.title, doc.public_token),
    )
  } catch (err) {
    throw createError({ statusCode: 502, statusMessage: metaSendErrorMessage(err) })
  }

  await Promise.all([
    supabase.from('contact_log').insert({
      account_id: teamMember.account_id,
      patient_id: doc.patient_id,
      action: 'sent_whatsapp',
      note: `Template: ${FORM_SEND_TEMPLATE_NAME} (${doc.title})`,
      created_by: teamMember.id,
    }),
    supabase.from('whatsapp_messages').insert({
      account_id: teamMember.account_id,
      patient_id: doc.patient_id,
      phone_number: to,
      wamid,
      purpose: 'other',
      template_name: FORM_SEND_TEMPLATE_NAME,
      body_preview: formSendPreview(language, patient.first_name, doc.title),
      // Somebody at the desk chose to send it, as any template sent from a
      // record (send.post.ts): the receptionist leaves the answer to them.
      origin: 'team',
      status: 'sent',
    }),
  ])
}

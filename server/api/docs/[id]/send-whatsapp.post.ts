import { sendInboxMessage } from '~/server/utils/inboxSend'
import { sendFormInTemplate } from '~/server/utils/formTemplateSend'

// "Enviar un formulario" by WhatsApp, from the patient's record (DocsTab).
//
// Inside WhatsApp's 24-hour window it goes as it always did: the dialog's own
// sentence and the link, as a message in their chat (inboxSend). Past the
// window that is refused, and it goes in QuiroFlow's form template instead
// (formTemplateSend), so a patient who has not written lately -- most first
// visits -- still gets it. The answer says which, for the toast.
//
// The Inbox's permission, as the dialog offers WhatsApp only with it.
export default defineEventHandler(async (event) => {
  const access = await requirePermission(event, 'inbox_access')
  const { supabase } = access

  const docId = getRouterParam(event, 'id')
  const body = await readBody<{ text?: string }>(event)
  const text = String(body?.text ?? '').trim()
  if (!docId || !text) throw createError({ statusCode: 400, statusMessage: 'The form and the message are required' })

  // Read under the sender's own policies: a form of another clinic is not found.
  const { data: doc } = await supabase.from('patient_docs').select('id, patient_id, title, language, public_token').eq('id', docId).maybeSingle()
  if (!doc?.patient_id || !doc.public_token) throw createError({ statusCode: 404, statusMessage: 'Form not found' })

  try {
    await sendInboxMessage(event, access, { patientId: doc.patient_id, text })
    return { sent: 'message' as const }
  } catch (err: any) {
    if (err?.data?.reason !== 'outside_window') throw err
  }

  await sendFormInTemplate(event, access, { id: doc.id, patient_id: doc.patient_id, title: doc.title, language: doc.language, public_token: doc.public_token })
  return { sent: 'template' as const }
})

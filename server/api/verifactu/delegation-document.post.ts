import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { verifactuPlatformAccountId } from '~/server/utils/verifactuPlatform'
import { VERIFACTU_SETTINGS_URL, delegatingClinic, mailOwners } from '~/server/utils/verifactuDelegationMail'
import { delegationUploadedEmail } from '~/utils/verifactuDelegation'

// The representation document a clinic signs for the colaboración social
// route (Anexo I, Resolución of 18 Dec 2024, BOE-A-2024-27600), as a PDF, with
// a copy of the signer's DNI -- the document itself says one goes with it.
// QuiroFlow keeps both for as long as it sends for the clinic, and shows them
// to the AEAT if asked; they are what make the platform's submissions lawful
// for that NIF. Uploading puts the delegation in review and tells QuiroFlow.
const MAX_BYTES = 5 * 1024 * 1024

function decode(base64: string | undefined): Buffer {
  return Buffer.from((base64 ?? '').replace(/^data:[^,]*,/, ''), 'base64')
}

/** What the DNI copy is, from its first bytes: a PDF or a photo. Not from its name. */
function idMime(file: Buffer): string | null {
  if (file.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf'
  if (file[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff) return 'image/jpeg'
  if (file.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  return null
}

const cleanName = (name: string | undefined, fallback: string) => (name ?? fallback).replace(/[^\w.\- ]/g, '_').slice(0, 120) || fallback

export default defineEventHandler(async (event) => {
  const { teamMember } = await requireOwner(event)
  const body = await readBody<{
    fileBase64?: string
    fileName?: string
    idFileBase64?: string
    idFileName?: string
    signerName?: string
    signerNif?: string
  }>(event)

  const admin = serverSupabaseServiceRole<Database>(event)
  const { data: delegation } = await admin.from('verifactu_delegations').select('route').eq('account_id', teamMember.account_id).maybeSingle()
  if (delegation?.route !== 'colaboracion_social') {
    throw createError({ statusCode: 409, statusMessage: 'Choose “QuiroFlow sends for you” first' })
  }

  const pdf = decode(body?.fileBase64)
  // A PDF starts with "%PDF-". Checked rather than trusted from the name: a
  // phone photo renamed .pdf is not a document anyone can file.
  if (pdf.length === 0 || pdf.length > MAX_BYTES || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw createError({ statusCode: 400, statusMessage: 'Upload the signed document as a PDF of up to 5 MB' })
  }
  const id = decode(body?.idFileBase64)
  const mime = id.length && id.length <= MAX_BYTES ? idMime(id) : null
  if (!mime) throw createError({ statusCode: 400, statusMessage: 'Add the signer’s DNI, both sides, as a PDF or a photo of up to 5 MB' })

  const signerName = String(body?.signerName ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || null
  const signerNif = String(body?.signerNif ?? '').replace(/\s+/g, '').trim().toUpperCase().slice(0, 20) || null

  const now = new Date().toISOString()
  const { error } = await admin
    .from('verifactu_delegations')
    .update({
      signed_document_base64: pdf.toString('base64'),
      signed_document_name: cleanName(body?.fileName, 'documento-representacion.pdf'),
      signed_document_uploaded_at: now,
      signer_id_base64: id.toString('base64'),
      signer_id_name: cleanName(body?.idFileName, mime === 'application/pdf' ? 'dni.pdf' : 'dni.jpg'),
      signer_id_mime: mime,
      signer_name: signerName,
      signer_nif: signerNif,
      // A new document is a new statement to the AEAT: QuiroFlow confirms it
      // again rather than carrying over the confirmation of the one it
      // replaced, which it never looked at. A return is answered by it.
      accepted_at: null,
      accepted_by: null,
      returned_at: null,
      returned_by: null,
      return_reason: null,
    })
    .eq('account_id', teamMember.account_id)
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })

  const platformAccountId = await verifactuPlatformAccountId(admin)
  if (platformAccountId && platformAccountId !== teamMember.account_id) {
    const clinic = await delegatingClinic(admin, teamMember.account_id)
    await mailOwners(admin, platformAccountId, delegationUploadedEmail({ clinicName: clinic.name, nif: clinic.nif, signerName, settingsUrl: VERIFACTU_SETTINGS_URL }))
  }
  return { ok: true, fileName: cleanName(body?.fileName, 'documento-representacion.pdf'), uploadedAt: now }
})

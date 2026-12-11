import type { H3Event } from 'h3'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'

// One of the two files behind a colaboración social delegation, as a
// download: the signed document (?part=document, the default) or the copy of
// the signer's DNI (?part=id). Shared by the clinic's own route and the
// platform's review.
export async function sendDelegationFile(event: H3Event, admin: SupabaseClient<Database>, accountId: string) {
  const part = getQuery(event).part === 'id' ? 'id' : 'document'
  const { data } = await admin
    .from('verifactu_delegations')
    .select('signed_document_base64, signed_document_name, signer_id_base64, signer_id_name, signer_id_mime')
    .eq('account_id', accountId)
    .maybeSingle()
  const base64 = part === 'id' ? data?.signer_id_base64 : data?.signed_document_base64
  if (!base64) throw createError({ statusCode: 404, statusMessage: part === 'id' ? 'No DNI copy' : 'No signed document' })
  const name = (part === 'id' ? data?.signer_id_name : data?.signed_document_name) ?? (part === 'id' ? 'dni' : 'documento.pdf')

  setHeader(event, 'Content-Type', part === 'id' ? (data?.signer_id_mime ?? 'application/octet-stream') : 'application/pdf')
  setHeader(event, 'Content-Disposition', `attachment; filename="${name.replace(/"/g, '')}"`)
  setHeader(event, 'Cache-Control', 'no-store')
  return Buffer.from(base64, 'base64')
}

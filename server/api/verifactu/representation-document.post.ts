import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { verifactuPlatformIdentity } from '~/server/utils/verifactuPlatform'
import { representationPdf } from '~/server/utils/representationPdf'
import { nifIsCompany, splitFiscalAddress } from '~/utils/verifactuDelegation'

// Settings > VeriFactu > "Firmar el documento", step 2: the Anexo I document
// (BOE-A-2024-27600) filled in with the clinic's fiscal data, QuiroFlow's
// company and the person signing, as a PDF to sign. A POST, not a GET with a
// query string: the signer's NIF is personal data and does not go in a URL.
// Nothing is stored here; what is kept is the signed copy that is uploaded.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireOwner(event)
  const body = await readBody<{
    signerName?: string
    signerNif?: string
    signerTown?: string
    signerStreet?: string
    signerNumber?: string
  }>(event)
  const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

  const admin = serverSupabaseServiceRole<Database>(event)
  const [platform, { data: clinic }] = await Promise.all([
    verifactuPlatformIdentity(admin),
    admin.from('clinics').select('legal_name, name, tax_id, address').eq('account_id', teamMember.account_id).order('created_at').limit(1).maybeSingle(),
  ])
  if (!platform?.nif || !platform.legalName) throw createError({ statusCode: 409, statusMessage: 'QuiroFlow cannot send for clinics here' })
  if (!clinic?.tax_id || !(clinic.legal_name || clinic.name)) {
    throw createError({ statusCode: 409, statusMessage: 'Add the legal name and NIF in Invoicing › Fiscal data first' })
  }

  const company = nifIsCompany(clinic.tax_id)
  const signerName = clean(body?.signerName, 200)
  const signerNif = clean(body?.signerNif, 20).toUpperCase()
  if (company && (!signerName || !signerNif)) throw createError({ statusCode: 400, statusMessage: 'Who signs, and their NIF' })

  const address = splitFiscalAddress(clinic.address)
  const pdf = await representationPdf({
    company,
    legalName: clinic.legal_name || clinic.name,
    nif: clinic.tax_id,
    town: address.town,
    street: address.street,
    number: address.number,
    signerName,
    signerNif,
    signerTown: clean(body?.signerTown, 80),
    signerStreet: clean(body?.signerStreet, 120),
    signerNumber: clean(body?.signerNumber, 10),
    platformName: platform.legalName,
    platformNif: platform.nif,
    place: address.town,
    date: new Date(),
  })

  setHeader(event, 'Content-Type', 'application/pdf')
  setHeader(event, 'Content-Disposition', 'attachment; filename="documento-representacion-verifactu.pdf"')
  return Buffer.from(pdf)
})

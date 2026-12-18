import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { superbillLines, defaultDiagnosisCodes, ICD10_DESCRIPTIONS, type SuperbillLine, type SuperbillTotals, type SuperbillVisitInput } from '~/utils/superbill'
import { invoiceDueCents } from '~/utils/settleInvoice'
import { currencyForRegion, formatMoney, type MoneyCurrency } from '~/utils/money'
import { clinicDateOf, clinicToday, DEFAULT_CLINIC_TIMEZONE, nextDate, startOfLocalDate } from '~/utils/clinicClock'

// A superbill (US): the itemized statement a patient who paid the clinic sends
// their insurer to be reimbursed. Drawn from the patient's visits in a period,
// their receipts and the codes in Settings › Superbills; nothing is stored, so
// a superbill reprinted next month says what this one said unless a visit's
// money changed in between. Shared by the download, the email, and the receipt
// email after a visit (server/api/invoices/[id]/send.post.ts), so the three
// cannot drift apart. The arithmetic is utils/superbill.ts.

export interface SuperbillDocumentData {
  accountId: string
  patientId: string
  /** YYYY-MM-DD, on the clinic's calendar. */
  from: string
  to: string
  issuedOn: string
  timeZone: string
  currency: MoneyCurrency
  clinic: { name: string; legalName: string | null; address: string | null; phone: string | null; taxId: string | null } | null
  groupNpi: string | null
  placeOfService: string
  patient: {
    firstName: string
    lastName: string | null
    dateOfBirth: string | null
    addressLines: string[]
    email: string | null
    isMinor: boolean
    doNotContact: boolean
  }
  diagnoses: { code: string; description: string | null }[]
  providers: { name: string; credentials: string | null; npi: string | null }[]
  lines: SuperbillLine[]
  totals: SuperbillTotals
  planNames: string[]
  withoutCode: number
  withoutCharge: number
}

type AppointmentRow = {
  id: string
  starts_at: string
  practitioner_id: string | null
  practitioner_name: string | null
  clinic_id: string
  appointment_types: { name: string; cpt_code: string | null; cpt_units: number; default_price_cents: number | null } | null
}

/**
 * The superbill for one patient's visits between two dates (inclusive), or for
 * the visits named. Diagnosis codes: the ones given, else the patient's own,
 * else the account's for a child or an adult.
 */
export async function loadSuperbillData(
  supabase: SupabaseClient<Database>,
  patientId: string,
  opts: { from?: string; to?: string; appointmentIds?: string[]; diagnosisCodes?: string[] | null },
): Promise<SuperbillDocumentData | null> {
  const { data: patient } = await supabase
    .from('patients')
    .select('account_id, first_name, last_name, date_of_birth, address, city, postal_code, email, diagnosis_codes, is_minor, do_not_contact')
    .eq('id', patientId)
    .maybeSingle()
  if (!patient) return null

  const [{ data: account }, { data: clinics }] = await Promise.all([
    supabase
      .from('accounts')
      .select('region, superbill_group_npi, superbill_place_of_service, superbill_diagnoses_adult, superbill_diagnoses_child')
      .eq('id', patient.account_id)
      .maybeSingle(),
    supabase.from('clinics').select('id, name, legal_name, address, phone, tax_id, timezone, archived_at').eq('account_id', patient.account_id).order('created_at'),
  ])
  const firstClinic = (clinics ?? []).find((c) => !c.archived_at) ?? clinics?.[0] ?? null
  const timeZone = firstClinic?.timezone || DEFAULT_CLINIC_TIMEZONE

  let query = supabase
    .from('appointments')
    .select('id, starts_at, practitioner_id, practitioner_name, clinic_id, appointment_types(name, cpt_code, cpt_units, default_price_cents)')
    .eq('patient_id', patientId)
    .is('deleted_at', null)
    .not('status', 'in', '(cancelled,no_show)')
    .order('starts_at')
  let from = opts.from ?? ''
  let to = opts.to ?? ''
  if (opts.appointmentIds?.length) {
    query = query.in('id', opts.appointmentIds)
  } else {
    if (!from || !to) return null
    query = query.gte('starts_at', startOfLocalDate(from, timeZone).toISOString()).lt('starts_at', startOfLocalDate(nextDate(to), timeZone).toISOString())
  }
  const { data: appointmentRows } = await query
  const appointments = (appointmentRows ?? []) as unknown as AppointmentRow[]
  const ids = appointments.map((a) => a.id)

  const [{ data: invoices }, { data: sessions }] = ids.length
    ? await Promise.all([
        supabase.from('invoices').select('id, appointment_id, status, total_cents, is_refund').in('appointment_id', ids),
        supabase.from('package_sessions').select('appointment_id, amount_cents, package_purchase_id').in('appointment_id', ids),
      ])
    : [{ data: [] }, { data: [] }]
  const standing = (invoices ?? []).filter((i) => i.status !== 'void' && !i.is_refund && i.total_cents > 0)
  const invoiceIds = standing.map((i) => i.id)
  const [{ data: lineItems }, { data: payments }] = invoiceIds.length
    ? await Promise.all([
        supabase.from('invoice_line_items').select('invoice_id, list_price_cents, quantity, package_purchase_id').in('invoice_id', invoiceIds),
        supabase.from('payments').select('invoice_id, amount_cents').in('invoice_id', invoiceIds),
      ])
    : [{ data: [] }, { data: [] }]

  const purchaseIds = [...new Set([...(lineItems ?? []).map((l) => l.package_purchase_id), ...(sessions ?? []).map((s) => s.package_purchase_id)].filter((x): x is string => !!x))]
  const practitionerIds = [...new Set(appointments.map((a) => a.practitioner_id).filter((x): x is string => !!x))]
  const [{ data: purchases }, { data: members }] = await Promise.all([
    purchaseIds.length ? supabase.from('package_purchases').select('id, package_name').in('id', purchaseIds) : Promise.resolve({ data: [] as { id: string; package_name: string | null }[] }),
    practitionerIds.length
      ? supabase.from('team_members').select('id, full_name, credentials, npi').in('id', practitionerIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null; credentials: string | null; npi: string | null }[] }),
  ])
  const planName = new Map((purchases ?? []).map((p) => [p.id, p.package_name]))
  const memberById = new Map((members ?? []).map((m) => [m.id, m]))

  const visits: SuperbillVisitInput[] = appointments.map((a) => {
    const receipts = standing
      .filter((i) => i.appointment_id === a.id)
      .map((inv) => {
        const lines = (lineItems ?? []).filter((l) => l.invoice_id === inv.id)
        const paidIn = (payments ?? []).filter((p) => p.invoice_id === inv.id).reduce((s, p) => s + p.amount_cents, 0)
        const listed = lines.find((l) => l.list_price_cents !== null)
        const plan = lines.find((l) => l.package_purchase_id)?.package_purchase_id
        return {
          totalCents: inv.total_cents,
          paidCents: inv.total_cents - invoiceDueCents(inv, paidIn),
          listPriceCents: listed ? listed.list_price_cents! * Math.max(1, Number(listed.quantity) || 1) : null,
          planName: plan ? (planName.get(plan) ?? null) : null,
        }
      })
    const session = (sessions ?? []).find((s) => s.appointment_id === a.id)
    const member = a.practitioner_id ? memberById.get(a.practitioner_id) : undefined
    return {
      appointmentId: a.id,
      startsAt: a.starts_at,
      serviceName: a.appointment_types?.name ?? 'Visit',
      cptCode: a.appointment_types?.cpt_code ?? null,
      cptUnits: a.appointment_types?.cpt_units ?? 1,
      typePriceCents: a.appointment_types?.default_price_cents ?? null,
      practitionerId: a.practitioner_id,
      practitionerName: member?.full_name ?? a.practitioner_name,
      receipts,
      session: session ? { amountCents: session.amount_cents, planName: session.package_purchase_id ? (planName.get(session.package_purchase_id) ?? null) : null } : null,
    }
  })
  const built = superbillLines(visits)

  // A single visit's superbill is dated by that visit.
  if (opts.appointmentIds?.length) {
    const dates = appointments.map((a) => clinicDateOf(new Date(a.starts_at), timeZone)).sort()
    from = dates[0] ?? clinicToday(timeZone)
    to = dates[dates.length - 1] ?? from
  }

  const codes =
    opts.diagnosisCodes && opts.diagnosisCodes.length > 0
      ? opts.diagnosisCodes
      : defaultDiagnosisCodes(patient.diagnosis_codes, patient.date_of_birth, to, {
          adult: account?.superbill_diagnoses_adult ?? [],
          child: account?.superbill_diagnoses_child ?? [],
        })

  // One line per practitioner who saw the patient on the visits printed.
  const seen = new Map<string, SuperbillDocumentData['providers'][number]>()
  for (const l of built.lines) {
    const key = l.practitionerId ?? `name:${l.practitionerName ?? ''}`
    if (seen.has(key) || (!l.practitionerId && !l.practitionerName)) continue
    const m = l.practitionerId ? memberById.get(l.practitionerId) : undefined
    seen.set(key, { name: m?.full_name ?? l.practitionerName ?? '', credentials: m?.credentials ?? null, npi: m?.npi ?? null })
  }

  // The clinic the visits were at, when they were all at one; else the first.
  const visitClinics = new Set(appointments.filter((a) => built.lines.some((l) => l.appointmentId === a.id)).map((a) => a.clinic_id))
  const clinic = visitClinics.size === 1 ? ((clinics ?? []).find((c) => visitClinics.has(c.id)) ?? firstClinic) : firstClinic

  const addressLines = [patient.address, [patient.city, patient.postal_code].filter(Boolean).join(' ')].filter((x): x is string => !!x && !!x.trim())

  return {
    accountId: patient.account_id,
    patientId,
    from,
    to,
    issuedOn: clinicToday(timeZone),
    timeZone,
    currency: currencyForRegion(account?.region),
    clinic: clinic ? { name: clinic.name, legalName: clinic.legal_name, address: clinic.address, phone: clinic.phone, taxId: clinic.tax_id } : null,
    groupNpi: account?.superbill_group_npi ?? null,
    placeOfService: account?.superbill_place_of_service ?? '11',
    patient: {
      firstName: patient.first_name,
      lastName: patient.last_name,
      dateOfBirth: patient.date_of_birth,
      addressLines,
      email: patient.email,
      isMinor: !!patient.is_minor,
      doNotContact: !!patient.do_not_contact,
    },
    diagnoses: codes.map((code) => ({ code, description: ICD10_DESCRIPTIONS[code] ?? null })),
    providers: [...seen.values()],
    lines: built.lines,
    totals: built.totals,
    planNames: built.planNames,
    withoutCode: built.withoutCode,
    withoutCharge: built.withoutCharge,
  }
}

const PLACE_OF_SERVICE: Record<string, string> = { '02': 'Telehealth', '10': 'Telehealth (home)', '11': 'Office', '12': 'Home' }

/** "Jul 1 – Jul 31, 2026", or "Dec 31, 2026 – Jan 6, 2027" across a year. */
export function superbillPeriod(from: string, to: string): string {
  const d = (s: string, withYear: boolean) =>
    new Date(`${s}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}) })
  if (from === to) return d(from, true)
  return `${d(from, from.slice(0, 4) !== to.slice(0, 4))} – ${d(to, true)}`
}

function usDate(date: string): string {
  const [y, m, d] = date.slice(0, 10).split('-')
  return `${m}/${d}/${y}`
}

export async function generateSuperbillPdf(data: SuperbillDocumentData): Promise<Buffer> {
  const money = (cents: number) => formatMoney(cents, { currency: data.currency })
  const visitDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: data.timeZone, month: '2-digit', day: '2-digit', year: 'numeric' })
  const { default: PDFDocument } = await import('pdfkit')
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: 48 })
    const chunks: Buffer[] = []
    doc.on('data', (chunk) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const left = 48
    const right = doc.page.width - 48
    const width = right - left
    const ink = '#111'
    const muted = '#666'
    const rule = (at: number) => doc.moveTo(left, at).lineTo(right, at).strokeColor('#ddd').lineWidth(0.5).stroke()

    // Header: the clinic on the left, the document on the right.
    const top = 48
    if (data.clinic) {
      doc.fillColor(ink).font('Helvetica-Bold').fontSize(13).text(data.clinic.name, left, top, { width: width / 2 })
      doc.font('Helvetica').fontSize(9).fillColor(muted)
      if (data.clinic.legalName && data.clinic.legalName !== data.clinic.name) doc.text(data.clinic.legalName, { width: width / 2 })
      if (data.clinic.address) doc.text(data.clinic.address, { width: width / 2 })
      if (data.clinic.phone) doc.text(data.clinic.phone, { width: width / 2 })
    }
    const leftBottom = doc.y
    const rx0 = left + width / 2
    doc.fillColor(ink).font('Helvetica-Bold').fontSize(18).text('Superbill', rx0, top, { width: width / 2, align: 'right' })
    doc.font('Helvetica').fontSize(9).fillColor(muted)
    doc.text(`Itemized statement · ${superbillPeriod(data.from, data.to)}`, rx0, doc.y, { width: width / 2, align: 'right' })
    if (data.clinic?.taxId) doc.text(`Tax ID (EIN) ${data.clinic.taxId}`, rx0, doc.y, { width: width / 2, align: 'right' })
    if (data.groupNpi) doc.text(`Group NPI ${data.groupNpi}`, rx0, doc.y, { width: width / 2, align: 'right' })
    doc.text(`Issued ${usDate(data.issuedOn)}`, rx0, doc.y, { width: width / 2, align: 'right' })
    let y = Math.max(leftBottom, doc.y) + 14
    rule(y)
    y += 12

    // Patient on the left; provider and place of service on the right.
    const label = (text: string, x: number, at: number, w: number) =>
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(muted).text(text.toUpperCase(), x, at, { width: w, characterSpacing: 0.4 })
    const colW = width / 2 - 10
    label('Patient', left, y, colW)
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(ink).text(`${data.patient.firstName} ${data.patient.lastName ?? ''}`.trim(), left, doc.y + 2, { width: colW })
    doc.font('Helvetica').fontSize(9).fillColor(ink)
    if (data.patient.dateOfBirth) doc.text(`DOB ${usDate(data.patient.dateOfBirth)}`, { width: colW })
    for (const line of data.patient.addressLines) doc.text(line, { width: colW })
    const patientBottom = doc.y

    const rx = left + width / 2 + 10
    label(data.providers.length > 1 ? 'Rendering providers' : 'Rendering provider', rx, y, colW)
    let ry = doc.y + 2
    if (data.providers.length === 0) {
      doc.font('Helvetica').fontSize(9).fillColor(muted).text('—', rx, ry, { width: colW })
      ry = doc.y
    }
    for (const p of data.providers) {
      doc.font('Helvetica-Bold').fontSize(10).fillColor(ink).text([p.name, p.credentials].filter(Boolean).join(', '), rx, ry, { width: colW })
      doc.font('Helvetica').fontSize(9).fillColor(ink).text(p.npi ? `NPI ${p.npi}` : 'NPI —', rx, doc.y, { width: colW })
      ry = doc.y + 2
    }
    label('Place of service', rx, ry + 4, colW)
    const pos = PLACE_OF_SERVICE[data.placeOfService]
    doc.font('Helvetica').fontSize(9).fillColor(ink).text(`${data.placeOfService}${pos ? ` · ${pos}` : ''}`, rx, doc.y + 2, { width: colW })
    y = Math.max(patientBottom, doc.y) + 14

    // Diagnoses, lettered so each line can point at them.
    const letters = data.diagnoses.map((_, i) => String.fromCharCode(65 + i))
    label('Diagnosis (ICD-10)', left, y, width)
    y = doc.y + 3
    data.diagnoses.forEach((d, i) => {
      doc.font('Helvetica-Bold').fontSize(9).fillColor(ink).text(`${letters[i]} · ${d.code}`, left, y, { width: 90 })
      if (d.description) doc.font('Helvetica').fontSize(9).fillColor(ink).text(d.description, left + 90, y, { width: width - 90 })
      y = Math.max(doc.y, y + 12)
    })
    if (data.diagnoses.length === 0) {
      doc.font('Helvetica').fontSize(9).fillColor(muted).text('—', left, y)
      y = doc.y
    }
    y += 12

    // The visits.
    const col = { date: left, service: left + 62, cpt: left + 238, units: left + 284, dx: left + 316, charge: left + 360, discount: left + 420, paid: left + 476 }
    const amountW = right - col.paid
    const head = (at: number) => {
      doc.font('Helvetica-Bold').fontSize(8).fillColor(muted)
      doc.text('Date', col.date, at)
      doc.text('Service', col.service, at)
      doc.text('CPT', col.cpt, at)
      doc.text('Units', col.units, at, { width: 26, align: 'right' })
      doc.text('Dx', col.dx, at)
      doc.text('Charge', col.charge, at, { width: 56, align: 'right' })
      doc.text('Discount', col.discount, at, { width: 52, align: 'right' })
      doc.text('Paid', col.paid, at, { width: amountW, align: 'right' })
      rule(at + 12)
      return at + 18
    }
    y = head(y)
    const pointer = letters.join(' ')
    for (const l of data.lines) {
      if (y > doc.page.height - 150) {
        doc.addPage()
        y = head(48)
      }
      doc.font('Helvetica').fontSize(9).fillColor(ink)
      doc.text(visitDate(l.startsAt), col.date, y)
      doc.text(l.serviceName, col.service, y, { width: col.cpt - col.service - 8, height: 22, ellipsis: true })
      doc.text(l.cptCode, col.cpt, y)
      doc.text(String(l.units), col.units, y, { width: 26, align: 'right' })
      doc.text(pointer, col.dx, y, { width: col.charge - col.dx - 4 })
      doc.text(money(l.chargeCents), col.charge, y, { width: 56, align: 'right' })
      doc.text(l.discountCents > 0 ? money(l.discountCents) : '—', col.discount, y, { width: 52, align: 'right' })
      doc.text(money(l.paidCents), col.paid, y, { width: amountW, align: 'right' })
      y += 18
    }
    if (data.lines.length === 0) {
      doc.font('Helvetica').fontSize(9).fillColor(muted).text('No billable visits in this period.', left, y)
      y += 18
    }
    rule(y)
    y += 6
    doc.font('Helvetica-Bold').fontSize(9).fillColor(ink)
    doc.text('Total', col.date, y)
    doc.text(money(data.totals.chargeCents), col.charge, y, { width: 56, align: 'right' })
    doc.text(data.totals.discountCents > 0 ? money(data.totals.discountCents) : '—', col.discount, y, { width: 52, align: 'right' })
    doc.text(money(data.totals.paidCents), col.paid, y, { width: amountW, align: 'right' })
    y += 28

    if (y > doc.page.height - 170) {
      doc.addPage()
      y = 48
    }
    // The summary an insurer's form asks for, right-aligned.
    const sx = left + width / 2 + 40
    const sw = right - sx
    const sumLine = (labelText: string, value: string, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10 : 9).fillColor(ink)
      doc.text(labelText, sx, y, { width: sw * 0.6 })
      doc.text(value, sx + sw * 0.6, y, { width: sw * 0.4, align: 'right' })
      y += bold ? 16 : 14
    }
    sumLine('Charged', money(data.totals.chargeCents))
    if (data.totals.discountCents > 0) {
      const plan = data.planNames.length === 1 ? ` (${data.planNames[0]})` : ''
      sumLine(`Discount${plan}`, `-${money(data.totals.discountCents)}`)
    }
    sumLine('Paid by patient', `-${money(data.totals.paidCents)}`)
    sumLine('Balance due', money(data.totals.balanceCents), true)

    y += 10
    doc.font('Helvetica').fontSize(8.5).fillColor(muted)
    const paidNote =
      data.totals.balanceCents <= 0
        ? 'Paid in full by the patient. Submit this statement to your insurance company for reimbursement; payment goes to the patient, not to the clinic.'
        : 'Submit this statement to your insurance company for reimbursement; any payment from the insurer goes to the patient, not to the clinic.'
    doc.text(paidNote, left, y, { width })
    y = doc.y + 34

    doc.moveTo(left, y).lineTo(left + 220, y).strokeColor('#999').lineWidth(0.5).stroke()
    doc.font('Helvetica').fontSize(8).fillColor(muted).text('Provider signature', left, y + 4)
    doc.moveTo(left + 260, y).lineTo(left + 380, y).strokeColor('#999').lineWidth(0.5).stroke()
    doc.text('Date', left + 260, y + 4)

    doc.end()
  })
}

/** The email a superbill goes out in, alone or after a visit's receipt. */
export function superbillEmailHtml(data: SuperbillDocumentData): string {
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const visits = data.lines.length === 1 ? 'your visit' : `your ${data.lines.length} visits`
  return `
    <div style="font-family:sans-serif">
      <p>Hi ${esc(data.patient.firstName)},</p>
      <p>Attached is your superbill for ${visits} (${esc(superbillPeriod(data.from, data.to))}). If you have insurance, submit it to them to be reimbursed.</p>
      <p>${esc(data.clinic?.name ?? '')}</p>
    </div>
  `
}

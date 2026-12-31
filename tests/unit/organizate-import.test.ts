import { describe, expect, it } from 'vitest'
import { OrganizateLimitError, organizateIsLimitPage } from '../../server/utils/organizate'
import { memoryOrganizateStore, organizateReadInto, organizateRest, organizateSnapshotFrom } from '../../server/utils/organizateImportJob'
import type { ImportJobProgress } from '../../utils/importJobReport'
import { organizateImporter } from '../../utils/organizateImport'
import { organizateBalanced, organizateHistoryForm, organizateListForm, parseOrganizateBonos, parseOrganizateDebts, parseOrganizateDocs, parseOrganizatePatient, parseOrganizatePayments } from '../../utils/organizatePages'
import { organizateAppointmentRows, organizateBonoRows, organizateCents, organizateDate, organizateFileRows, organizateLedgerRows, organizateLentBonos, organizatePatientFinder, type OrganizateSnapshot } from '../../utils/organizateRows'

// Organízate pages as the site draws them, with invented people.

const ZONE = 'Atlantic/Canary'
const NOW = '2026-12-30T12:00:00.000Z'
const t = (en: string) => en

const listed = (id: string, nombre: string, apellidos: string, ultima = '01/12/26') => ({ id, nombre, apellidos, dni: '', primera: ultima, ultima })
const visit = (fecha: string, hora: string, paciente: string, tratamiento = 'Ajuste') => ({ fecha, hora, agenda: 'Dc Ana Demo', paciente, tratamiento, precio: '50,00', bono: false, estado: '' })
const payment = (id: string, over = {}) => ({ id, fecha: '01/12/2026', dni: '', paciente: 'Marta Ejemplo Uno', concepto: 'Ajuste (Dc Ana Demo)', fechasConcepto: ['01/12/2026'], importe: '50.00', forma: 'Tarjeta - Tarjeta', ...over })
const snapshot = (over: Partial<OrganizateSnapshot> = {}): OrganizateSnapshot => ({
  readAt: NOW,
  list: [listed('1', 'Marta', 'Ejemplo Uno'), listed('2', 'Luis', 'Muestra Dos')],
  treatments: [{ nombre: 'Ajuste', minutos: 15, importe: '50,00 €' }, { nombre: '1ª Visita', minutos: 30, importe: '80,00 €' }],
  bonoTypes: [{ nombre: 'BONO 24', precio: '840,00 €', sesiones: 24 }],
  appointments: [], cancellations: [], payments: [], debts: [], records: [], docs: [],
  ...over,
})

describe('reading the pages', () => {
  it('reads money and dates in both of the ways Organízate writes them', () => {
    expect([organizateCents('1.080,00 €'), organizateCents('840.00'), organizateCents('-400,00 €')]).toEqual([108000, 84000, -40000])
    expect([organizateDate('05/01/27'), organizateDate('05/01/2027'), organizateDate('31/02/2026'), organizateDate('')]).toEqual(['2027-01-05', '2027-01-05', null, null])
  })

  it('sends a filter form back as the page rendered it', () => {
    const html = `<form id="other"><input name="q" value="x"></form>
      <form><input type="hidden" name="cod_form" value="abc"><input type="hidden" name="pag_act" value=""><input type="checkbox" name="off" value="1">
      <input type="checkbox" name="lst_columnas[]" value="1" checked><input type="checkbox" name="lst_columnas[]" value="8" checked>
      <select name="caja"><option value="0">Todas</option><option value="4">Una</option></select><input type="submit" name="go" value="Buscar"></form>`
    expect(organizateListForm(html)).toEqual([['cod_form', 'abc'], ['pag_act', ''], ['lst_columnas[]', '1'], ['lst_columnas[]', '8'], ['caja', '0']])
    expect(organizateHistoryForm(html)).toBeNull()
  })

  it('takes a payment\'s number and what it was for from its buttons', () => {
    const html = `<table><thead><tr><th>Fecha</th><th></th><th>Paciente</th><th>Concepto</th><th>Importe</th><th>Forma de pago</th></tr></thead><tbody>
      <tr><td>02/12/2026</td><td><i data-original-title="Pendiente de facturar"></i><i data-original-title="01/12/2026"></i></td><td>Marta Ejemplo Uno</td><td>BONO 24</td><td>840.00</td><td>Tarjeta - Tarjeta <a href="javascript:btn_ticket(77)"></a></td></tr>
      </tbody></table>`
    expect(parseOrganizatePayments(html)).toEqual([{ id: '77', fecha: '02/12/2026', dni: '', paciente: 'Marta Ejemplo Uno', concepto: 'BONO 24', fechasConcepto: ['01/12/2026'], importe: '840.00', forma: 'Tarjeta - Tarjeta' }])
    expect(parseOrganizatePayments('<p>Otra página</p>')).toBeNull()
  })

  it('reads a bono: what is left, its visits and the day it was bought', () => {
    const html = `<table><tbody><tr><td></td><td>02/12/2026 (195) - BONO 24 21 / 24</td></tr></tbody></table>
      <table><thead><tr><th>Código</th><th>Bono</th><th>Sesiones</th><th>Caducidad</th><th></th></tr></thead><tbody>
      <tr class="group"><td>195</td><td>BONO 24</td><td>21/24</td><td>01/12/27</td><td></td></tr>
      <tr><td></td><td>Ajuste</td><td>Dc Ana Demo</td><td colspan="2">05/12/26 11:30</td></tr>
      <tr><td></td><td>Ajuste</td><td>Dc Ana Demo</td><td colspan="2">05/01/27 11:30</td></tr></tbody></table>`
    expect(parseOrganizateBonos(html)).toEqual([{ codigo: '195', nombre: 'BONO 24', comprado: '02/12/2026', caduca: '01/12/27', quedan: 21, total: 24, sesiones: ['05/12/26 11:30', '05/01/27 11:30'] }])
  })

  it('finds a document\'s PDF, and never a link that does something else', () => {
    const card = (links: string) => `<div class="post-timelines"><span id="star_10_131"></span> Martes, 1 de Diciembre <div class="social-msg">Plantilla 48añ Ficha primera visita Documento.pdf</div>${links}</div>`
    const good = '<a href="index.php?opcion=plantillas&amp;vista=plantillas_edit&amp;id=131"></a><a href="index.php?opcion=plantillas&amp;vista=plantillas_pdf&amp;sc=1&amp;id=131"></a>'
    const [doc] = parseOrganizateDocs(card(good), '2026-12')
    expect(doc).toMatchObject({ id: '10-131', fecha: '01/12/2026', pdf: 'opcion=plantillas&vista=plantillas_pdf&sc=1&id=131' })
    expect(organizateFileRows({ docs: [{ ...doc!, patientId: '1' }] })[0]).toMatchObject({ ref: 'OZ-file-10-131', patientRef: 'OZ-1', fileName: 'Ficha primera visita 2026-12-01.pdf' })
    expect(parseOrganizateDocs(card('<a href="index.php?opcion=plantillas&amp;vista=plantillas_pdf_email&amp;id=1"></a>'), '2026-12')[0]!.pdf).toBeNull()
  })
})

describe('tags Organízate leaves open', () => {
  const radio = (v: string) => `<div><label class="r"><input type="radio" name="tipo_listado" value="${v}"><i></i> ${v}</div>`

  it('finds the debts form, whose labels are never closed', () => {
    const html = `<div><form id="x"></form></div><div><form><input type="hidden" name="opcion" value="morosidad"><input type="hidden" name="pag_act" value=""><div><div>${radio('paciente')}${radio('concepto')}</div></div><input name="importe_fin" value=""></form></div><div><form><input name="cod_form" value="k"></form></div>`
    expect(organizateListForm(html)).toEqual([['opcion', 'morosidad'], ['pag_act', ''], ['importe_fin', '']])
  })

  it('reads every debt when each row has an icon that is never closed', () => {
    const row = (who: string) => `<tr><td>${who}</td><td><a href="#"><i class="fa"></a></td><td>Cita</td><td>01/12/2026</td><td>50,00 €</td><td>20,00 €</td><td></td></tr>`
    const html = `<table><thead><tr>${['Paciente', '', 'Tipo', 'Fecha', 'Total', 'Restante', ''].map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${row('Marta Ejemplo Uno')}${row('Luis Muestra Dos')}</tbody></table>`
    expect(parseOrganizateDebts(html)).toEqual(['Marta Ejemplo Uno', 'Luis Muestra Dos'].map((paciente) => ({ paciente, tipo: 'Cita', fecha: '01/12/2026', total: '50,00 €', restante: '20,00 €' })))
  })

  it('reads a patient\'s details past a tab with one quote too many', () => {
    const html = `<div><form><input type="hidden" name="id_pac" value="7"><div><input name="nombre" value="Marta"></div><div><input name="apellidos" value="Ejemplo Uno"></div>
      <ul><li><a href="#a" role="tab"></a><a>Datos</a></li><li><a href="#b">Avisos<label class="badge" style="display:none"">0</label></a></li><li class="nav"><a href="#c">Tutores</a></li></ul>
      <div><input name="email" value="marta@example.com"></div></form></div><div><form><input name="id_pac" value="7"></form></div>`
    expect(parseOrganizatePatient(html, '7')).toMatchObject({ id: '7', nombre: 'Marta', apellidos: 'Ejemplo Uno', email: 'marta@example.com' })
    expect(organizateBalanced('<p title=a"b>x</p><b x = \'>\' y="1"">y</b>')).toBe('<p title=a"b>x</p><b x = \'>\' y="1"">y</b>')
  })

  it('closes what is open, drops a stray closing tag, and leaves scripts and good pages alone', () => {
    expect(organizateBalanced('<table><tr><td><b>a</div><td>b</tr></table></p>')).toBe('<table><tr><td><b>a</b></td><td>b</td></tr></table>')
    const good = '<div title="a > b"><!-- <p> --><script>if (a < b) "<div>"</script><select><option>1</option></select><br><p>x</p></div>'
    expect(organizateBalanced(good)).toBe(good)
  })
})

describe('what it becomes', () => {
  it('gives a shared name to the one record that was ever seen, and to nobody when that does not settle it', () => {
    const who = organizatePatientFinder({ list: [listed('1', 'Marta', 'Ejemplo', ''), listed('2', 'MARTA', 'Ejémplo'), listed('3', 'Luis', 'Muestra'), listed('4', 'Luis', 'Muestra')] })
    expect([who('Marta Ejemplo'), who('Luis Muestra'), who('Nadie Conocido')]).toEqual(['2', null, null])
  })

  it('reads the clinic\'s clock, and drops booking mistakes but not absences', () => {
    const { rows, mistakes, unknown } = organizateAppointmentRows(snapshot({
      appointments: [visit('01/12/26', '10:00', 'Marta Ejemplo Uno'), visit('05/07/27', '10:00', 'Marta Ejemplo Uno'), visit('01/12/26', '10:00', 'Nadie Conocido')],
      cancellations: [
        { ...visit('02/12/26', '10:00', 'Luis Muestra Dos'), motivo: 'El paciente no viene y no avisa' },
        { ...visit('03/12/26', '10:00', 'Luis Muestra Dos'), motivo: 'Cancela el paciente' },
        { ...visit('04/12/26', '10:00', 'Luis Muestra Dos'), motivo: 'Error en el alta' },
        // Cancelled, then booked again at the same time: the visit stands.
        { ...visit('01/12/26', '10:00', 'Marta Ejemplo Uno'), motivo: 'Cancela el paciente' },
      ],
    }), ZONE, NOW)
    expect(rows.map((r) => [r.ref, r.startsAt, r.status])).toEqual([
      ['OZ-appt-1-202612011000', '2026-12-01T10:00:00.000Z', 'completed'],
      ['OZ-appt-1-202707051000', '2027-07-05T09:00:00.000Z', 'booked'],
      ['OZ-appt-2-202612021000', '2026-12-02T10:00:00.000Z', 'no_show'],
      ['OZ-appt-2-202612031000', '2026-12-03T10:00:00.000Z', 'cancelled'],
    ])
    expect([mistakes, unknown]).toEqual([1, 1])
  })

  it('leaves each patient owing exactly what Organízate says they owe', () => {
    const s = snapshot({
      appointments: [visit('01/12/26', '10:00', 'Marta Ejemplo Uno')],
      payments: [payment('1'), payment('2', { concepto: 'BONO 24', importe: '420.00', forma: 'Efectivo - Efectivo' }), payment('3', { forma: '--- - Condonación' }), payment('4', { forma: 'Recibo domiciliado - Recibo domiciliado' , fechasConcepto: [] })],
      debts: [{ paciente: 'Marta Ejemplo Uno', tipo: 'Bono', fecha: '01/12/26', total: '840,00 €', restante: '420,00 €' }],
    })
    const l = organizateLedgerRows(s, organizateAppointmentRows(s, ZONE, NOW).rows, ZONE)
    expect(l.payments.map((p) => [p.ref, p.method, p.amountCents])).toEqual([['OZ-pay-1', 'card', 5000], ['OZ-pay-2', 'cash', 42000], ['OZ-pay-4', 'transfer', 5000]])
    expect(l.charges.map((c) => [c.ref, c.status, c.totalCents, c.appointmentRef])).toEqual([
      ['OZ-charge-1', 'paid', 5000, 'OZ-appt-1-202612011000'], ['OZ-charge-2', 'paid', 42000, null], ['OZ-charge-4', 'paid', 5000, null],
      ['OZ-debt-1-bono-20261201-84000', 'unpaid', 42000, null],
    ])
    expect(l.charges.reduce((a, c) => a + c.totalCents, 0) - l.payments.reduce((a, p) => a + p.amountCents, 0)).toBe(42000)
    expect(l.skipped).toEqual({ unknown: 0, forgiven: 1, refunds: 0 })
  })

  it('gives back the sessions of visits still to come, and prices a bono by what was paid', () => {
    const bono = { codigo: '195', nombre: 'BONO 24', comprado: '01/12/2026', caduca: '01/12/27', quedan: 21, total: 24, sesiones: ['05/12/26 11:30', '12/12/26 11:30', '05/01/27 11:30'] }
    const s = snapshot({
      records: [{ id: '1', patient: null, bonos: [bono] }, { id: '2', patient: null, bonos: [{ ...bono, codigo: '196' }] }],
      payments: [payment('8', { concepto: 'BONO 24', importe: '300.00' }), payment('9', { concepto: 'BONO 24', importe: '300.00' })],
    })
    expect(organizateBonoRows(s, ZONE)).toMatchObject([
      { ref: 'OZ-bono-1-195', sessionsTotal: 24, sessionsUsed: 2, priceCents: 60000, expiresAt: '2027-12-01' },
      { ref: 'OZ-bono-2-196', sessionsUsed: 2, priceCents: 84000 },
    ])
  })
})

describe('a bono lent to somebody else', () => {
  const bono = (codigo: string, sesiones: string[], over = {}) => ({ codigo, nombre: 'BONO 10', comprado: codigo === 'Cedido' ? '' : '01/11/2026', caduca: '01/11/27', quedan: 7, total: 10, sesiones, ...over })
  const [a, b, c] = ['02/11/26 10:00', '09/11/26 10:00', '16/11/26 10:00'] as const

  it('is the owner\'s bono, found by its visits, and not another one', () => {
    const s = snapshot({ records: [
      { id: '1', patient: null, bonos: [bono('195', [a, b, c])] },
      { id: '2', patient: null, bonos: [bono('Cedido', [b])] },
      { id: '3', patient: null, bonos: [bono('196', [a, '10/11/26 10:00', c])] },
    ] })
    expect(organizateBonoRows(s, ZONE).map((x) => [x.ref, x.sessionsUsed, x.sharedWithRefs])).toEqual([['OZ-bono-1-195', 3, ['OZ-2']], ['OZ-bono-3-196', 3, []]])
    expect(organizateLentBonos(s).lost).toBe(0)
  })

  it('is left out and counted when no bono fits, or two do', () => {
    const lent = { id: '2', patient: null, bonos: [bono('Cedido', [a])] }
    expect(organizateLentBonos(snapshot({ records: [lent, { id: '1', patient: null, bonos: [bono('195', [a, b, c], { caduca: '02/11/27' })] }] })).lost).toBe(1)
    expect(organizateLentBonos(snapshot({ records: [lent, { id: '1', patient: null, bonos: [bono('195', [a, b, c]), bono('196', [a, b, c])] }] })).lost).toBe(1)
  })

  it('is written once and linked, however many times it runs', async () => {
    const db = base()
    const s = snapshot({ records: [{ id: '1', patient: null, bonos: [bono('195', [a, b, c])] }, { id: '2', patient: null, bonos: [bono('Cedido', [b])] }], payments: [payment('8', { concepto: 'BONO 10', fechasConcepto: ['01/11/2026'] })] })
    for (const kind of ['patients', 'ledger', 'bonos'] as const) expect((await run(db, kind, s)).res.errors).toEqual([])
    expect(db.package_purchases).toHaveLength(1)
    expect(db.package_purchase_shares).toMatchObject([{ package_purchase_id: db.package_purchases![0]!.id, patient_id: db.patients!.find((p) => p.external_reference === 'OZ-2')!.id }])
    expect((await run(db, 'bonos', s)).plan.total).toBe(0)
  })
})

// --- the steps, against a database kept in memory ------------------------------------------

type Row = Record<string, unknown>
// What the columns hold when an insert says nothing.
const DEFAULTS: Record<string, Row> = { appointments: { checked_in_at: null, rescheduled: false, deleted_at: null } }
function fakeSupabase(tables: Record<string, Row[]>): any {
  const from = (table: string) => {
    const rows = () => (tables[table] ??= [])
    const filters: ((r: Row) => boolean)[] = []
    let op = 'select'
    let values: any
    let single = false
    let range: [number, number] | null = null
    const run = () => {
      if (op === 'insert') {
        const added: Row[] = [values].flat().map((v: Row, i: number) => ({ id: `${table}-${rows().length + i + 1}`, ...DEFAULTS[table], ...v }))
        // What production refuses, this refuses.
        if (table === 'package_purchases' && added.some((r) => r.invoice_id)) return { data: null, error: { message: 'package_purchases_no_sale_invoice' } }
        const refs = [...rows(), ...added].map((r) => r.external_reference).filter(Boolean)
        if (new Set(refs).size !== refs.length) return { data: null, error: { message: `${table}: duplicate external_reference` } }
        rows().push(...added)
        return { data: single ? added[0] : added, error: null }
      }
      const hit = rows().filter((r) => filters.every((f) => f(r)))
      if (op === 'update') for (const r of hit) Object.assign(r, values)
      const page = range ? hit.slice(range[0], range[1] + 1) : hit
      return { data: single ? page[0] ?? null : page, error: null }
    }
    const b: any = {
      select: () => b, order: () => b, limit: () => b,
      insert: (v: unknown) => { op = 'insert'; values = v; return b },
      update: (v: unknown) => { op = 'update'; values = v; return b },
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return b },
      is: (c: string, v: unknown) => { filters.push((r) => (r[c] ?? null) === v); return b },
      in: (c: string, v: unknown[]) => { filters.push((r) => v.includes(r[c])); return b },
      lt: (c: string, v: number) => { filters.push((r) => (r[c] as number) < v); return b },
      like: (c: string, v: string) => { filters.push((r) => String(r[c] ?? '').startsWith(v.replace(/%$/, ''))); return b },
      range: (a: number, z: number) => { range = [a, z]; return b },
      maybeSingle: () => { single = true; return b }, single: () => { single = true; return b },
      then: (ok: any, no: any) => Promise.resolve().then(run).then(ok, no),
    }
    return b
  }
  return { from }
}

const base = () => ({
  clinics: [{ id: 'c1', account_id: 'acc', timezone: ZONE }],
  team_members: [{ id: 't1', account_id: 'acc', full_name: 'Ana Demo', is_practitioner: true, deleted_at: null }],
  payment_methods: ['cash', 'card', 'transfer'].map((key) => ({ key, account_id: 'acc' })),
}) as Record<string, Row[]>
const run = async (tables: Record<string, Row[]>, kind: 'patients' | 'appointments' | 'ledger' | 'bonos', s: OrganizateSnapshot) => {
  const plan = await organizateImporter({ supabase: fakeSupabase(tables), accountId: 'acc', clinicId: 'c1', t }).plan(kind, s, { quietUpcoming: true })
  return { plan, res: await plan.apply(() => {}, () => false) }
}

describe('the steps', () => {
  const full = () => snapshot({
    appointments: [visit('01/12/26', '10:00', 'Marta Ejemplo Uno'), visit('05/01/27', '10:00', 'Marta Ejemplo Uno')],
    payments: [payment('1')],
    debts: [{ paciente: 'Luis Muestra Dos', tipo: 'Cita', fecha: '02/12/26', total: '50,00 €', restante: '50,00 €' }],
    records: [{ id: '1', patient: null, bonos: [{ codigo: '195', nombre: 'BONO 24', comprado: '01/12/2026', caduca: '', quedan: 22, total: 24, sesiones: ['01/12/26 10:00', '05/01/27 10:00'] }] }],
  })

  it('writes nothing the second time', async () => {
    const db = base()
    for (const kind of ['patients', 'appointments', 'ledger', 'bonos'] as const) expect((await run(db, kind, full())).res.errors).toEqual([])
    expect(db.appointments!.map((a) => [a.status, a.practitioner_id])).toEqual([['completed', 't1'], ['booked', 't1']])
    expect(db.appointments![1]!.reminder_sent_at).toBeTruthy()
    expect(db.invoices!.find((i) => i.external_reference === 'OZ-charge-1')!.appointment_id).toBe(db.appointments![0]!.id)
    expect(db.package_purchases).toMatchObject([{ sessions_used: 1, owed_cents: 0, charged_at_purchase: true }])
    for (const kind of ['patients', 'appointments', 'ledger', 'bonos'] as const) expect((await run(db, kind, full())).plan.total, kind).toBe(0)
  })

  it('follows a visit moved in Organízate, and one taken off', async () => {
    const db = base()
    await run(db, 'patients', full())
    await run(db, 'appointments', full())
    await run(db, 'appointments', { ...full(), appointments: [visit('01/12/26', '10:00', 'Marta Ejemplo Uno'), visit('07/01/27', '11:00', 'Marta Ejemplo Uno')] })
    expect(db.appointments!.map((a) => [a.external_reference, a.starts_at, a.status])[1]).toEqual(['OZ-appt-1-202701071100', '2027-01-07T11:00:00.000Z', 'booked'])
    await run(db, 'appointments', { ...full(), appointments: [visit('01/12/26', '10:00', 'Marta Ejemplo Uno')] })
    expect(db.appointments!.map((a) => a.status)).toEqual(['completed', 'cancelled'])
  })

  it('keeps a visit QuiroFlow has moved where it is, without adding it again', async () => {
    const db = base()
    await run(db, 'patients', full())
    await run(db, 'appointments', full())
    Object.assign(db.appointments![1]!, { starts_at: '2027-02-01T10:00:00.000Z', rescheduled: true })
    await run(db, 'appointments', full())
    expect(db.appointments).toHaveLength(2)
    expect(db.appointments![1]).toMatchObject({ starts_at: '2027-02-01T10:00:00.000Z', status: 'booked' })
  })

  it('voids a debt paid in Organízate since, but not one with money taken for it here', async () => {
    const db = base()
    await run(db, 'patients', full())
    await run(db, 'ledger', full())
    const debt = db.invoices!.find((i) => String(i.external_reference).startsWith('OZ-debt-'))!
    db.payments!.push({ id: 'here', account_id: 'acc', invoice_id: debt.id, external_reference: null, amount_cents: 1000 })
    await run(db, 'ledger', { ...full(), debts: [] })
    expect(debt.status).toBe('unpaid')
    db.payments!.pop()
    await run(db, 'ledger', { ...full(), debts: [] })
    expect(debt.status).toBe('void')
  })
})

describe('the read', () => {
  const table = (head: string[], rows: string[][]) => `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  const form = '<form><input type="hidden" name="cod_form" value="k"><input name="pag_act" value=""></form>'
  const APPT = ['Fecha', 'Hora', 'Agenda', 'Sala', 'Paciente', 'Tratamiento', 'Precio', 'Bono', 'Aseguradora', 'Tarifa', 'Estado']
  // The one page each request gets, told apart the way the site does.
  const site = () => {
    let last = ''
    const windows: string[] = []
    const page = async (query: string, sent?: [string, string][]) => {
      const f = Object.fromEntries(sent ?? [])
      if (query) last = query
      if (query.includes('pacientes_edit')) return '<form><input name="nombre" value="Marta"><input name="apellidos" value="Ejemplo Uno"></form>'
      if (query.includes('bonos_list')) return table(['Código', 'Bono', 'Sesiones', 'Caducidad'], [])
      if (query.includes('historial_list')) return '<form><input name="codigo" value=""><input name="vista" value="historial_list"><input type="hidden" name="filtros[]" value="0"></form><a onclick="mostrar_mes(\'2026-12\')"></a>'
      if (f.vista === 'historial_bloque') return '<div class="post-timelines"><span id="star_10_5"></span>1 de Diciembre<div class="social-msg">Ficha</div><a href="index.php?opcion=plantillas&vista=plantillas_pdf&sc=1&id=5"></a></div>'
      if (query) return form
      if (last.endsWith('id=2')) return table(['Nº', 'Nombre', 'Apellidos', 'Primera visita', 'Última visita'], [['1', 'Marta', 'Ejemplo Uno', '01/12/26', '01/12/26']])
      if (last.endsWith('id=1')) return table(APPT, f.ffin === '31/12/2026' ? [['01/12/26', '10:00', 'Dc Ana Demo', '', 'Marta Ejemplo Uno', 'Ajuste', '50,00', '', '', '', '']] : [])
      if (last.endsWith('id=6')) { windows.push(`${f.fini}-${f.ffin}`); return table(['Fecha', 'Hora', 'Agenda', 'Paciente', 'Tratamiento', 'Motivo', 'Cancelacion'], []) }
      if (last.includes('tratamientos')) return table(['', 'Nombre', 'Abreviatura', 'Duración', 'Importe'], [['', 'Ajuste', 'Aj', '00:15', '50,00 €']])
      if (last.includes('caja_resumen')) return table(['Fecha', 'Paciente', 'Concepto', 'Importe', 'Forma de pago'], [])
      if (last.includes('morosidad')) return table(['Paciente', '', 'Tipo', 'Fecha', 'Total', 'Restante', ''], [])
      return table(['Nombre', 'Precio', '', ''], [['BONO 24', '840,00 €', '24 ses.', '']])
    }
    return { page, windows }
  }

  it('walks every list, and picks up after a slice that ran out of time', async () => {
    const store = memoryOrganizateStore()
    const p: ImportJobProgress = {}
    const s = site()
    expect(await organizateReadInto(s, store, p, 0, () => {}, new Date(NOW))).toBe(false)
    expect(await organizateReadInto(s, store, p, Date.now() + 60_000, () => {}, new Date(NOW))).toBe(true)
    const snap = await organizateSnapshotFrom(store, { readAt: NOW, pass: p.pass! })
    expect([snap.list, snap.appointments, snap.records, snap.docs, snap.treatments, snap.bonoTypes].map((x) => x.length)).toEqual([1, 1, 1, 1, 1, 1])
    // Never more than the hundred days the report allows.
    expect(s.windows[0]).toBe('01/12/2026-28/02/2027')
  })

  it('stops inside a long history, and reads the rest of it once', async () => {
    const store = memoryOrganizateStore()
    const p: ImportJobProgress = {}
    const s = site()
    const asked: string[] = []
    let clock = 0
    // Every page of a history takes a while, so a slice ends after one month.
    const page = async (query: string, sent?: [string, string][]) => {
      const f = Object.fromEntries(sent ?? [])
      if (f.vista === 'historial_bloque') { asked.push(f.codigo!); clock += 60_000 }
      const html = await s.page(query, sent)
      return query.includes('historial_list') ? html + ['2026-11', '2026-10'].map((m) => `<a onclick="mostrar_mes('${m}')"></a>`).join('') : html
    }
    const real = Date.now
    Date.now = () => real() + clock
    try {
      let slices = 1
      while (!(await organizateReadInto({ page }, store, p, Date.now() + 30_000, () => {}, new Date(NOW)))) slices++
      expect(slices).toBe(3)
    } finally { Date.now = real }
    expect(asked).toEqual(['2026-10', '2026-11', '2026-12'])
    expect((await store.load(p.pass!, 'docs')).length).toBe(3)
  })

  it('does not take a page it does not know for an empty clinic', async () => {
    const s = { page: async () => '<p>Mantenimiento</p>' }
    await expect(organizateReadInto(s, memoryOrganizateStore(), {}, Date.now() + 60_000, () => {})).rejects.toThrow('not as expected')
  })

  it('rests longer each time it is refused, and gives up in the end', () => {
    expect(organizateIsLimitPage('<h1>LÍMITE DE PETICIONES ALCANZADO</h1>')).toBe(true)
    const at = Date.parse(NOW)
    const once = organizateRest({ pass: 'x' }, at)
    expect(once).toMatchObject({ pass: 'x', limited: { tries: 1, until: '2026-12-30T12:10:00.000Z' } })
    expect(organizateRest(once, at + 11 * 60_000).limited).toMatchObject({ tries: 2, since: NOW, until: '2026-12-30T12:26:00.000Z' })
    expect(() => organizateRest(once, at + 4 * 3_600_000)).toThrow(OrganizateLimitError)
  })
})

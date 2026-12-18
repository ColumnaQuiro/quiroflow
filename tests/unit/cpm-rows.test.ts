import { describe, expect, it } from 'vitest'
import { cpmAppointments, cpmBonos, cpmLedger, cpmMethod, cpmNameCase, cpmPatients } from '../../scripts/cpm/rows'

// Access hands dates over as a Date whose UTC fields are the clinic's wall clock.
const wall = (iso: string) => new Date(`${iso}Z`)

const patient = (over: Record<string, unknown> = {}) => ({
  PACIENTE: 7, NOMBRE: 'MARIA JOSE', APELLIDO_1: 'DE LA FUENTE', APELLIDO_2: 'PEREZ', NOMBRE_COMPLETO: 'DE LA FUENTE PEREZ, MARIA JOSE',
  EMAIL: ' Maria@Example.com ', FECHA_NACI: wall('1980-03-04T00:00:00'), NIF: '12345678z', CPOSTAL: '50006', POBLACION: 'ZARAGOZA',
  DIRECCION: 'C/ INVENTADA 1', SEXO: 'F', PROFESION: 'ADMINISTRATIVA', REFERENCIA: 'INTERNET', ACTIVO: true,
  TFNO_MOVIL: '600 11 22 33', TFNO_CASA: '600112233', TFNO_TRABAJO: '976 00 00 00', FECHAALTA: wall('2019-05-06T00:00:00'),
  OBSERVACIONES: 'Dolor lumbar desde 2018', MEDICACION_GRAL: '0', FUMA: 'N',
  ...over,
})

describe('cpmNameCase', () => {
  it('capitalises words and keeps Spanish particles lower case', () => {
    expect(cpmNameCase('MARIA DE LA FUENTE')).toBe('Maria de la Fuente')
    expect(cpmNameCase('  JOSÉ-LUIS   O\'NEILL ')).toBe('José-Luis O\'Neill')
    expect(cpmNameCase(null)).toBe('')
  })
})

describe('cpmPatients', () => {
  it('maps a patient, its phones and its notes', () => {
    const [p] = cpmPatients({ MPACIENTES: [patient()] }, new Date('2026-12-18'))
    expect(p!.ref).toBe('CPM-7')
    expect(p!.fields).toMatchObject({
      first_name: 'Maria Jose', last_name: 'De la Fuente Perez', email: 'maria@example.com', date_of_birth: '1980-03-04',
      national_id: '12345678Z', city: 'Zaragoza', gender: 'female', occupation: 'Administrativa', referral_source: 'Internet', status: 'active',
    })
    // The same mobile written twice counts once; a landline is kept.
    expect(p!.phones.map((x) => x.number)).toEqual(['600112233', '976000000'])
    expect(p!.notes).toBe('Ficha nº 7 en CPM.\nObservaciones: Dolor lumbar desde 2018\nFuma: N')
    expect(p!.createdAt).toBe('2019-05-06T10:00:00.000Z')
  })

  it('leaves out bad e-mails and impossible dates, and marks a deregistered patient inactive', () => {
    const [p] = cpmPatients({ MPACIENTES: [patient({ EMAIL: 'no tiene', FECHA_NACI: wall('1899-12-30T00:00:00'), ACTIVO: false })] })
    expect(p!.fields.email).toBeNull()
    expect(p!.fields.date_of_birth).toBeNull()
    expect(p!.fields.status).toBe('inactive')
    expect(p!.notes).toContain('Email (no válido): no tiene')
  })

  it('drops a long answer the program fills in for everyone', () => {
    const template = 'Rango de movilidad normal en todos los planos'
    const rows = Array.from({ length: 250 }, (_, i) => patient({ PACIENTE: i + 1, MOVILIDAD1: template, OBSERVACIONES: null, FUMA: null }))
    rows.push(patient({ PACIENTE: 999, MOVILIDAD1: 'Rotación cervical limitada a la izquierda', OBSERVACIONES: null, FUMA: null }))
    const out = cpmPatients({ MPACIENTES: rows })
    expect(out[0]!.notes).toBeNull()
    expect(out.at(-1)!.notes).toContain('Movilidad: Rotación cervical limitada')
  })
})

describe('cpmAppointments', () => {
  const now = new Date('2026-12-18T09:00:00Z')
  const base = { PACIENTE: 7, ID_DOCTOR: 2, TIPO_VISITA: 'Visita', OBSERVACIONES: '@G-\r\n', Cancela: 0 }
  const t = {
    MDOCTOR: [{ ID_DOCTOR: 2, DOCTOR: 'RAUL' }],
    DHISTORIAL: [{ PACIENTE: 7, FECHA_LLEGADA: wall('2026-12-01T17:05:00') }],
    MAGENDA: [
      { ...base, id: 1, FECHA: wall('2026-12-01T17:00:00'), status: 0 }, // in the attended log: completed
      { ...base, id: 2, FECHA: wall('2026-12-02T17:00:00'), status: 1 },
      { ...base, id: 3, FECHA: wall('2026-12-03T17:00:00'), status: 0, Cancela: 1 },
      { ...base, id: 4, FECHA: wall('2026-12-04T17:00:00'), status: 0 },
      { ...base, id: 5, FECHA: wall('2027-01-08T10:30:00'), status: 0 },
      { ...base, id: 6, FECHA: wall('1899-12-30T00:00:00'), status: 0 },
    ],
  }

  it('reads status from the agenda and the attended log, on the clinic clock', () => {
    const { rows, undated } = cpmAppointments(t, now)
    expect(undated).toBe(1)
    expect(rows.map((r) => r.status)).toEqual(['completed', 'completed', 'cancelled', 'no_show', 'booked'])
    expect(rows[0]).toMatchObject({ ref: 'CPM-cita-1', patientRef: 'CPM-7', practitioner: 'Raul', note: '@G-', startsAt: '2026-12-01T16:00:00.000Z' })
    expect(rows[4]!.startsAt).toBe('2027-01-08T09:30:00.000Z')
  })
})

describe('cpmLedger', () => {
  const MPRODUCTOS = [{ PRODUCTO: 4, DESCRIPCION: 'AJUSTE NORMAL' }]
  const row = (Id: number, day: string, CARGO: number, ABONO: number, OBSERVACIONES = '', PACIENTE = 7) => ({ Id, PACIENTE, FECHA: wall(`${day}T00:00:00`), CARGO: String(CARGO), ABONO: String(ABONO), PRODUCTO: CARGO ? 4 : 0, OBSERVACIONES, FACTURA: '0' })

  it('turns charges and payments into rows whose balance is CARGO less ABONO', () => {
    const l = cpmLedger({ MPRODUCTOS, DEXTRACTO: [
      row(1, '2026-01-10', 48, 48, 'Cobro BIZUM'),
      row(2, '2026-02-10', 48, 0),
      row(3, '2026-03-10', 48, 0),
      row(4, '2026-03-20', 0, 50, 'TRANSFERENCIA'),
      row(5, '2026-03-21', 0, 0, 'DESCONTADO DEL BONO'),
    ] })
    expect(l.skipped.sessions).toBe(1)
    expect(l.charges.map((c) => c.status)).toEqual(['paid', 'paid', 'unpaid'])
    expect(l.payments.map((p) => [p.method, p.chargeRef])).toEqual([['bizum', 'CPM-cargo-1'], ['transfer', null]])
    expect(l.balances.get('CPM-7')).toBe(4600)
    expect(l.charges[0]!.description).toBe('AJUSTE NORMAL · Cobro BIZUM')
  })

  it('keeps corrections so the balance still matches CPM', () => {
    const l = cpmLedger({ MPRODUCTOS, DEXTRACTO: [
      row(1, '2026-01-10', 270, 0),
      row(2, '2026-01-20', -270, 0, 'anulacion bono'),
      row(3, '2026-02-01', 0, 100, 'Cobro'),
      row(4, '2026-02-02', 0, -100, 'devolucion'),
    ] })
    expect(l.payments.map((p) => [p.ref, p.method, p.amountCents])).toEqual([['CPM-anula-2', 'write_off', 27000], ['CPM-pago-3', 'cash', 10000]])
    expect(l.charges.map((c) => [c.ref, c.number, c.totalCents, c.status])).toEqual([['CPM-cargo-1', 'CPM-1', 27000, 'paid'], ['CPM-devol-4', 'CPM-4-D', 10000, 'paid']])
    expect(l.balances.get('CPM-7')).toBe(0)
  })

  it('reads how a payment was made from its note', () => {
    expect(cpmMethod('Cobro REMESA')).toBe('direct_debit')
    expect(cpmMethod('pagado con tarjeta')).toBe('card')
    expect(cpmMethod('Cobro ')).toBe('cash')
  })
})

describe('cpmBonos', () => {
  const since = new Date('2025-12-18T00:00:00Z')
  const t = {
    MPRODUCTOS: [{ PRODUCTO: 9, DESCRIPCION: 'BONO ANUAL 12', PRECIO_VENTA: '400.0000' }],
    MBONOS_PACIENTES: [],
    DBONOS_TODOS: [],
    DBONOS_HISTORICO: [],
    MBONOS: [
      { BONO: 1, FECHA_COMPRA: wall('2026-06-01T00:00:00'), TipoBono: 'BONO ANUAL 12', npartes: 12 },
      { BONO: 2, FECHA_COMPRA: wall('2026-06-01T00:00:00'), TipoBono: 'BONO ANUAL 12', npartes: 2 },
      { BONO: 3, FECHA_COMPRA: wall('2019-06-01T00:00:00'), TipoBono: 'BONO ANUAL 12', npartes: 12 },
      { BONO: 4, FECHA_COMPRA: wall('2026-06-01T00:00:00'), TipoBono: 'BONO PRIMER FAMILIAR', npartes: 365 },
    ],
    DBONOS: [
      { BONO: 1, PACIENTE: 7, PARTE: 1, FECHA_VISITA: wall('2026-06-02T00:00:00') },
      { BONO: 1, PACIENTE: 7, PARTE: 2, FECHA_VISITA: wall('2026-07-02T00:00:00') },
      { BONO: 1, PACIENTE: 8, PARTE: 3, FECHA_VISITA: wall('2026-08-02T00:00:00') },
      { BONO: 2, PACIENTE: 7, PARTE: 1, FECHA_VISITA: wall('2026-06-02T00:00:00') },
      { BONO: 2, PACIENTE: 7, PARTE: 2, FECHA_VISITA: wall('2026-07-02T00:00:00') },
      { BONO: 3, PACIENTE: 7, PARTE: 1, FECHA_VISITA: wall('2019-07-02T00:00:00') },
    ],
  }

  it('brings running bonos with the sessions used, owned by whoever used it most', () => {
    const { bonos, skipped } = cpmBonos(t, since)
    expect(bonos).toEqual([expect.objectContaining({ ref: 'CPM-bono-1', patientRef: 'CPM-7', sharedWith: ['CPM-8'], sessionsTotal: 12, sessionsUsed: 3, priceCents: 40000, lastActivity: '2026-08-02' })])
    expect(skipped).toEqual({ unlimited: 1, finished: 1, noOwner: 0, stale: 1 })
  })
})

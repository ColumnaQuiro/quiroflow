import { describe, expect, it } from 'vitest'
import {
  practiceHubNoteVisit,
  planPatientLogs,
  planStickyNotes,
  planTreatmentNotes,
  practiceHubCarePlanSummary,
  practiceHubClinicalNoteText,
  practiceHubContactLogRows,
  practiceHubLogNote,
  practiceHubPreviewTruncate,
  practiceHubFieldName,
  practiceHubNoteBlocks,
  practiceHubNoteTemplate,
  practiceHubSoapNoteBody,
} from '../../utils/practicehubImport/clinical'
import { parseVisitNote } from '../../utils/visitNote'
import type { PracticeHubImportContext, PracticeHubSnapshot, PracticeHubStepPlanner } from '../../utils/practicehubImport/types'

// The PracticeHub clinical steps as the server runs them -- Treatment notes,
// Care plans, Patient logs and Sticky notes: the pure rules first, then each
// planner against a database kept in memory that answers only the PostgREST
// calls the planners make. The people are invented.

type Row = Record<string, unknown>

function fakeSupabase(tables: Record<string, Row[]>, opts: { failReads?: Set<string> } = {}) {
  let seq = 0
  const from = (table: string) => {
    const rows = () => (tables[table] ??= [])
    const q = { op: 'select', values: undefined as unknown, filters: [] as [string, string, unknown][], range: null as [number, number] | null, single: false, count: false }
    const match = (r: Row) => q.filters.every(([kind, col, v]) =>
      kind === 'eq' ? r[col] === v
        : kind === 'is' ? (r[col] ?? null) === v
          : kind === 'notnull' ? (r[col] ?? null) !== null
            : kind === 'in' ? (v as Set<unknown>).has(r[col])
              : kind === 'like' ? String(r[col] ?? '').startsWith(String(v).replace(/%$/, '')) && r[col] != null
                : true)
    const run = () => {
      if (q.op === 'insert') {
        const added = ([] as Row[]).concat(q.values as Row | Row[]).map((v) => ({ id: `${table}-${++seq}`, ...v }))
        rows().push(...added)
        return { data: q.single ? added[0] : added, error: null }
      }
      if (q.op === 'delete') {
        const keep = rows().filter((r) => !match(r))
        const gone = rows().length - keep.length
        tables[table] = keep
        return { data: null, error: null, count: gone }
      }
      if (q.op === 'update') {
        const hit = rows().filter(match)
        for (const r of hit) Object.assign(r, q.values)
        return { data: hit, error: null }
      }
      if (opts.failReads?.has(table)) return { data: null, error: { message: 'statement timeout' }, count: null }
      const found = rows().filter(match)
      const page = q.range ? found.slice(q.range[0], q.range[1] + 1) : found
      return { data: q.single ? page[0] ?? null : page, error: null, count: q.count ? found.length : null }
    }
    const filter = (kind: string) => (col: string, v: unknown) => { q.filters.push([kind, col, v]); return b }
    const b: Record<string, unknown> = {
      select: (_c?: string, o?: { count?: string }) => { if (o?.count) q.count = true; return b },
      order: () => b,
      insert: (v: unknown) => { q.op = 'insert'; q.values = v; return b },
      update: (v: unknown) => { q.op = 'update'; q.values = v; return b },
      delete: () => { q.op = 'delete'; return b },
      eq: filter('eq'),
      is: filter('is'),
      like: filter('like'),
      not: (col: string) => { q.filters.push(['notnull', col, null]); return b },
      in: (col: string, v: unknown[]) => filter('in')(col, new Set(v)),
      range: (a: number, z: number) => { q.range = [a, z]; return b },
      maybeSingle: () => { q.single = true; return b },
      single: () => { q.single = true; return b },
      then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, no),
    }
    return b
  }
  return { from }
}

const ACCOUNT = 'acc'
const OTHER = 'other-acc'
const t = (en: string) => en
const noop = () => {}
const never = () => false

function ctxFor(tables: Record<string, Row[]>, failReads?: Set<string>): PracticeHubImportContext {
  return { supabase: fakeSupabase(tables, { failReads }) as never, accountId: ACCOUNT, clinicId: 'c1', defaultPhoneCountry: 'ES', t, files: null }
}

// PracticeHub: three patients, the third not here yet. Patient 11's record
// carries a sticky note in `note`, as the real API sends it.
function snapshot(): PracticeHubSnapshot {
  return {
    readAt: '2026-11-18T10:00:00Z',
    baseUrl: 'https://demo.practicehub.io',
    lists: {
      '/patients': [
        { id: 11, patient_number: '1001', first_name: 'Ana', note: 'Alergia<br>al látex' },
        { id: 12, patient_number: '1002', first_name: 'Bruno', note: '' },
        { id: 13, patient_number: '1003', first_name: 'Carla', note: 'Paga en efectivo' },
      ],
      '/clinical_notes': [
        { id: 301, patient_id: 11, state: 'final', type: 'soap', data: { soap_data: [{ key: 'S', val: 'Dolor <b>lumbar</b>' }, { label: 'O', value: '' }, { key: 'P', val: 'Revisión&nbsp;2 semanas' }] }, created: '2026-09-01 10:00:00' },
        // patient_id as text, as some lists send it.
        { id: 302, patient_id: '12', state: 'final', type: 'quick', data: null, created: '2026-09-02 11:00:00' },
        { id: 303, patient_id: 13, state: 'final', type: 'soap', data: null, created: '2026-09-03 12:00:00' },
      ],
      '/care_plans': [
        { id: 401, patient_id: 11, start_date: '2026-09-01', active: 1, visits: 2, interval: '1 week', duration: 6, frequency_type: 'weekly' },
        { id: 402, patient_id: 13, start_date: '2026-09-05', active: 0, visits: 1, interval: '2 weeks', duration: 3, frequency_type: 'weekly' },
      ],
      '/patient_logs': [
        { id: 501, patient_id: 11, type: 'note', sub_type: null, data: 'Llamó<br/>para cambiar cita', created: '2026-09-04 09:00:00' },
        { id: 502, patient_id: 12, type: 'sms', sub_type: 'reminder', data: '<p></p>', created: '2026-09-05 09:00:00' },
      ],
    },
  }
}

function clinic(): Record<string, Row[]> {
  return {
    patients: [
      { id: 'p1', account_id: ACCOUNT, external_reference: '1001', first_name: 'Ana', last_name: 'Gil', sticky_note: null },
      { id: 'p2', account_id: ACCOUNT, external_reference: '1002', first_name: 'Bruno', last_name: null, sticky_note: 'Old' },
      // Another clinic's patient with PracticeHub's third Patient Number: never matched.
      { id: 'x3', account_id: OTHER, external_reference: '1003', first_name: 'Carla', last_name: 'Ruiz', sticky_note: null },
    ],
    contact_log: [
      // Another clinic's import of the same PracticeHub ids: not "already here".
      { id: 'xc1', account_id: OTHER, patient_id: 'x3', external_reference: 'PH-clinicalnote-301' },
      { id: 'xc2', account_id: OTHER, patient_id: 'x3', external_reference: 'PH-careplan-401' },
      { id: 'xc3', account_id: OTHER, patient_id: 'x3', external_reference: 'PH-log-501' },
    ],
    clinics: [{ id: 'c1', account_id: ACCOUNT, timezone: 'Europe/Madrid' }],
    // Ana was seen on 1 Sep (note 301 was written then); Bruno has no visit
    // on 2 Sep, so his note has nowhere to go but the history.
    appointments: [
      { id: 'a1', account_id: ACCOUNT, patient_id: 'p1', clinic_id: 'c1', starts_at: '2026-09-01T09:30:00Z', status: 'completed', external_reference: '9001', deleted_at: null },
      { id: 'a2', account_id: ACCOUNT, patient_id: 'p2', clinic_id: 'c1', starts_at: '2026-08-20T09:30:00Z', status: 'completed', external_reference: '9002', deleted_at: null },
      { id: 'xa', account_id: OTHER, patient_id: 'x3', clinic_id: 'cx', starts_at: '2026-09-03T09:30:00Z', status: 'completed', external_reference: '9003', deleted_at: null },
    ],
    visit_notes: [],
  }
}

const mine = (tables: Record<string, Row[]>, prefix: string) =>
  tables.contact_log!.filter((r) => r.account_id === ACCOUNT && String(r.external_reference).startsWith(prefix))

describe('the rules shared with the browser importers', () => {
  it('writes a treatment note as its SOAP sections, without HTML, skipping empty ones', () => {
    expect(practiceHubClinicalNoteText(snapshot().lists['/clinical_notes']![0] as never)).toBe('S: Dolor lumbar\nP: Revisión 2 semanas')
    expect(practiceHubClinicalNoteText({ data: null })).toBe('(empty)')
  })

  it('summarises a Classic care plan in the words every import has stored', () => {
    expect(practiceHubCarePlanSummary(snapshot().lists['/care_plans']![0] as never)).toBe('2 visit(s), every 1 week, for 6 occurrence(s) (weekly) starting 2026-09-01. Active.')
  })

  it('keeps a log entry’s PracticeHub type as a prefix, and drops an empty body', () => {
    expect(practiceHubLogNote({ type: 'note', sub_type: null, data: 'Llamó<br/>para cambiar cita' })).toBe('[note] Llamó\npara cambiar cita')
    expect(practiceHubLogNote({ type: 'sms', sub_type: 'reminder', data: '<p></p>' })).toBe('[sms/reminder]')
  })

  it('truncates a preview at 90 characters by default', () => {
    expect(practiceHubPreviewTruncate('x'.repeat(91))).toBe(`${'x'.repeat(90)}…`)
    expect(practiceHubPreviewTruncate('short')).toBe('short')
  })

  it('matches by Patient Number, skips what is already here and what has no patient', () => {
    const r = practiceHubContactLogRows(snapshot().lists['/care_plans'] as { id: number; patient_id: number }[], {
      prefix: 'PH-careplan-',
      phPatients: snapshot().lists['/patients'] as never,
      ourPatientByRef: new Map([['1001', { id: 'p1', label: 'Ana Gil' }]]),
      haveRefs: new Set(),
      note: () => 'n',
      createdAt: () => 'c',
    })
    expect(r.candidates.map((c) => [c.ref, c.patientId])).toEqual([['PH-careplan-401', 'p1']])
    expect(r.skippedUnmatched).toBe(1)
  })
})

describe.each<[string, PracticeHubStepPlanner, string, number]>([
  ['Patient logs', planPatientLogs, 'PH-log-', 2],
])('the %s step on the server', (_name, planner, prefix, expected) => {
  it('plans only from this account and writes every row with it', async () => {
    const tables = clinic()
    const p = await planner(ctxFor(tables), snapshot())
    expect(p.total).toBe(expected)
    expect(p.rows).toHaveLength(expected)
    const done: number[] = []
    expect(await p.apply((n) => done.push(n), never)).toEqual({ written: expected, errors: [] })
    expect(done.at(-1)).toBe(expected)
    const written = mine(tables, prefix)
    expect(written).toHaveLength(expected)
    for (const r of written) {
      expect(r.account_id).toBe(ACCOUNT)
      expect(r.action).toBe('other')
      expect(['p1', 'p2']).toContain(r.patient_id)
    }
    // The other clinic's rows are untouched, and its patient got nothing.
    expect(tables.contact_log!.filter((r) => r.patient_id === 'x3')).toHaveLength(3)
  })

  it('run again, plans and writes nothing', async () => {
    const tables = clinic()
    await (await planner(ctxFor(tables), snapshot())).apply(noop, never)
    const again = await planner(ctxFor(tables), snapshot())
    expect(again.total).toBe(0)
    expect(await again.apply(noop, never)).toEqual({ written: 0, errors: [] })
    expect(mine(tables, prefix)).toHaveLength(expected)
  })

  it('stopped before writing, writes nothing; the next slice writes it all', async () => {
    const tables = clinic()
    expect(await (await planner(ctxFor(tables), snapshot())).apply(noop, () => true)).toEqual({ written: 0, errors: [] })
    expect(mine(tables, prefix)).toHaveLength(0)
    await (await planner(ctxFor(tables), snapshot())).apply(noop, never)
    expect(mine(tables, prefix)).toHaveLength(expected)
  })

  it('a failed read throws rather than planning everything again', async () => {
    await expect(planner(ctxFor(clinic(), new Set(['contact_log'])), snapshot())).rejects.toThrow(/contact_log/)
    await expect(planner(ctxFor(clinic(), new Set(['patients'])), snapshot())).rejects.toThrow(/patients/)
  })
})

describe('which visit a treatment note goes on', () => {
  const v = (id: string, startsAt: string, status = 'completed', day = startsAt.slice(0, 10), externalReference: string | null = null) =>
    ({ id, patientId: 'p1', startsAt, status, day, externalReference })

  it('the visit that day; none that day means none', () => {
    const visits = [v('a', '2026-09-01T09:00:00Z'), v('b', '2026-09-08T09:00:00Z')]
    expect(practiceHubNoteVisit({ createdAt: '2026-09-01T12:00:00Z', day: '2026-09-01', appointmentRef: null }, visits)?.id).toBe('a')
    expect(practiceHubNoteVisit({ createdAt: '2026-09-02T12:00:00Z', day: '2026-09-02', appointmentRef: null }, visits)).toBeNull()
  })

  it('of several that day: one attended over one cancelled, then the closest in time', () => {
    const visits = [v('cancelled', '2026-09-01T10:00:00Z', 'cancelled'), v('morning', '2026-09-01T08:00:00Z'), v('evening', '2026-09-01T17:00:00Z')]
    expect(practiceHubNoteVisit({ createdAt: '2026-09-01T10:05:00Z', day: '2026-09-01', appointmentRef: null }, visits)?.id).toBe('morning')
    expect(practiceHubNoteVisit({ createdAt: '2026-09-01T16:00:00Z', day: '2026-09-01', appointmentRef: null }, visits)?.id).toBe('evening')
  })

  it('a note naming its appointment goes there, whatever the day', () => {
    const visits = [v('named', '2026-09-03T09:00:00Z', 'completed', '2026-09-03', '777'), v('same-day', '2026-09-01T09:00:00Z')]
    expect(practiceHubNoteVisit({ createdAt: '2026-09-01T09:30:00Z', day: '2026-09-01', appointmentRef: '777' }, visits)?.id).toBe('named')
  })
})

describe('the Treatment notes step on the server', () => {
  const onVisits = (tables: Record<string, Row[]>) => tables.visit_notes!.filter((r) => r.account_id === ACCOUNT)

  it('puts a note on its visit, keeps one with no visit that day in the history, and skips empty ones', async () => {
    const tables = clinic()
    // Bruno's note 302 has content in this run, so it is not skipped as empty.
    const snap = snapshot()
    ;(snap.lists['/clinical_notes']![1] as { data: unknown }).data = { soap_data: [{ key: 'S', val: 'Cuello' }] }
    const p = await planTreatmentNotes(ctxFor(tables), snap)
    expect(p.total).toBe(2)
    expect(await p.apply(noop, never)).toEqual({ written: 2, errors: [] })
    expect(onVisits(tables).map((r) => [r.appointment_id, r.body, r.external_reference, r.created_at])).toEqual([
      ['a1', 'S: Dolor lumbar\nP: Revisión 2 semanas', 'PH-clinicalnote-301', '2026-09-01T10:00:00.000Z'],
    ])
    expect(mine(tables, 'PH-clinicalnote-').map((r) => [r.patient_id, r.note])).toEqual([['p2', '[clinical_note/quick] S: Cuello']])
    expect(p.warnings.some((w) => w.includes('1 notes are skipped'))).toBe(true)
    expect(p.warnings.some((w) => w.includes('no visit of their patient'))).toBe(true)
  })

  it('an empty note is not written anywhere', async () => {
    const tables = clinic()
    const p = await planTreatmentNotes(ctxFor(tables), snapshot())
    await p.apply(noop, never)
    expect(p.stats.find((s) => s.label === 'Empty in PracticeHub')!.value).toBe('1')
    expect(mine(tables, 'PH-clinicalnote-')).toHaveLength(0)
  })

  it('moves a note imported into the history onto its visit, and never twice', async () => {
    const tables = clinic()
    tables.contact_log!.push({ id: 'old1', account_id: ACCOUNT, patient_id: 'p1', action: 'other', note: '[clinical_note/soap] S: Dolor lumbar', external_reference: 'PH-clinicalnote-301' })
    const p = await planTreatmentNotes(ctxFor(tables), snapshot())
    expect(p.stats.find((s) => s.label === 'Moved from the history onto their visit')!.value).toBe('1')
    await p.apply(noop, never)
    expect(onVisits(tables).map((r) => r.external_reference)).toEqual(['PH-clinicalnote-301'])
    expect(mine(tables, 'PH-clinicalnote-')).toHaveLength(0)
    // The other clinic's copy of the same PracticeHub id is left alone.
    expect(tables.contact_log!.some((r) => r.id === 'xc1')).toBe(true)
    const again = await planTreatmentNotes(ctxFor(tables), snapshot())
    expect(again.total).toBe(0)
  })

  it('a move cut off between its two writes is finished by the next plan', async () => {
    const tables = clinic()
    tables.visit_notes!.push({ id: 'vn', account_id: ACCOUNT, appointment_id: 'a1', body: 'S: Dolor lumbar', external_reference: 'PH-clinicalnote-301' })
    tables.contact_log!.push({ id: 'old1', account_id: ACCOUNT, patient_id: 'p1', action: 'other', note: 'x', external_reference: 'PH-clinicalnote-301' })
    const p = await planTreatmentNotes(ctxFor(tables), snapshot())
    expect(p.total).toBe(1)
    await p.apply(noop, never)
    expect(mine(tables, 'PH-clinicalnote-')).toHaveLength(0)
    expect(onVisits(tables)).toHaveLength(1)
  })

  it('stopped before writing, writes nothing', async () => {
    const tables = clinic()
    expect(await (await planTreatmentNotes(ctxFor(tables), snapshot())).apply(noop, () => true)).toEqual({ written: 0, errors: [] })
    expect(onVisits(tables)).toHaveLength(0)
  })

  it('a failed read throws rather than planning everything again', async () => {
    await expect(planTreatmentNotes(ctxFor(clinic(), new Set(['visit_notes'])), snapshot())).rejects.toThrow(/visit_notes/)
    await expect(planTreatmentNotes(ctxFor(clinic(), new Set(['appointments'])), snapshot())).rejects.toThrow(/appointments/)
  })
})

describe('what each contact-history step writes', () => {
  it('patient logs: the type kept on the note', async () => {
    const tables = clinic()
    await (await planPatientLogs(ctxFor(tables), snapshot())).apply(noop, never)
    expect(mine(tables, 'PH-log-').map((r) => r.note)).toEqual(['[note] Llamó\npara cambiar cita', '[sms/reminder]'])
  })
})

describe('the Sticky notes step on the server', () => {
  it('finds the field, updates only this account’s patients, and says which field it read', async () => {
    const tables = clinic()
    const p = await planStickyNotes(ctxFor(tables), snapshot())
    expect(p.stats.find((s) => s.label === 'Reading from PracticeHub field')!.value).toBe('note')
    // Ana gets hers; Bruno's is empty in PracticeHub; Carla is another clinic's.
    expect(p.total).toBe(1)
    expect(p.rows).toEqual([{ patient: 'Ana Gil', current: '(blank)', next: 'Alergia\nal látex' }])
    expect(await p.apply(noop, never)).toEqual({ written: 1, errors: [] })
    expect(tables.patients!.map((r) => [r.id, r.sticky_note])).toEqual([['p1', 'Alergia\nal látex'], ['p2', 'Old'], ['x3', null]])
  })

  it('warns when a note here is about to be replaced', async () => {
    const tables = clinic()
    tables.patients![0]!.sticky_note = 'Escrita aquí'
    const p = await planStickyNotes(ctxFor(tables), snapshot())
    expect(p.warnings.some((w) => w.includes('will have it replaced'))).toBe(true)
  })

  it('run again, plans and writes nothing', async () => {
    const tables = clinic()
    await (await planStickyNotes(ctxFor(tables), snapshot())).apply(noop, never)
    const again = await planStickyNotes(ctxFor(tables), snapshot())
    expect(again.total).toBe(0)
    expect(await again.apply(noop, never)).toEqual({ written: 0, errors: [] })
  })

  it('stopped, writes nothing', async () => {
    const tables = clinic()
    expect(await (await planStickyNotes(ctxFor(tables), snapshot())).apply(noop, () => true)).toEqual({ written: 0, errors: [] })
    expect(tables.patients![0]!.sticky_note).toBeNull()
  })

  it('with no sticky-looking field at all, plans nothing and lists the fields it saw', async () => {
    const s = snapshot()
    s.lists['/patients'] = [{ id: 11, patient_number: '1001', first_name: 'Ana' }]
    const p = await planStickyNotes(ctxFor(clinic()), s)
    expect(p.total).toBe(0)
    expect(p.warnings.at(-1)).toBe('Fields PracticeHub returned: first_name, id, patient_number')
  })

  it('a failed read of the patients throws', async () => {
    await expect(planStickyNotes(ctxFor(clinic(), new Set(['patients'])), snapshot())).rejects.toThrow(/patients/)
  })
})

// A note written on a "Practitioner" custom form: PracticeHub sends it as
// type custom_form, one row per field named as the form builder named it.
describe('a PracticeHub SOAP note', () => {
  // As PracticeHub sends one: its own four boxes, under the labels the
  // charting pane here uses too.
  const soapNote = (id = 320, soap: { key: string; val: string }[] = [
    { key: 'Subjective', val: 'Dolor <b>lumbar</b> desde hace 2 semanas' },
    { key: 'Objective', val: 'Restricción L4-L5' },
    { key: 'Action', val: 'Ajuste lumbar<br>Ajuste pélvico' },
    { key: 'Plan', val: '' },
  ]) => ({ id, patient_id: 11, state: 'final', type: 'simple_soap', created: '2026-09-01 10:00:00', data: { codes: null, soap_data: soap } })

  it('is written as the charting pane writes one, and reads back section by section', () => {
    const body = practiceHubSoapNoteBody(soapNote())!
    expect(body).toBe('Subjective: Dolor lumbar desde hace 2 semanas\n\nObjective: Restricción L4-L5\n\nAction: Ajuste lumbar\nAjuste pélvico\n\nPlan: ')
    expect(parseVisitNote(body).sections).toEqual([
      { label: 'Subjective', text: 'Dolor lumbar desde hace 2 semanas' },
      { label: 'Objective', text: 'Restricción L4-L5' },
      { label: 'Action', text: 'Ajuste lumbar\nAjuste pélvico' },
    ])
    // As text it read as one Subjective holding the other three.
    expect(parseVisitNote(practiceHubClinicalNoteText(soapNote())).sections.map((s) => s.label)).toEqual(['Subjective'])
  })

  it('is not one when a label is not among the four, a section repeats, it is empty, or it is a form', () => {
    expect(practiceHubSoapNoteBody(soapNote(1, [{ key: 'S', val: 'x' }]))).toBeNull()
    expect(practiceHubSoapNoteBody(soapNote(1, [{ key: 'Plan', val: 'x' }, { key: 'plan', val: 'y' }]))).toBeNull()
    expect(practiceHubSoapNoteBody(soapNote(1, [{ key: 'Plan', val: '<p></p>' }]))).toBeNull()
    expect(practiceHubSoapNoteBody({ ...soapNote(), type: 'custom_form' })).toBeNull()
    // advanced_visit is the same four boxes.
    expect(practiceHubSoapNoteBody({ ...soapNote(), type: 'advanced_visit' })).toMatch(/^Subjective: /)
  })

  it('goes on its visit in that shape, with no fields', async () => {
    const tables = clinic()
    const snap = snapshot()
    snap.lists['/clinical_notes'] = [soapNote()]
    await (await planTreatmentNotes(ctxFor(tables), snap)).apply(noop, never)
    expect(tables.visit_notes!).toHaveLength(1)
    expect(tables.visit_notes![0]).toMatchObject({ body: practiceHubSoapNoteBody(soapNote()), fields: null, template_id: null })
  })

  it('one already imported as text is rewritten once; one edited here, or that already read right, is left alone', async () => {
    const tables = clinic()
    const single = soapNote(322, [{ key: 'Subjective', val: 'Solo esto' }])
    tables.visit_notes!.push(
      { id: 'vs1', account_id: ACCOUNT, appointment_id: 'a1', body: practiceHubClinicalNoteText(soapNote(320)), fields: null, external_reference: 'PH-clinicalnote-320' },
      { id: 'vs2', account_id: ACCOUNT, appointment_id: 'a1', body: 'Subjective: corregida aquí', fields: null, external_reference: 'PH-clinicalnote-321' },
      { id: 'vs3', account_id: ACCOUNT, appointment_id: 'a1', body: practiceHubClinicalNoteText(single), fields: null, external_reference: 'PH-clinicalnote-322' },
    )
    const snap = snapshot()
    snap.lists['/clinical_notes'] = [soapNote(320), soapNote(321), single]
    const p = await planTreatmentNotes(ctxFor(tables), snap)
    expect(p.stats.find((s) => s.label === 'Already here, now read section by section')!.value).toBe('1')
    expect(await p.apply(noop, never)).toEqual({ written: 1, errors: [] })
    const byId = (id: string) => tables.visit_notes!.find((r) => r.id === id)!
    expect(byId('vs1')).toMatchObject({ body: practiceHubSoapNoteBody(soapNote(320)), fields: null })
    expect(byId('vs2').body).toBe('Subjective: corregida aquí')
    expect(byId('vs3').body).toBe('Subjective: Solo esto')
    expect((await planTreatmentNotes(ctxFor(tables), snap)).total).toBe(0)
  })
})

describe('a practitioner form note', () => {
  const formNote = (id = 310) => ({
    id, patient_id: 11, state: 'draft', type: 'custom_form', appointment_id: 9001, created: '2026-09-01 10:00:00',
    data: {
      codes: null,
      soap_data: [
        { name: '', label: '', value: '<header name="control-1">CONDICIÓN</header>' },
        { name: 'textarea-100', label: 'Motivo de la visita', value: 'Dolor <b>lumbar</b>' },
        { name: 'checkbox-group-200[]', label: 'Estrés físico', value: 'Trabajo sentado' },
        { name: 'checkbox-group-200[]', label: 'Estrés físico', value: 'Mala postura' },
        { name: 'radio-group-300', label: 'Parto', value: 'No sé' },
        { name: 'text-400', label: 'Causa', value: '' },
        { name: '', label: '', value: '<header name="control-2">EXPLORACIÓN</header>' },
        { name: 'sketchpad-drawableimage-500', label: '', value: 'sketchpad-drawableimage-999' },
        { name: 'text-600', label: 'Hombros', value: 'Derecho bajo' },
      ],
    },
  })
  let n = 0
  const newId = () => `b${++n}`

  it('becomes blocks: a heading per section, ticked options gathered, the drawing named as missing', () => {
    n = 0
    const blocks = practiceHubNoteBlocks(formNote(), t, newId)
    expect(blocks.map((b) => [b.type, b.label, b.value])).toEqual([
      ['heading', 'CONDICIÓN', undefined],
      ['long_text', 'Motivo de la visita', 'Dolor lumbar'],
      ['choice', 'Estrés físico', ['Trabajo sentado', 'Mala postura']],
      ['choice', 'Parto', 'No sé'],
      ['short_text', 'Causa', null],
      ['heading', 'EXPLORACIÓN', undefined],
      ['short_text', 'Diagram', 'Drawn in PracticeHub (the drawing is not in its export)'],
      ['short_text', 'Hombros', 'Derecho bajo'],
    ])
  })

  it('is nothing for a note of any other type', () => {
    expect(practiceHubNoteBlocks({ type: 'simple_soap', data: { soap_data: [{ key: 'S', val: 'x' }] } }, t)).toEqual([])
  })

  it('finds its template by the field names they share', () => {
    const templates = [
      { id: 't-en', name: 'First visit EN', external_fields: ['textarea-900', 'text-901'] },
      { id: 't-es', name: 'Primera visita', external_fields: ['textarea-100', 'checkbox-group-200', 'text-600'] },
    ]
    expect(practiceHubFieldName('checkbox-group-200[]')).toBe('checkbox-group-200')
    expect(practiceHubNoteTemplate(formNote(), templates)?.id).toBe('t-es')
    expect(practiceHubNoteTemplate(formNote(), [templates[0]!])).toBeNull()
  })

  it('goes on its visit with its sections, its template and readable text', async () => {
    const tables = clinic()
    tables.note_templates = [{ id: 'nt1', account_id: ACCOUNT, name: 'Primera visita', external_fields: ['textarea-100', 'text-600'] }]
    const snap = snapshot()
    snap.lists['/clinical_notes'] = [formNote()]
    const p = await planTreatmentNotes(ctxFor(tables), snap)
    expect(await p.apply(noop, never)).toEqual({ written: 1, errors: [] })
    const [row] = tables.visit_notes!
    expect(row).toMatchObject({
      appointment_id: 'a1',
      external_reference: 'PH-clinicalnote-310',
      template_id: 'nt1',
      template_name: 'Primera visita',
      body: 'CONDICIÓN\nMotivo de la visita: Dolor lumbar\nEstrés físico: Trabajo sentado, Mala postura\nParto: No sé\n\nEXPLORACIÓN\nDiagram: Drawn in PracticeHub (the drawing is not in its export)\nHombros: Derecho bajo',
    })
    expect((row!.fields as { type: string }[]).filter((f) => f.type === 'heading')).toHaveLength(2)
  })

  it('a SOAP note beside it is written as before, with no fields', async () => {
    const tables = clinic()
    const snap = snapshot()
    snap.lists['/clinical_notes'] = [snapshot().lists['/clinical_notes']![0]!, formNote()]
    await (await planTreatmentNotes(ctxFor(tables), snap)).apply(noop, never)
    expect(tables.visit_notes!.map((r) => [r.external_reference, r.fields === null])).toEqual([['PH-clinicalnote-301', true], ['PH-clinicalnote-310', false]])
  })

  it('one already imported as text is given its sections, once; one edited here since is left alone', async () => {
    const tables = clinic()
    const asText = practiceHubClinicalNoteText(formNote())
    tables.visit_notes!.push(
      { id: 'vn1', account_id: ACCOUNT, appointment_id: 'a1', body: asText, fields: null, external_reference: 'PH-clinicalnote-310' },
      { id: 'vn2', account_id: ACCOUNT, appointment_id: 'a1', body: 'Rewritten by the clinic', fields: null, external_reference: 'PH-clinicalnote-311' },
    )
    const snap = snapshot()
    snap.lists['/clinical_notes'] = [formNote(310), formNote(311)]
    const p = await planTreatmentNotes(ctxFor(tables), snap)
    expect(p.stats.find((s) => s.label === 'Already here, now read section by section')!.value).toBe('1')
    expect(await p.apply(noop, never)).toEqual({ written: 1, errors: [] })
    expect(tables.visit_notes!.find((r) => r.id === 'vn1')!.body).toMatch(/^CONDICIÓN\nMotivo de la visita: Dolor lumbar/)
    expect(Array.isArray(tables.visit_notes!.find((r) => r.id === 'vn1')!.fields)).toBe(true)
    expect(tables.visit_notes!.find((r) => r.id === 'vn2')).toMatchObject({ body: 'Rewritten by the clinic', fields: null })
    expect((await planTreatmentNotes(ctxFor(tables), snap)).total).toBe(0)
  })

  it('a note deleted in PracticeHub is not imported', async () => {
    const tables = clinic()
    const snap = snapshot()
    snap.lists['/clinical_notes'] = [{ ...formNote(), state: 'deleted' }]
    const p = await planTreatmentNotes(ctxFor(tables), snap)
    expect(p.total).toBe(0)
    expect(p.stats.find((s) => s.label === 'Deleted in PracticeHub')!.value).toBe('1')
  })
})

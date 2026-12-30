import { nextTick, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { fetchInboxPhotos, useInboxPhotos, type InboxPhotoPerson } from '../../utils/inboxPhotos'

type Row = Record<string, any>

/** Reads of patients and leads, with the filters these queries use. */
function fakeDb(tables: { patients?: Row[]; leads?: Row[] }, fails: { next: boolean } = { next: false }) {
  const reads: string[] = []
  const from = (table: 'patients' | 'leads') => {
    let rows = tables[table] ?? []
    const q: any = {
      select: () => q,
      eq: (col: string, v: unknown) => ((rows = rows.filter((r) => r[col] === v)), q),
      in: (col: string, vs: unknown[]) => ((rows = rows.filter((r) => vs.includes(r[col]))), q),
      is: (col: string, v: unknown) => ((rows = rows.filter((r) => (r[col] ?? null) === v)), q),
      not: (col: string) => ((rows = rows.filter((r) => r[col] != null)), q),
      then: (ok: (v: unknown) => void) => {
        reads.push(table)
        ok(fails.next ? { data: null, error: new Error('down') } : { data: rows, error: null })
      },
    }
    return q
  }
  return { from, reads }
}

const settle = async () => {
  for (let i = 0; i < 10; i++) await nextTick()
}

describe('whose photo the Inbox shows', () => {
  it("prefers the patient's own photo to the one from Instagram, and falls back to it", async () => {
    const db = fakeDb({
      patients: [{ id: 'p1', photo_storage_path: 'file.jpg' }, { id: 'p2', photo_storage_path: '' }, { id: 'p3', photo_storage_path: null }],
      leads: [
        { patient_id: 'p1', photo_storage_path: 'ig1.jpg' },
        { patient_id: 'p2', photo_storage_path: 'ig2.jpg' },
      ],
    })
    expect(await fetchInboxPhotos(db, ['patient:p1', 'patient:p2', 'patient:p3'])).toEqual({ 'patient:p1': 'file.jpg', 'patient:p2': 'ig2.jpg' })
  })

  it('finds an Instagram contact with no patient by their Instagram id', async () => {
    const db = fakeDb({ leads: [{ external_source: 'instagram', external_id: '99', patient_id: null, photo_storage_path: 'ig.jpg' }] })
    const { photoOf } = useInboxPhotos(db, () => [{ patientId: null, externalContactId: '99', channel: 'instagram' }])
    await settle()
    expect(photoOf({ patientId: null, externalContactId: '99', channel: 'instagram' })).toBe('ig.jpg')
    // The same id on another channel is somebody else.
    expect(photoOf({ patientId: null, externalContactId: '99', channel: 'messenger' })).toBeNull()
    expect(photoOf({ patientId: null, channel: 'whatsapp' })).toBeNull()
  })

  it('asks for each person once, and again only after a failure', async () => {
    const fails = { next: true }
    const db = fakeDb({ patients: [{ id: 'p1', photo_storage_path: 'a.jpg' }, { id: 'p2', photo_storage_path: 'b.jpg' }] }, fails)
    const spy = vi.spyOn(db, 'from')
    const p1: InboxPhotoPerson = { patientId: 'p1', channel: 'whatsapp' }
    const p2: InboxPhotoPerson = { patientId: 'p2', channel: 'whatsapp' }
    const people = ref([p1])
    const { photoOf } = useInboxPhotos(db, () => people.value)
    await settle()
    expect(photoOf(p1)).toBeNull()

    fails.next = false
    people.value = [p1, p2]
    await settle()
    expect([photoOf(p1), photoOf(p2)]).toEqual(['a.jpg', 'b.jpg'])

    spy.mockClear()
    people.value = [p2]
    await settle()
    expect(spy).not.toHaveBeenCalled()
  })
})

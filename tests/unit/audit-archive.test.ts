import { describe, it, expect } from 'vitest'
import { auditArchivePath, blankAnonymisedAuditRows, decodeAuditArchive, encodeAuditArchive, type AuditArchiveRow } from '../../server/utils/auditArchive'

const ACCOUNT = '11111111-1111-1111-1111-111111111111'
const PATIENT = '22222222-2222-2222-2222-222222222222'
const OTHER = '33333333-3333-3333-3333-333333333333'

function row(over: Partial<AuditArchiveRow> = {}): AuditArchiveRow {
  return {
    id: crypto.randomUUID(),
    account_id: ACCOUNT,
    created_at: '2026-11-24T10:15:00.123456+00:00',
    entity_type: 'appointment',
    action: 'created',
    patient_id: PATIENT,
    summary: 'Created',
    changes: null,
    snapshot: { external_reference: 'QC-1', notes: 'Dolor lumbar, línea 1\nlínea 2 — «comillas»' },
    ...over,
  }
}

describe('audit archive files', () => {
  it('reads back exactly the rows it wrote, in order', () => {
    const rows = [row(), row({ entity_type: 'invoice', snapshot: { total_cents: 4500 } }), row({ patient_id: null, snapshot: null })]
    const file = encodeAuditArchive(rows)
    expect(file.subarray(0, 2)).to.deep.equal(Buffer.from([0x1f, 0x8b])) // gzip
    expect(decodeAuditArchive(file)).to.deep.equal(rows)
  })

  it('names a file by account, kind and first day', () => {
    expect(auditArchivePath(ACCOUNT, 'imported', '2026-11-24T10:15:00Z', 'abc')).to.equal(`${ACCOUNT}/imported/2026-11-24_abc.jsonl.gz`)
  })
})

describe('blankAnonymisedAuditRows', () => {
  it('blanks what the record said for an anonymised patient, as anonymize_patient does', () => {
    const [out] = blankAnonymisedAuditRows([row({ changes: { notes: { from: 'a', to: 'b' } } })], [PATIENT])
    expect(out!.snapshot).to.equal(null)
    expect(out!.changes).to.equal(null)
    expect(out!.summary).to.equal('Datos anonimizados')
  })

  it('keeps who, when and what kind of thing it was', () => {
    const before = row()
    const [out] = blankAnonymisedAuditRows([before], [PATIENT])
    expect(out!.id).to.equal(before.id)
    expect(out!.created_at).to.equal(before.created_at)
    expect(out!.entity_type).to.equal('appointment')
    expect(out!.action).to.equal('created')
  })

  it('keeps the amounts on money', () => {
    for (const entity_type of ['payment', 'invoice', 'account_credit']) {
      const changes = { amount_cents: { from: 1000, to: 1200 } }
      const [out] = blankAnonymisedAuditRows([row({ entity_type, changes, summary: 'Updated: amount_cents' })], [PATIENT])
      expect(out!.snapshot).to.equal(null)
      expect(out!.changes).to.deep.equal(changes)
      expect(out!.summary).to.equal('Updated: amount_cents')
    }
  })

  it('leaves every other patient alone', () => {
    const rows = [row({ patient_id: OTHER }), row({ patient_id: null })]
    expect(blankAnonymisedAuditRows(rows, [PATIENT])).to.deep.equal(rows)
  })

  it('leaves a row that was already blank as it is', () => {
    const blank = row({ snapshot: null, changes: null, summary: 'Created' })
    expect(blankAnonymisedAuditRows([blank], [PATIENT])).to.deep.equal([blank])
  })
})

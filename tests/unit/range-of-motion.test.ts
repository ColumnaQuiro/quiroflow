import { describe, expect, it } from 'vitest'
import { cleanRecord, fractionText, partPath, pointAt, romNoteLine, romSummary, snapStep, syncRomLine } from '../../utils/rangeOfMotion'

const es = (_en: string, es: string) => es
const en = (en: string) => en

describe('range of motion', () => {
  it('names only what is short of normal or hurts', () => {
    const rec = { ranges: { flex: 0.5, ext: 1, rl: 0.5, rr: 1, sbl: 1, sbr: 0.75 }, painful: ['rl' as const] }
    expect(romSummary(rec, es)).toBe('flexión ½, rot. izq. ½ con dolor, lat. der. ¾; resto normal')
    expect(romSummary(rec, en)).toBe('flexion ½, left rot. ½ with pain, right lat. ¾; rest normal')
  })

  it('says normal when everything marked is normal, and nothing when nothing is marked', () => {
    expect(romSummary({ ranges: { flex: 1, ext: 1 }, painful: [] }, es)).toBe('normal')
    expect(romSummary({ ranges: {}, painful: [] }, es)).toBe('')
    expect(romNoteLine('cx', { ranges: {}, painful: [] }, es)).toBe('')
  })

  it('leaves out "rest normal" when every marked movement is named', () => {
    expect(romSummary({ ranges: { flex: 0.25 }, painful: [] }, es)).toBe('flexión ¼')
    expect(romSummary({ ranges: {}, painful: ['ext'] }, es)).toBe('extensión con dolor')
  })

  it('writes the zone into the note line', () => {
    expect(romNoteLine('dx', { ranges: { rr: 0 }, painful: [] }, es)).toBe('Movilidad DX: rot. der. 0')
  })

  it('keeps one line per zone in the note, wherever it is', () => {
    let text = 'Contractura en trapecio.'
    text = syncRomLine(text, 'cx', 'Movilidad CX: flexión ½')
    expect(text).toBe('Contractura en trapecio.\nMovilidad CX: flexión ½')
    text = syncRomLine(text, 'lx', 'Movilidad LX: normal')
    text = syncRomLine(text, 'cx', 'Movilidad CX: flexión ¼')
    expect(text).toBe('Contractura en trapecio.\nMovilidad CX: flexión ¼\nMovilidad LX: normal')
    text = syncRomLine(text, 'cx', '')
    expect(text).toBe('Contractura en trapecio.\nMovilidad LX: normal')
    // A line written in the other language is still this zone's.
    expect(syncRomLine('Range of motion LX: normal', 'lx', 'Movilidad LX: extensión ½')).toBe('Movilidad LX: extensión ½')
    expect(syncRomLine('', 'cx', 'Movilidad CX: normal')).toBe('Movilidad CX: normal')
  })

  it('snaps and cleans what comes back from the database', () => {
    expect(snapStep(0.6)).toBe(0.5)
    expect(snapStep(2)).toBe(1)
    expect(cleanRecord({ ranges: { flex: 0.74, nope: 1, ext: 'x' }, painful: ['rl', 'bad'] })).toEqual({ ranges: { flex: 0.75 }, painful: ['rl'] })
    expect(cleanRecord(null)).toEqual({ ranges: {}, painful: [] })
  })

  it('draws quarters along straight lines and the rotation curves', () => {
    expect(pointAt('flex', 0.5)).toEqual([180, 84])
    expect(pointAt('rl', 0)).toEqual([180, 140])
    expect(pointAt('rl', 1)).toEqual([74, 240])
    expect(partPath('sbl', 0)).toBe('')
    expect(partPath('rr', 1).endsWith('286 240')).toBe(true)
    expect(fractionText(1, es)).toBe('normal')
  })
})

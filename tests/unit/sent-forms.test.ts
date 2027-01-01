import { describe, expect, it } from 'vitest'
import { docAnswerProgress, sentFormEvents, sentFormIsLive, sentFormTone, type SentFormHistory } from '../../utils/sentForms'

const t = (en: string) => en
const base: SentFormHistory = {
  sends: [{ channel: 'whatsapp', sent_at: '2026-12-31T09:12:00Z', automatic: true, sender: null, rule: 'First visit' }],
  first_opened_at: null,
  started_at: null,
  completed_at: null,
  completedByPatient: false,
  cancelled_at: null,
  cancelledBy: null,
  fields: [],
}

describe('docAnswerProgress', () => {
  it('counts only the questions showing, and not headings', () => {
    const fields = [
      { id: 'h', type: 'heading', label: 'About you', value: null },
      { id: 'a', type: 'choice', label: 'Any pain?', options: ['Yes', 'No'], value: 'No' },
      { id: 'b', type: 'short_text', label: 'Where?', value: null, showIf: { field: 'a', options: ['Yes'] } },
      { id: 'c', type: 'short_text', label: 'Job', value: '' },
    ]
    expect(docAnswerProgress(fields)).toEqual({ answered: 1, total: 2 })
  })
  it('reads anything that is not a list of fields as no questions', () => {
    expect(docAnswerProgress(null)).toEqual({ answered: 0, total: 0 })
  })
})

describe('sentFormEvents', () => {
  it('names the automation that sent it', () => {
    expect(sentFormEvents(base, t)).toEqual([{ what: 'Sent by WhatsApp', who: 'Automation “First visit”', at: '2026-12-31T09:12:00Z' }])
  })
  it('puts a later reminder after the first opening', () => {
    const events = sentFormEvents(
      { ...base, sends: [...base.sends, { channel: 'email', sent_at: '2027-01-02T09:00:00Z', automatic: false, sender: 'Reception', rule: null }], first_opened_at: '2026-12-31T10:00:00Z' },
      t,
    )
    expect(events.map((e) => e.what)).toEqual(['Sent by WhatsApp', 'Seen', 'Sent by email'])
    expect(events[2].who).toBe('Reception')
  })
  it('does not say the patient completed what staff marked as done', () => {
    const at = '2027-01-01T10:00:00Z'
    expect(sentFormEvents({ ...base, completed_at: at }, t).at(-1)).toEqual({ what: 'Completed', who: null, at })
    expect(sentFormEvents({ ...base, completed_at: at, completedByPatient: true }, t).at(-1)?.who).toBe('By the patient')
  })
})

describe('status', () => {
  it('colours only what is waiting for the patient to look', () => {
    expect(['pending', 'opened', 'started', 'completed', 'cancelled'].map(sentFormTone)).toEqual(['warning', 'neutral', 'neutral', 'neutral', 'neutral'])
  })
  it('a completed or cancelled form is not live', () => {
    expect(['pending', 'opened', 'started', 'completed', 'cancelled'].map(sentFormIsLive)).toEqual([true, true, true, false, false])
  })
})

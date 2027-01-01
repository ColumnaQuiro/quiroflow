import { describe, expect, it } from 'vitest'
import { fromUsClock, plainUsAnswer, toUsWords } from '~/utils/receptionistUsClinic'
import { HANDOVER_NOTE_PREFIX_EN, staffNoteInEnglish } from '~/utils/receptionistStaffNotesEn'
import { HANDOVER_NOTE_PREFIX } from '~/utils/receptionistSuggestions'
import { VOICE_NOTE_REASON, REFUSED_REASON } from '~/utils/receptionistFollowThrough'
import { handoverTaskTitle, isVisitSoonHandover } from '~/utils/handoverReminder'
import { latestHandoverReason } from '~/utils/inboxAiState'
import { receptionistEventKind } from '~/utils/receptionistActivity'
import { agreedDayOutsideWindow } from '~/utils/receptionistConversion'
import { teamCallNames } from '~/utils/receptionistClinic'
import { namesSomeoneElse, offerInWords } from '~/utils/receptionistOffers'
import { fixStyle, styleNote } from '~/utils/receptionistStyle'
import { replyAsSms, smsSegments } from '~/utils/smsText'

describe('times at a US clinic', () => {
  it.each([
    ['3pm works', '15:00 works'],
    ['Can I come at 3:30?', 'Can I come at 15:30?'],
    ['10-11:30am', '10:00-11:30'],
    ['12 am or 12pm', '00:00 or 12:00'],
    ['after 5 please', 'after 17:00 please'],
    ['at 9 tomorrow', 'at 09:00 tomorrow'],
    ['5:30 p.m. is good', '17:30 is good'],
  ])('reads "%s"', (said, read) => expect(fromUsClock(said)).toBe(read))

  it('leaves what is not a time alone', () => {
    for (const text of ['My number is 817-555-0142', 'I am 35 and came on January 5', 'https://app.example.com/pay/a3p?x=5pm', 'It costs $5.30']) expect(fromUsClock(text)).toBe(text)
  })

  it('says them as people there do, and its own words read back the same', () => {
    expect(toUsWords('I have Tuesday 5 January at 17:30 or 9:00.')).toBe('I have Tuesday, January 5 at 5:30 PM or 9:00 AM.')
    expect(toUsWords('See https://a.example/17:30')).toBe('See https://a.example/17:30')
    for (const time of ['00:15', '09:00', '12:00', '17:30']) expect(fromUsClock(toUsWords(`at ${time}`))).toBe(`at ${time}`)
  })

  it('books in code only from words that can mean one thing', () => {
    expect(plainUsAnswer(['15:00 works'])).toEqual(['15:00 works'])
    for (const words of ["I can't do 15:00", 'after 15:00?', '3 works']) expect(plainUsAnswer([words])).toEqual([])
  })
})

describe('a practitioner written with a title', () => {
  const team = ['Dr. Casey Morgan', 'Dr. Riley Stone']
  const slot = { date: '2027-01-04', time: '14:15', practitionerName: team[0]! } as never

  it('is "Dr. Casey", never "Dr."', () => {
    expect([...teamCallNames([...team, 'Marta Ríos']).values()]).toEqual(['Dr. Casey', 'Dr. Riley', 'Marta'])
    expect(offerInWords([slot], 'en')).toContain('with Dr. Casey.')
    expect(fixStyle('Booked with Dr. Casey Morgan at 14:15.', team)).toBe('Booked with Dr. Casey at 14:15.')
  })

  it('is told apart from a colleague with the same title', () => {
    expect(namesSomeoneElse(slot, ['2:15 with Riley please'], team)).toBe(true)
    expect(namesSomeoneElse(slot, ['2:15 with Dr. Casey please'], team)).toBe(false)
  })
})

describe('a reply sent back for its wording', () => {
  it('is told to stay in English, where the note quotes Spanish', () => {
    expect(styleNote(['two_questions'], 'en')).toContain('The whole reply stays in English')
    expect(styleNote(['two_questions'])).not.toContain('English')
  })
})

describe('a reply as a text message', () => {
  it('drops what makes a text cost double', () => {
    const text = replyAsSms('Hi Paula 👋 *Great*! • 3:30 PM · Tuesday')
    expect(text).not.toMatch(/[👋*•·]/u)
    expect(smsSegments(text)).toBe(1)
  })

  it('adds the times when the words name none, and not otherwise', () => {
    const titles = ['Tue 5 Jan · 3:30 PM', 'Another day']
    expect(replyAsSms('Which one suits you?', titles)).toBe('Which one suits you?\nTue 5 Jan at 3:30 PM')
    expect(replyAsSms('Would Tuesday at 3:30 PM suit you?', titles)).toBe('Would Tuesday at 3:30 PM suit you?')
  })

  it('has no 24-hour window', () => {
    expect(agreedDayOutsideWindow(new Date('2027-01-20T10:00:00Z'), new Date('2027-01-05T10:00:00Z'), 'sms')).toBe(false)
  })
})

describe('the notes of a US clinic', () => {
  const es = /\b(?:una|nota|cita|contéstale|motivo|para|porque)\b/i

  it('are in English, and read as the Spanish ones are', () => {
    for (const reason of [VOICE_NOTE_REASON, REFUSED_REASON]) {
      const note = staffNoteInEnglish(`${HANDOVER_NOTE_PREFIX}${staffNoteInEnglish(reason)}`)
      expect(note.startsWith(HANDOVER_NOTE_PREFIX_EN)).toBe(true)
      expect(note).not.toMatch(es)
      expect(receptionistEventKind(note)).toBe('handover')
      expect(latestHandoverReason([{ id: 'n', body: note, author_id: null, created_at: '2027-01-05T10:00:00Z' } as never])).toBe(note.slice(HANDOVER_NOTE_PREFIX_EN.length))
    }
  })

  it('name the visit in the task when it is near', () => {
    const title = handoverTaskTitle('Paula', 'Wants a call.', '2027-01-05T21:30:00Z', 'America/Chicago', new Date('2027-01-05T15:00:00Z'), true)
    expect(title).toBe('Answer Paula (visit today at 3:30 PM): Wants a call.')
    expect(isVisitSoonHandover(title)).toBe(true)
  })
})

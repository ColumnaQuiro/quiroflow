import { describe, expect, it } from 'vitest'
import { appointmentSms, helpSms, isUsNumber, plainSmsText, smsKeyword, smsSegments, smsWhen, usPhoneDisplay } from '~/utils/smsText'

// 10:30 in Texas in winter.
const visit = { clinicName: 'Harbour Light Chiropractic', clinicPhone: '+1 817 555 0142', startsAt: '2027-01-05T16:30:00Z', timeZone: 'America/Chicago' }

describe('the text of a confirmation and a reminder', () => {
  it('says the clinic, the day and the hour, and how to stop, in one text', () => {
    for (const purpose of ['confirmation', 'reminder'] as const) {
      const text = appointmentSms(purpose, visit)
      expect(text).toContain('Harbour Light Chiropractic: ')
      expect(text).toContain('Tue, Jan 5 at 10:30 AM')
      expect(text).toContain('Reply STOP to opt out')
      expect(smsSegments(text)).toBe(1)
    }
  })

  it('gives the hour on the clinic’s clock, summer time included', () => {
    expect(smsWhen('2027-07-06T15:00:00Z', 'America/Chicago')).toBe('Tue, Jul 6 at 10:00 AM')
    expect(smsWhen('2027-01-05T16:30:00Z', 'America/New_York')).toBe('Tue, Jan 5 at 11:30 AM')
  })

  it('leaves out the least important part before going into a second text, and never STOP', () => {
    const long = appointmentSms('reminder', { ...visit, clinicName: 'The Harbour Light Family Chiropractic and Wellness Center of Fort Worth' })
    expect(smsSegments(long)).toBe(1)
    expect(long).toContain('Reply STOP to opt out')
    expect(long).not.toContain('HELP')
  })

  it('gives an online visit its link', () => {
    expect(appointmentSms('reminder', { ...visit, videoUrl: 'https://app.quiroflow.com/v/abc' })).toContain('Join online: https://app.quiroflow.com/v/abc')
  })

  it('works for a clinic with no phone on file', () => {
    expect(appointmentSms('confirmation', { ...visit, clinicPhone: null })).not.toContain('call')
    expect(helpSms({ name: 'Harbour Light', phone: null })).toContain('contact the clinic')
  })
})

describe('how many texts one is charged as', () => {
  it('is one up to 160 characters, and 153 each after that', () => {
    expect(smsSegments('a'.repeat(160))).toBe(1)
    expect(smsSegments('a'.repeat(161))).toBe(2)
    expect(smsSegments('a'.repeat(306))).toBe(2)
    expect(smsSegments('a'.repeat(307))).toBe(3)
  })

  it('is 70 characters with an emoji in it', () => {
    expect(smsSegments('😀' + 'a'.repeat(68))).toBe(1)
    expect(smsSegments('😀' + 'a'.repeat(69))).toBe(2)
  })

  it('does not let a curly quote or a long dash turn one text into three', () => {
    expect(plainSmsText('We’ll see you – “soon”…')).toBe('We\'ll see you - "soon"...')
  })
})

describe('the words that are orders', () => {
  it('reads STOP however it is written', () => {
    for (const text of ['STOP', 'stop', ' Stop. ', 'opt out', 'opt-out', 'Unsubscribe', 'stop please', 'please stop', 'CANCEL', 'quit', 'end']) expect(smsKeyword(text), text).toBe('stop')
  })

  it('does not find one inside a message for the desk', () => {
    for (const text of ['Please stop by at 5', 'Can you stop the invoice?', 'cancel my appointment please', 'yes', 'I need help with my bill', '', null]) expect(smsKeyword(text), String(text)).toBeNull()
  })

  it('reads START and HELP', () => {
    expect(smsKeyword('Start')).toBe('start')
    expect(smsKeyword('unstop')).toBe('start')
    expect(smsKeyword('help!')).toBe('help')
  })
})

describe('phone numbers', () => {
  it('only takes US and Canadian ones', () => {
    expect(isUsNumber('18175550142')).toBe(true)
    expect(isUsNumber('34600123456')).toBe(false)
    expect(isUsNumber('10175550142')).toBe(false)
    expect(isUsNumber('8175550142')).toBe(false)
  })

  it('shows them as they are written there', () => {
    expect(usPhoneDisplay('+18175550142')).toBe('(817) 555-0142')
  })
})

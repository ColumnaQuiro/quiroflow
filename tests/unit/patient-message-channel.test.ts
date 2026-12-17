import { describe, expect, it } from 'vitest'
import { channelsForPatient, noAutoMessagesLabel, patientMessageChannel } from '~/utils/channels'

const both = { whatsapp: true, email: true }

describe('a patient channel as stored', () => {
  it('reads the old default SMS, and nothing at all, as WhatsApp', () => {
    expect(patientMessageChannel('sms')).toBe('whatsapp')
    expect(patientMessageChannel(null)).toBe('whatsapp')
    expect(patientMessageChannel('whatsapp')).toBe('whatsapp')
    expect(patientMessageChannel('email')).toBe('email')
    expect(patientMessageChannel('none')).toBe('none')
  })
})

describe('the channels an automatic message goes out on', () => {
  it('sends nothing at all, the app included, to a patient set to None', () => {
    expect(channelsForPatient(['whatsapp', 'email', 'push'], 'none', both)).toEqual([])
  })

  it('changes nothing for a WhatsApp-only clinic, whatever the patient chose', () => {
    expect(channelsForPatient(['whatsapp'], 'sms', both)).toEqual(['whatsapp'])
    expect(channelsForPatient(['whatsapp'], 'email', both)).toEqual(['whatsapp'])
    // No number and no email channel at the clinic: what it tried before, which reaches nobody.
    expect(channelsForPatient(['whatsapp'], 'whatsapp', { whatsapp: false, email: true })).toEqual(['whatsapp'])
  })

  it('sends one of WhatsApp and email, the patient’s, where the clinic uses both', () => {
    expect(channelsForPatient(['whatsapp', 'email', 'push'], 'whatsapp', both)).toEqual(['whatsapp', 'push'])
    expect(channelsForPatient(['whatsapp', 'email', 'push'], 'email', both)).toEqual(['email', 'push'])
  })

  it('falls back to the other when the patient cannot be reached on theirs', () => {
    expect(channelsForPatient(['whatsapp', 'email'], 'whatsapp', { whatsapp: false, email: true })).toEqual(['email'])
    expect(channelsForPatient(['whatsapp', 'email'], 'email', { whatsapp: true, email: false })).toEqual(['whatsapp'])
  })

  it('keeps the app push beside whatever goes', () => {
    expect(channelsForPatient(['push'], 'whatsapp', both)).toEqual(['push'])
  })
})

describe('the note on the record and in the list', () => {
  it('says which automatic messages a patient does not get', () => {
    expect(noAutoMessagesLabel('none', 'none')?.[1]).toBe('Sin mensajes automáticos')
    expect(noAutoMessagesLabel('none', 'sms')?.[1]).toBe('Sin recordatorios de cita')
    expect(noAutoMessagesLabel('whatsapp', 'none')?.[1]).toBe('Sin confirmaciones de cita')
    expect(noAutoMessagesLabel('sms', 'email')).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { fillSessionText, inServiceWindow, sessionMessageOf } from '../../utils/whatsappSessionMessage'
import { whatsappHeaderMediaProblem } from '../../utils/whatsappHeaderMedia'

describe('sessionMessageOf', () => {
  it('is null for a step that has none, or only blanks', () => {
    expect(sessionMessageOf({ template_name: 'hola' })).toBeNull()
    expect(sessionMessageOf({ session: { text: '   ' } })).toBeNull()
    expect(sessionMessageOf({ session: { audio: { storage_path: '' } } })).toBeNull()
  })

  it('keeps text, audio, or both', () => {
    expect(sessionMessageOf({ session: { text: ' Hola {{first_name}} ' } })).toEqual({ text: 'Hola {{first_name}}', audio: null })
    expect(sessionMessageOf({ session: { audio: { storage_path: 'acc/campaigns/1-saludo.ogg', filename: 'saludo.ogg', mime_type: 'audio/ogg' } } })?.audio?.storage_path).toBe('acc/campaigns/1-saludo.ogg')
  })
})

describe("a voice note from another clinic's folder", () => {
  it('is dropped when the account is given', () => {
    const config = { session: { audio: { storage_path: 'other-account/campaigns/1-x.ogg' } } }
    expect(sessionMessageOf(config, 'my-account')).toBeNull()
    expect(sessionMessageOf({ session: { audio: { storage_path: 'my-account/campaigns/1-x.ogg' } } }, 'my-account')?.audio).not.toBeNull()
  })
})

describe('inServiceWindow', () => {
  const now = new Date('2026-12-01T12:00:00Z')
  it('is open for 24 hours after their last message, and closed after', () => {
    expect(inServiceWindow('2026-12-01T11:00:00Z', now)).toBe(true)
    expect(inServiceWindow('2026-11-30T12:00:01Z', now)).toBe(true)
    expect(inServiceWindow('2026-11-30T12:00:00Z', now)).toBe(false)
  })
  it('is closed when they never wrote', () => {
    expect(inServiceWindow(null, now)).toBe(false)
    expect(inServiceWindow('not a date', now)).toBe(false)
  })
})

describe('fillSessionText', () => {
  it('fills merge fields', () => {
    expect(fillSessionText('Hola {{first_name}}, ¿te va bien?', (k) => (k === 'first_name' ? 'Ana' : ''))).toBe('Hola Ana, ¿te va bien?')
  })
})

describe('audio for a free message', () => {
  it('takes a voice note, an mp3 or an m4a; not a .wav', () => {
    expect(whatsappHeaderMediaProblem('audio', 'audio/ogg', 50_000)).toBeNull()
    expect(whatsappHeaderMediaProblem('audio', 'audio/mpeg', 50_000)).toBeNull()
    expect(whatsappHeaderMediaProblem('audio', 'audio/mp4', 50_000)).toBeNull()
    expect(whatsappHeaderMediaProblem('audio', 'audio/wav', 50_000)).toBe('type')
  })
})

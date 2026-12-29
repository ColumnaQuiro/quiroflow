import { describe, it, expect } from 'vitest'
import { emailLooksWrong, sendableEmailAddress } from '../../utils/emailAddress'

describe('sendableEmailAddress', () => {
  it('passes ordinary addresses, trimmed', () => {
    expect(sendableEmailAddress('maria.lopez+citas@gmail.com')).toBe('maria.lopez+citas@gmail.com')
    expect(sendableEmailAddress('  pepe@clinica.es \n')).toBe('pepe@clinica.es')
    expect(sendableEmailAddress('ana@sub.dominio.co.uk')).toBe('ana@sub.dominio.co.uk')
  })

  it('refuses what Resend would refuse', () => {
    for (const bad of ['maria@', '@gmail.com', 'maria@gmail', 'maria gmail.com', 'maria@gmail.c',
      'a@b.com; c@d.com', 'a@b.com, c@d.com', 'maria@@gmail.com', 'Maria <maria@gmail.com>', 'maria@gmail.com.']) {
      expect(sendableEmailAddress(bad), bad).toBeNull()
    }
  })

  it('treats nothing as nothing', () => {
    expect(sendableEmailAddress(null)).toBeNull()
    expect(sendableEmailAddress(undefined)).toBeNull()
    expect(sendableEmailAddress('   ')).toBeNull()
  })
})

describe('emailLooksWrong', () => {
  it('says so for an address no email could reach', () => {
    for (const typed of ['maria@gmail', 'maria', 'maria@', 'a@b.es, c@d.es']) expect(emailLooksWrong(typed), typed).toBe(true)
  })
  it('leaves a real address and an empty box alone', () => {
    for (const typed of ['maria@example.com', ' maria@example.co.uk ', '', '  ', null]) expect(emailLooksWrong(typed), String(typed)).toBe(false)
  })
})

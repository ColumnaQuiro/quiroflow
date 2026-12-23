import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { storedMessageText } from '~/server/utils/storedMessageText'

describe('storedMessageText', () => {
  it('keeps the longest WhatsApp whole, emoji included', () => {
    const plain = 'a'.repeat(4096)
    const emoji = '🙂'.repeat(4096)
    expect(storedMessageText(plain)).toBe(plain)
    expect(storedMessageText(emoji)).toBe(emoji)
  })

  it('leaves a missing caption missing', () => {
    expect(storedMessageText(undefined)).toBeNull()
    expect(storedMessageText(null)).toBeNull()
    expect(storedMessageText('')).toBe('')
  })

  it('is what every channel stores: nothing cuts body_preview by hand', () => {
    const cuts = readdirSync('server', { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .filter((file) => /body_preview\s*[:=][^\n]*\.slice\(/.test(readFileSync(join('server', file), 'utf8')))
    expect(cuts).toEqual([])
  })
})

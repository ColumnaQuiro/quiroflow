import { describe, expect, it } from 'vitest'
import { isPracticeHubAddress } from '~/server/utils/practicehubAddress'

describe('isPracticeHubAddress', () => {
  it('takes a PracticeHub, in any region', () => {
    for (const url of ['https://clinic.practicehub.io', 'https://clinic.neptune.practicehub.io', 'https://clinic.practicehub.com/']) expect(isPracticeHubAddress(url), url).toBe(true)
  })
  it('refuses anything else', () => {
    for (const url of ['', 'http://clinic.practicehub.io', 'https://practicehub.io.example.com', 'https://evilpracticehub.io', 'https://clinic.practicehub.io:8443', 'https://u:p@clinic.practicehub.io', 'http://rest:3000/x?', 'https://10.0.0.1']) expect(isPracticeHubAddress(url), url).toBe(false)
  })
})

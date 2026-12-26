import { describe, expect, it } from 'vitest'
import { isScreenRequest, onlyPageSpeedAttributes, readyAfter } from '../../utils/pageSpeed'

// utils/pageSpeed.ts: when a screen counts as ready, and what may be sent.

describe('When a screen is ready', () => {
  it('is when its last request came back, in whatever order they are listed', () => {
    expect(readyAfter(1000, 1050, [{ start: 1300, end: 1700 }, { start: 1060, end: 1250 }])).toBe(700)
  })
  it('is never before the page is on screen', () => {
    expect(readyAfter(1000, 1400, [{ start: 1010, end: 1100 }])).toBe(400)
    expect(readyAfter(1000, 1400, [])).toBe(400)
  })
  it('ignores what was fetched after a pause, and what the previous screen had asked for', () => {
    expect(readyAfter(1000, 1050, [{ start: 900, end: 4000 }, { start: 1060, end: 1200 }, { start: 5000, end: 5200 }])).toBe(200)
  })
})

describe('Which requests a screen waits for', () => {
  const counts = (url: string) => isScreenRequest(url, 'https://api.example.com', 'https://app.example.com')
  it('counts data, API calls and code', () => {
    expect(counts('https://api.example.com/rest/v1/patients?id=eq.1')).toBe(true)
    expect(counts('https://app.example.com/api/inbox/x')).toBe(true)
    expect(counts('https://app.example.com/_nuxt/a.js')).toBe(true)
  })
  it('leaves out photos, error reports and other sites', () => {
    expect(counts('https://api.example.com/storage/v1/object/sign/photos/a.jpg')).toBe(false)
    expect(counts('https://o1.ingest.sentry.io/api/1/envelope/')).toBe(false)
  })
})

describe('What a measurement carries', () => {
  it('keeps the route pattern, the account and the release, and nothing about the person', () => {
    expect(
      onlyPageSpeedAttributes({
        page: '/patients/:id()', kind: 'open', account_id: 'a', 'sentry.release': 'r', 'sentry.environment': 'production',
        'user.id': 'u', 'user.email': 'x@example.com', 'url.path': '/patients/123',
      }),
    ).toEqual({ page: '/patients/:id()', kind: 'open', account_id: 'a', 'sentry.release': 'r', 'sentry.environment': 'production' })
  })
})

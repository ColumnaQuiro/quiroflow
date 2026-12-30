import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isMetaPhotoUrl, photoIsDue, refreshInstagramPhoto } from '../../server/utils/instagramPhoto'

const GRAPH = 'https://graph.facebook.com/v21.0'
const PIC = 'https://scontent.cdninstagram.com/v/face.jpg'
const DAY = 24 * 60 * 60 * 1000

describe('where a photo may be fetched from', () => {
  it('takes only the hosts Meta serves pictures from', () => {
    expect(isMetaPhotoUrl(PIC, GRAPH)).toBe(true)
    expect(isMetaPhotoUrl('https://scontent-mad1-1.xx.fbcdn.net/a.jpg', GRAPH)).toBe(true)
    expect(isMetaPhotoUrl('http://scontent.cdninstagram.com/a.jpg', GRAPH)).toBe(false)
    expect(isMetaPhotoUrl('https://cdninstagram.com.evil.example/a.jpg', GRAPH)).toBe(false)
    expect(isMetaPhotoUrl('http://169.254.169.254/latest/meta-data', GRAPH)).toBe(false)
    expect(isMetaPhotoUrl('not a url', GRAPH)).toBe(false)
  })
})

describe("keeping a copy of the sender's photo", () => {
  let lead: { photo_storage_path: string | null; photo_checked_at: string | null }
  let stored: string[]
  let removed: string[]
  const graph = vi.fn()

  const db = {
    from: () => ({
      select: () => {
        const q: any = { eq: () => q, maybeSingle: async () => ({ data: { ...lead }, error: null }) }
        return q
      },
      update: (values: object) => {
        const q: any = { eq: () => q, then: (ok: (v: unknown) => void) => (Object.assign(lead, values), ok({ error: null })) }
        return q
      },
    }),
    storage: {
      from: () => ({
        upload: async (path: string) => (stored.push(path), { error: null }),
        remove: async (paths: string[]) => (removed.push(...paths), { error: null }),
      }),
    },
  } as any
  const refresh = (token: string | null = 'token') => refreshInstagramPhoto(db, 'acc', 'lead', '42', token)

  beforeEach(() => {
    lead = { photo_storage_path: null, photo_checked_at: null }
    stored = []
    removed = []
    graph.mockReset().mockResolvedValue({ profile_pic: PIC })
    vi.stubGlobal('$fetch', graph)
    vi.stubGlobal('useRuntimeConfig', () => ({ metaGraphBaseUrl: GRAPH }))
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(readFileSync('cypress/fixtures/posture-figure.png')))))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('stores it under the lead, once a month', async () => {
    await refresh()
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatch(/^acc\/leads\/lead\/\d+\.jpg$/)
    expect(lead.photo_storage_path).toBe(stored[0])

    await refresh()
    expect(graph).toHaveBeenCalledTimes(1)
    expect(photoIsDue(lead.photo_checked_at, Date.now() + 31 * DAY)).toBe(true)
  })

  it('replaces the old copy, and drops it when the profile has no photo any more', async () => {
    lead.photo_storage_path = 'acc/leads/lead/1.jpg'
    await refresh()
    expect(removed).toEqual(['acc/leads/lead/1.jpg'])

    const current = lead.photo_storage_path
    lead.photo_checked_at = null
    graph.mockResolvedValue({})
    await refresh()
    expect(lead.photo_storage_path).toBeNull()
    expect(removed).toEqual(['acc/leads/lead/1.jpg', current])
  })

  it('keeps the copy it has when Instagram refuses, and tries again the next day', async () => {
    lead.photo_storage_path = 'acc/leads/lead/1.jpg'
    graph.mockRejectedValue(new Error('no permission'))
    await refresh()
    expect(lead.photo_storage_path).toBe('acc/leads/lead/1.jpg')
    expect(removed).toEqual([])
    expect(photoIsDue(lead.photo_checked_at)).toBe(false)
    expect(photoIsDue(lead.photo_checked_at, Date.now() + DAY + 1000)).toBe(true)
  })

  it('does nothing without a token', async () => {
    await refresh(null)
    expect(graph).not.toHaveBeenCalled()
    expect(lead.photo_checked_at).toBeNull()
  })
})

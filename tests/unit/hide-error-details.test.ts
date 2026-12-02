import { describe, it, expect, beforeAll, vi } from 'vitest'
import { createError, type H3Error } from 'h3'

// server/plugins/hideErrorDetails.ts: an error Nuxt wrapped around something
// thrown during server rendering must not send its message or data to the
// browser (GHSA-96x6-fvhx-49hg), while an error the app raised on purpose
// must keep both. defineNitroPlugin is a Nitro auto-import, so it is stubbed
// to hand back the setup function, which is then given a fake nitroApp.
type ErrorHook = (error: H3Error) => void
let onError: ErrorHook

beforeAll(async () => {
  vi.stubGlobal('defineNitroPlugin', (setup: unknown) => setup)
  const { default: setup } = await import('../../server/plugins/hideErrorDetails')
  ;(setup as (app: unknown) => void)({
    hooks: {
      hook: (name: string, fn: ErrorHook) => {
        if (name === 'error') onError = fn
      },
    },
  })
})

describe('hideErrorDetails', () => {
  it('marks a wrapped failed request unhandled and drops its body', () => {
    // What Nuxt's createError makes of a $fetch failure thrown in a page.
    const fetchError = Object.assign(new Error('[GET] "https://internal.example/x?token=s3cret": 502'), {
      data: { upstream: 'body' },
    })
    const wrapped = createError(fetchError)
    expect(wrapped.unhandled).toBe(false)
    expect(wrapped.data).toEqual({ upstream: 'body' })

    onError(wrapped)

    expect(wrapped.unhandled).toBe(true)
    expect(wrapped.data).toBeUndefined()
    // The server log and Sentry still get the whole story.
    expect(wrapped.message).toContain('token=s3cret')
  })

  it('treats any plain thrown Error the same way', () => {
    const wrapped = createError(new TypeError('connect ECONNREFUSED db.internal:5432'))
    onError(wrapped)
    expect(wrapped.unhandled).toBe(true)
  })

  it('leaves an error raised on purpose alone', () => {
    const deliberate = createError({ statusCode: 404, statusMessage: 'Patient not found', data: { id: 'x' } })
    onError(deliberate)
    expect(deliberate.unhandled).toBe(false)
    expect(deliberate.data).toEqual({ id: 'x' })
    expect(deliberate.statusMessage).toBe('Patient not found')
  })

  it('leaves an http error rethrown as the cause of another alone', () => {
    const inner = createError({ statusCode: 403, statusMessage: 'Forbidden' })
    const outer = createError({ statusCode: 403, statusMessage: 'Forbidden', cause: inner, data: { reason: 'role' } })
    onError(outer)
    expect(outer.unhandled).toBe(false)
    expect(outer.data).toEqual({ reason: 'role' })
  })
})

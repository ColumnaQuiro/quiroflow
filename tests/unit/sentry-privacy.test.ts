import { describe, it, expect } from 'vitest'
import type { ErrorEvent } from '@sentry/core'
import { redactSentryText, scrubBreadcrumb, scrubEvent, scrubUrl } from '../../utils/sentryPrivacy'

// utils/sentryPrivacy.ts: what leaves for Sentry. Which Supabase failures
// are worth an alert is tests/unit/supabase-failures.test.ts.

describe('Sentry privacy', () => {
  it('keeps the path and drops the query', () => {
    expect(scrubUrl('https://x.supabase.co/rest/v1/patients?first_name=ilike.*ana*&select=*')).to.eq('https://x.supabase.co/rest/v1/patients')
    expect(scrubUrl('/patients?search=garcia#top')).to.eq('/patients')
    expect(scrubUrl('/settings/team')).to.eq('/settings/team')
  })

  it('strips bodies, cookies, auth headers and console breadcrumbs from an event', () => {
    const event = {
      type: undefined,
      request: {
        url: 'https://app.quiroflow.com/patients?search=ana',
        query_string: 'search=ana',
        cookies: { 'sb-auth-token': 'secret' },
        data: '{"first_name":"Ana"}',
        headers: { Authorization: 'Bearer secret', 'User-Agent': 'Safari', Referer: 'https://app.quiroflow.com/recalls?tag=x' },
      },
      breadcrumbs: [
        { category: 'console', message: 'patient Ana García' },
        { category: 'fetch', data: { url: 'https://x.supabase.co/rest/v1/patients?phone=eq.600000000', method: 'GET' } },
        { category: 'navigation', data: { from: '/patients?search=ana', to: '/patients/123' } },
      ],
    } as unknown as ErrorEvent

    const out = scrubEvent(event)
    expect(out.request).to.deep.eq({
      url: 'https://app.quiroflow.com/patients',
      headers: { 'User-Agent': 'Safari', Referer: 'https://app.quiroflow.com/recalls' },
    })
    expect(out.breadcrumbs).to.have.length(2)
    expect(out.breadcrumbs![0]!.data!.url).to.eq('https://x.supabase.co/rest/v1/patients')
    expect(out.breadcrumbs![1]!.data).to.deep.eq({ from: '/patients', to: '/patients/123' })
    expect(JSON.stringify(out)).not.to.match(/Ana|600000000|secret/)
  })

  it('drops a console breadcrumb on its own too', () => {
    expect(scrubBreadcrumb({ category: 'console', message: 'x' })).to.eq(null)
    expect(scrubBreadcrumb({ category: 'ui.click', message: 'button.save' })).to.deep.eq({ category: 'ui.click', message: 'button.save' })
  })

  it('replaces ids, emails, phone numbers and tokens in any text', () => {
    expect(redactSentryText('patient 2f1c9a3e-1b2c-4d5e-8f90-1234567890ab not found for ana@example.com, +34 600 123 456')).to.eq('patient :id not found for [email], [number]')
    expect(redactSentryText('bearer eyJhbGciOi.eyJzdWIiOi.sig-part_1')).to.eq('bearer [token]')
    // Dates, times, counts and HTTP statuses stay readable.
    expect(redactSentryText('failed 3 times at 2026-12-20 10:30 (502)')).to.eq('failed 3 times at 2026-12-20 10:30 (502)')
  })

  it('takes patient data out of messages, exceptions, paths, props and extras', () => {
    const id = '2f1c9a3e-1b2c-4d5e-8f90-1234567890ab'
    const event = {
      type: undefined,
      message: `Could not book ${id} for ana@example.com`,
      transaction: `/patients/${id}`,
      exception: { values: [{ type: 'FetchError', value: `[GET] "https://api.quiroflow.com/rest/v1/patients?phone=eq.600123456": 500` }] },
      request: { url: `https://app.quiroflow.com/patients/${id}/notes` },
      contexts: { vue: { componentName: 'PatientCard', propsData: { patient: { first_name: 'Ana' } } } },
      extra: { path: `/rest/v1/patients?id=eq.${id}`, held_back_since_last: 2, row: { first_name: 'Ana' } },
      breadcrumbs: [
        { category: 'ui.click', message: 'div.list > button.call[aria-label="Llamar a Ana García"]' },
        { category: 'navigation', data: { from: `/patients/${id}`, to: '/calendar' } },
      ],
    } as unknown as ErrorEvent

    const out = scrubEvent(event)
    expect(out.message).to.eq('Could not book :id for [email]')
    expect(out.transaction).to.eq('/patients/:id')
    expect(out.exception!.values![0]!.value).to.eq('[GET] "https://api.quiroflow.com/rest/v1/patients 500')
    expect(out.request!.url).to.eq('https://app.quiroflow.com/patients/:id/notes')
    expect(out.contexts!.vue).to.deep.eq({ componentName: 'PatientCard' })
    expect(out.extra).to.deep.eq({ path: '/rest/v1/patients', held_back_since_last: 2 })
    expect(out.breadcrumbs![0]!.message).to.eq('div.list > button.call')
    expect(out.breadcrumbs![1]!.data).to.deep.eq({ from: '/patients/:id', to: '/calendar' })
    expect(JSON.stringify(out)).not.to.match(/Ana|600123456|example\.com|2f1c9a3e/)
  })
})

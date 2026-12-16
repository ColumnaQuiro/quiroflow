import { describe, it, expect } from 'vitest'
import { dataExportBlocked } from '../../utils/billing'

// A free trial cannot take its data out of QuiroFlow (exports, the public
// API, AI assistants), so the trial is not a free migration bridge.
describe('dataExportBlocked', () => {
  it('blocks a free trial, with or without a card on file', () => {
    expect(dataExportBlocked({ status: 'trialing', comped: false, has_stripe_subscription: false })).toBe(true)
    expect(dataExportBlocked({ status: 'trialing', comped: false, has_stripe_subscription: true })).toBe(true)
  })

  it('blocks a trial that ended without paying, so waiting it out is no way round', () => {
    expect(dataExportBlocked({ status: 'locked', comped: false, has_stripe_subscription: false })).toBe(true)
    expect(dataExportBlocked({ status: 'canceled', comped: false, has_stripe_subscription: false })).toBe(true)
  })

  it('lets a paying clinic export, and keeps it after a failed renewal or a cancellation', () => {
    expect(dataExportBlocked({ status: 'active', comped: false, has_stripe_subscription: true })).toBe(false)
    expect(dataExportBlocked({ status: 'past_due', comped: false, has_stripe_subscription: true })).toBe(false)
    expect(dataExportBlocked({ status: 'locked', comped: false, has_stripe_subscription: true })).toBe(false)
    expect(dataExportBlocked({ status: 'canceled', comped: false, has_stripe_subscription: true })).toBe(false)
  })

  it('never blocks a comped account, which carries trialing forever', () => {
    expect(dataExportBlocked({ status: 'trialing', comped: true, has_stripe_subscription: false })).toBe(false)
    expect(dataExportBlocked({ status: 'active', comped: true, has_stripe_subscription: false })).toBe(false)
  })

  it('fails open when there is no subscription row, as the guards do', () => {
    expect(dataExportBlocked(null)).toBe(false)
    expect(dataExportBlocked(undefined)).toBe(false)
  })
})

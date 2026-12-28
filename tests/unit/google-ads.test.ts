import { describe, expect, it } from 'vitest'
import { GOOGLE_ADS_CHANNEL, formatGoogleAdsCustomerId, googleAdsAccounts, googleAdsCustomerId, googleAdsMonth, googleAdsProblem, monthDays } from '../../utils/googleAds'
import { growthChannelOf } from '../../utils/growthDashboard'

const client = (id: string, over: Record<string, unknown> = {}) => ({ customerClient: { id, descriptiveName: `Cuenta ${id}`, currencyCode: 'EUR', status: 'ENABLED', ...over } })

describe('Google Ads', () => {
  it('records spend under the channel its leads are counted in', () => {
    expect(growthChannelOf('Google Ads · cq06-demand-gen')).toBe(GOOGLE_ADS_CHANNEL)
  })

  it('reads an account id however Google writes it, and nothing else', () => {
    expect(googleAdsCustomerId('customers/1234567890')).toBe('1234567890')
    expect(googleAdsCustomerId('123-456-7890')).toBe('1234567890')
    // It goes into a URL, so anything that is not ten digits is refused.
    expect(googleAdsCustomerId('1234567890/../999')).toBeNull()
    expect(googleAdsCustomerId(undefined)).toBeNull()
    expect(formatGoogleAdsCustomerId('1234567890')).toBe('123-456-7890')
  })

  it('offers the accounts that can hold ads, preferring direct access to an agency', () => {
    const accounts = googleAdsAccounts([
      { rootId: '9000000001', rows: [client('9000000001', { manager: true }), client('1111111111'), client('2222222222'), client('3333333333', { status: 'CANCELED' })] },
      { rootId: '1111111111', rows: [client('1111111111')] },
    ])
    expect(accounts.map((a) => [a.customerId, a.loginCustomerId])).toEqual([
      ['1111111111', null],
      ['2222222222', '9000000001'],
    ])
  })

  it('knows the last day of a month', () => {
    expect(monthDays('2026-12')).toEqual({ since: '2026-12-01', until: '2026-12-31' })
    expect(monthDays('2028-02').until).toBe('2028-02-29')
  })

  it('turns micros into cents, and tells no answer from nothing spent', () => {
    expect(googleAdsMonth([{ customer: { currencyCode: 'EUR' }, metrics: { costMicros: '158570000', conversions: 2.5 } }])).toEqual({ amountCents: 15857, conversions: 2.5, currency: 'EUR' })
    expect(googleAdsMonth([{ customer: { currencyCode: 'EUR' }, metrics: {} }])).toEqual({ amountCents: 0, conversions: 0, currency: 'EUR' })
    expect(googleAdsMonth([])).toBeNull()
  })

  it('says which kind of refusal it was', () => {
    const failure = (code: string) => ({ status: 403, data: { error: { message: 'The caller does not have permission', details: [{ errors: [{ errorCode: { authorizationError: code }, message: 'why' }] }] } } })
    expect(googleAdsProblem(failure('CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION'))).toEqual({ problem: 'not_approved', detail: 'why' })
    expect(googleAdsProblem(failure('USER_PERMISSION_DENIED')).problem).toBe('no_access')
    expect(googleAdsProblem({ status: 400, data: { error: 'invalid_grant' } }).problem).toBe('reconnect')
    expect(googleAdsProblem({ status: 429 }).problem).toBe('quota')
    expect(googleAdsProblem(new Error('timeout'))).toEqual({ problem: 'other', detail: 'timeout' })
  })
})

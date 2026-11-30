import { describe, expect, it } from 'vitest'
import { metaSendErrorMessage } from '../../utils/whatsappTemplateSend'

// What an automation's refused WhatsApp send records and reports: Meta's
// category plus the detail saying which parameter (Sentry JAVASCRIPT-NUXT-1D).
describe('metaSendErrorMessage', () => {
  it('joins the category with error_data.details', () => {
    const e = { data: { error: { message: '(#100) Invalid parameter', code: 100, error_data: { details: 'Parameter value is not valid' } } } }
    expect(metaSendErrorMessage(e)).toBe('(#100) Invalid parameter: Parameter value is not valid')
  })

  it('falls back to error_user_msg, then to the category alone', () => {
    expect(metaSendErrorMessage({ data: { error: { message: '(#100) Invalid parameter', error_user_msg: 'The button URL is not valid.' } } })).toBe('(#100) Invalid parameter: The button URL is not valid.')
    expect(metaSendErrorMessage({ data: { error: { message: '(#100) Invalid parameter' } } })).toBe('(#100) Invalid parameter')
  })

  it('a network failure keeps its own message', () => {
    expect(metaSendErrorMessage(new Error('fetch failed'))).toBe('fetch failed')
    expect(metaSendErrorMessage(undefined)).toBe('Unknown error')
  })
})

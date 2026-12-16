import { describe, it, expect } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'
import { aiDraftRetryable, aiDraftServerMessage, aiDraftTimedOut } from '../../utils/aiDraftFailure'
import { modelTimedOut } from '../../utils/modelFailure'

// On 16 Dec 2026 a clinic pasting a 105-question form got Netlify's 504 five
// times and was told "Could not draft the form. Try again." each time. These
// pin that a request that ran out of time is told apart from one the route
// refused, as $fetch reports them.

const fetchError = (status: number | null, data?: unknown) => ({ statusCode: status ?? undefined, status: status ?? undefined, data })

describe('reading a failed AI draft request', () => {
  it('names the proxy\'s 504, which has an HTML page for a body', () => {
    const err = fetchError(504, '<html>Gateway Timeout</html>')
    expect(aiDraftTimedOut(err)).to.equal(true)
    expect(aiDraftServerMessage(err)).to.equal(null)
  })

  it('names the route\'s own 504 the same way', () => {
    expect(aiDraftTimedOut(fetchError(504, { statusCode: 504, statusMessage: 'Drafting the form took too long' }))).to.equal(true)
  })

  it('reads a 502 with nothing from the route as the platform stopping the function', () => {
    expect(aiDraftTimedOut(fetchError(502))).to.equal(true)
  })

  it('keeps what the route said when it said something', () => {
    const err = fetchError(502, { statusCode: 502, statusMessage: "QuiroFlow's AI account has run out of credit" })
    expect(aiDraftTimedOut(err)).to.equal(false)
    expect(aiDraftServerMessage(err)).to.contain('run out of credit')
    expect(aiDraftRetryable(err)).to.equal(false)
  })

  it('retries a timeout or a dropped connection, never a refusal', () => {
    expect(aiDraftRetryable(fetchError(504))).to.equal(true)
    expect(aiDraftRetryable(new TypeError('Failed to fetch'))).to.equal(true)
    expect(aiDraftRetryable(fetchError(400, { statusMessage: 'That description is too long' }))).to.equal(false)
    expect(aiDraftRetryable(fetchError(422, { statusMessage: 'too long' }))).to.equal(false)
  })

  it('tells a model timeout from any other failure on the server', () => {
    expect(modelTimedOut(new Anthropic.APIConnectionTimeoutError())).to.equal(true)
    expect(modelTimedOut(new Anthropic.APIConnectionError({ message: 'reset' }))).to.equal(false)
  })
})

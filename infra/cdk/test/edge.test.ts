import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bookingLanguageFromAcceptLanguage } from '../../../utils/bookingLanguage'
import { BOOKING_FUNCTION, VIEWER_HOST_FUNCTION } from '../lib/cloudfront-functions'

type Headers = Record<string, { value: string }>

/** Runs a CloudFront Function's source the way CloudFront calls it. */
function run(source: string, headers: Headers): Headers {
  const handler = new Function(`${source}\nreturn handler;`)() as (event: unknown) => { headers: Headers }
  return handler({ request: { method: 'GET', uri: '/book/x', headers } }).headers
}

test('the viewer Host reaches the origin as x-viewer-host', () => {
  const out = run(VIEWER_HOST_FUNCTION, { host: { value: 'clinica.quiroflow.com' } })
  assert.equal(out['x-viewer-host']?.value, 'clinica.quiroflow.com')
  assert.equal(out.host?.value, 'clinica.quiroflow.com')
})

test('the booking function picks the same language as the booking page', () => {
  // The page and the cache must agree on which visitors share a copy:
  // whatever the app's rule says, the edge has to say too.
  const headers = [
    undefined,
    '',
    'de-DE,de;q=0.9',
    'en-GB,en;q=0.9,es;q=0.8',
    'es-ES,es;q=0.9,en;q=0.8',
    'fr-FR',
    'de;q=1, fr;q=0.5, en;q=0.5',
    'en;q=0, es;q=0.1',
    'en;q=0.4, fr;q=0.6',
    'EN-us',
    'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
    'es_ES',
    'en;q=, fr',
    '*',
  ]
  for (const header of headers) {
    const out = run(BOOKING_FUNCTION, {
      host: { value: 'app.quiroflow.com' },
      ...(header === undefined ? {} : { 'accept-language': { value: header } }),
    })
    assert.equal(out['accept-language']?.value, bookingLanguageFromAcceptLanguage(header), `Accept-Language: ${header}`)
    assert.equal(out['x-viewer-host']?.value, 'app.quiroflow.com')
  }
})

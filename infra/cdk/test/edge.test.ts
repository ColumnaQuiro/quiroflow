import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { bookingLanguageFromAcceptLanguage } from '../../../utils/bookingLanguage'
import { BOOKING_FUNCTION, VIEWER_HOST_FUNCTION } from '../lib/cloudfront-functions'

type Headers = Record<string, { value: string }>

const IMPORT = "import cf from 'cloudfront';"

/** Runs a CloudFront Function's source the way CloudFront calls it. */
function call(source: string, headers: Headers, uri: string, logCustomData: (path: string) => void) {
  assert.ok(source.startsWith(IMPORT), 'an import has to come first')
  const handler = new Function('cf', `${source.replace(IMPORT, '')}\nreturn handler;`)({ logCustomData }) as (event: unknown) => { headers: Headers, uri: string }
  return handler({ request: { method: 'GET', uri, headers } })
}

const run = (source: string, headers: Headers) => call(source, headers, '/book/x', () => {}).headers

/** The path the access log keeps for a request. */
function logged(uri: string, source = VIEWER_HOST_FUNCTION): string {
  const paths: string[] = []
  const request = call(source, { host: { value: 'app.quiroflow.com' } }, uri, (path) => paths.push(path))
  assert.equal(request.uri, uri, 'the request itself is never changed')
  assert.equal(paths.length, 1)
  return paths[0]!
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

const ID = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b'

test('the access log keeps ordinary paths, record ids included', () => {
  for (const path of ['/', '/calendar', `/patients/${ID}`, '/rest/v1/patients', '/auth/v1/token', '/api/public/v1/appointments', '/.env', '/wp-login.php']) {
    assert.equal(logged(path), path)
  }
  assert.equal(logged('/book/clinica-demo', BOOKING_FUNCTION), '/book/clinica-demo')
})

test('the access log never keeps a file name', () => {
  assert.equal(logged(`/storage/v1/object/sign/patient-files/${ID}/${ID}/informe-ana.pdf`), '/storage/v1/object/sign/patient-files/*')
  assert.equal(logged('/storage/v1/object/patient-files/ana/informe.pdf'), '/storage/v1/object/patient-files/*')
  assert.equal(logged('//Storage/v1/object/patient-files/ana.pdf'), '/Storage/v1/object/patient-files/*')
  assert.equal(logged('/storage/v1/upload/resumable/cGF0aWVudC1maWxlcy9hbmEucGRm'), '/storage/v1/upload/resumable/*')
})

test('the access log hides names, addresses and keys anywhere in a path', () => {
  assert.equal(logged('/x/Ana%20P%C3%A9rez/more'), '/x/*')
  assert.equal(logged('/%64oc/secret'), '/*')
  assert.equal(logged('/x/ana@example.com/more'), '/x/*/more')
  assert.equal(logged(`/x/${'0123456789abcdef'.repeat(2)}`), '/x/*')
  assert.ok(logged(`/${'a/'.repeat(500)}`).length <= 240)
})

test('the code of every private link the app has is hidden', () => {
  const root = join(__dirname, '..', '..', '..')
  const routes = ['pages', 'server/api', 'server/routes'].flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\[[^\]]*(token|code)\]/i.test(file))
      .map((file) => `${dir === 'server/api' ? '/api' : ''}/${file.replace(/(\.(get|post|put|patch|delete))?\.(vue|ts)$/, '')}`))
  assert.ok(routes.length > 10, 'the routes were not found')
  for (const route of routes) {
    // A UUID and a short code: neither looks like a key by itself.
    for (const code of [ID, 'k7Qm2x']) {
      const uri = route.replace(/\[[^\]]*(token|code)\]/i, code)
      for (const variant of [uri, uri.toUpperCase()]) {
        assert.ok(!logged(variant).toLowerCase().includes(code.toLowerCase()), `${route} is missing from PRIVATE_LINKS`)
      }
    }
  }
})

test('a failure to log never costs the request', () => {
  const request = call(VIEWER_HOST_FUNCTION, { host: { value: 'app.quiroflow.com' } }, '/calendar', () => { throw new Error('no') })
  assert.equal(request.headers['x-viewer-host']?.value, 'app.quiroflow.com')
})

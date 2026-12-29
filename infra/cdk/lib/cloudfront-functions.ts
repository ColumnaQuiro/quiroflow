// CloudFront Functions (viewer request), as source strings. CloudFront
// Functions run a restricted JavaScript (cloudfront-js-2.0), so these are
// written for it rather than compiled; test/edge.test.ts runs them in Node.

/**
 * First segments of the routes whose next segment IS the permission to open
 * them: a private link sent to a patient. test/edge.test.ts fails when
 * pages/ or server/api gains a [token] or [code] route that is not here.
 */
const PRIVATE_LINKS = [
  'aprende', 'check-in', 'doc', 'photo-upload', 'unsubscribe', 'v', 'valorar', 'waitlist',
  'api/check-in-portal', 'api/learn/link', 'api/pay', 'api/photo-upload', 'api/r', 'api/satisfaction',
  'api/unsubscribe', 'api/video-call', 'api/waitlist',
]

/**
 * Shared by both functions: the path for the access log (config.ts,
 * ACCESS_LOGS), with '*' where it could name a person or open something.
 * - A file in Storage keeps its bucket only: patients' files are named after
 *   them.
 * - The code of a private link.
 * - Anything percent-encoded (and what follows it), an address, or a long
 *   string that looks like a key. Record ids (UUIDs) stay: they say what was
 *   asked for and open nothing on their own.
 * Logging must never cost a request, hence the try.
 */
const LOG_PATH = `import cf from 'cloudfront';
var PRIVATE_LINKS = ${JSON.stringify(PRIVATE_LINKS)};
var STORAGE_WORDS = ['object', 'sign', 'public', 'authenticated', 'list', 'info', 'upload', 'resumable', 'render', 'image', 'bucket'];
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function safePath(uri) {
  var parts = uri.split('/').filter(function (part) { return part !== ''; });
  var storage = (parts[0] || '').toLowerCase() === 'storage';
  var out = [];
  for (var i = 0; i < parts.length; i++) {
    var part = parts[i];
    if (part.indexOf('%') !== -1) { out.push('*'); break; }
    if (storage && i > 1 && STORAGE_WORDS.indexOf(part) === -1) {
      out.push(/^[a-z-]{1,30}$/.test(part) ? part : '*');
      if (i < parts.length - 1) out.push('*');
      break;
    }
    var before = parts.slice(0, i).join('/').toLowerCase();
    var key = part.length > 64 || (part.length >= 20 && /[0-9]/.test(part) && !UUID.test(part));
    out.push(PRIVATE_LINKS.indexOf(before) !== -1 || part.indexOf('@') !== -1 || key ? '*' : part);
  }
  return ('/' + out.join('/')).slice(0, 240);
}
function logPath(uri) {
  try { cf.logCustomData(safePath(uri)); } catch (e) { /* the request goes on */ }
}`

/** Shared by both functions: the name the person typed, for the origin. */
const VIEWER_HOST = `
function setViewerHost(headers) {
  headers['x-viewer-host'] = { value: headers.host ? headers.host.value : '' };
}`

/**
 * Every request except /_nuxt: CloudFront has to send the origin's own name
 * as Host (it validates the origin's certificate against it), so the viewer's
 * Host travels as x-viewer-host and Caddy puts it back as Host.
 */
export const VIEWER_HOST_FUNCTION = `${LOG_PATH}
${VIEWER_HOST}
function handler(event) {
  logPath(event.request.uri);
  setViewerHost(event.request.headers);
  return event.request;
}`

/**
 * /book/*: as above, plus Accept-Language reduced to es | en | fr, so the
 * cache keeps three copies of a booking page instead of one per browser.
 * The same rule as bookingLanguageFromAcceptLanguage in
 * utils/bookingLanguage.ts (the spoken language with the highest q, the
 * earliest among equals, Spanish when none); the test runs both on the same
 * headers, because the page and the cache have to agree on who shares a copy.
 */
export const BOOKING_FUNCTION = `${LOG_PATH}
${VIEWER_HOST}
function bookingLanguage(header) {
  var best = null;
  var bestQ = 0;
  var parts = header.split(',');
  for (var i = 0; i < parts.length; i++) {
    var bits = parts[i].trim().split(';');
    var primary = bits[0].trim().toLowerCase().split(/[-_]/)[0];
    if (primary !== 'es' && primary !== 'en' && primary !== 'fr') continue;
    var q = 1;
    for (var j = 1; j < bits.length; j++) {
      var param = bits[j].trim();
      if (param.toLowerCase().indexOf('q=') === 0) { q = Number(param.slice(2)); break; }
    }
    if (!(q > 0)) continue;
    if (best === null || q > bestQ) { best = primary; bestQ = q; }
  }
  return best === null ? 'es' : best;
}
function handler(event) {
  var headers = event.request.headers;
  logPath(event.request.uri);
  setViewerHost(headers);
  headers['accept-language'] = { value: bookingLanguage(headers['accept-language'] ? headers['accept-language'].value : '') };
  return event.request;
}`

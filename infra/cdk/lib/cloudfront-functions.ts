// CloudFront Functions (viewer request), as source strings. CloudFront
// Functions run a restricted JavaScript (cloudfront-js-2.0), so these are
// written for it rather than compiled; test/edge.test.ts runs them in Node.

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
export const VIEWER_HOST_FUNCTION = `${VIEWER_HOST}
function handler(event) {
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
export const BOOKING_FUNCTION = `${VIEWER_HOST}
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
  setViewerHost(headers);
  headers['accept-language'] = { value: bookingLanguage(headers['accept-language'] ? headers['accept-language'].value : '') };
  return event.request;
}`

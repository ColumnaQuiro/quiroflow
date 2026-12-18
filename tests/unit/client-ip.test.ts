import { describe, expect, it } from 'vitest'
import { clientIp, isLoopback, isPublicAddress, parseProxyList, resolveClientIp } from '../../server/utils/clientIp'

// The public rate limiter keys on the client address, so which header names
// it decides whether a visitor can dodge the limit by spoofing one, and
// whether every visitor ends up sharing one proxy's window.
function eventWith(headers: Record<string, string>, remoteAddress?: string) {
  return {
    node: { req: { headers, socket: remoteAddress ? { remoteAddress } : undefined } },
  } as any
}

function resolve(headers: Record<string, string>, remoteAddress: string | undefined, options = {}) {
  return resolveClientIp({ header: (name) => headers[name], remoteAddress }, options)
}

const NETLIFY = { trustedHeader: 'x-nf-client-connection-ip' }

describe('clientIp on Netlify', () => {
  it('trusts the address Netlify attaches to the connection first', () => {
    expect(clientIp(eventWith({ 'x-nf-client-connection-ip': '203.0.113.9', 'x-forwarded-for': '198.51.100.1, 10.0.0.1' }), NETLIFY)).to.equal('203.0.113.9')
  })

  it('falls back to the forwarded chain when the header is missing', () => {
    expect(clientIp(eventWith({ 'x-forwarded-for': '198.51.100.1' }, '10.0.0.5'), NETLIFY)).to.equal('198.51.100.1')
  })
})

describe('clientIp behind our own proxies (CloudFront -> Caddy -> Node)', () => {
  it('ignores Netlify\'s header when the build is not for Netlify: a client could send it', () => {
    expect(clientIp(eventWith({ 'x-nf-client-connection-ip': '1.1.1.1', 'x-forwarded-for': '203.0.113.9' }, '172.18.0.2'))).to.equal('203.0.113.9')
  })

  it('takes the address Caddy forwards', () => {
    expect(resolve({ 'x-forwarded-for': '203.0.113.9' }, '172.18.0.2')).to.equal('203.0.113.9')
  })

  it('reads the chain from the right, so a forged first entry is never reached', () => {
    expect(resolve({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9' }, '172.18.0.2')).to.equal('203.0.113.9')
  })

  it('skips the configured public proxies as well as the private ones', () => {
    // CloudFront's edge as the rightmost hop, when Caddy appends rather than resolving the client.
    const options = { trustedProxies: parseProxyList('130.176.0.0/16, 2600:9000::/28') }
    expect(resolve({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9, 130.176.12.34' }, '172.18.0.2', options)).to.equal('203.0.113.9')
    expect(resolve({ 'x-forwarded-for': '2001:db8::7, 2600:9000:1234::1' }, '::1', options)).to.equal('2001:db8::7')
    // Without them, CloudFront's address would be taken for the visitor's.
    expect(resolve({ 'x-forwarded-for': '203.0.113.9, 130.176.12.34' }, '172.18.0.2')).to.equal('130.176.12.34')
  })

  it('does not read X-Forwarded-For from a peer that is not one of ours', () => {
    expect(resolve({ 'x-forwarded-for': '6.6.6.6' }, '198.51.100.20')).to.equal('198.51.100.20')
  })

  it('strips ports, brackets and zones, and reads IPv4-mapped sockets as IPv4', () => {
    expect(resolve({ 'x-forwarded-for': '203.0.113.9:51234' }, '::ffff:127.0.0.1')).to.equal('203.0.113.9')
    expect(resolve({ 'x-forwarded-for': '[2001:db8::1]:443' }, 'fe80::1%eth0')).to.equal('2001:db8::1')
  })

  it('names the proxy when nothing in front passed the client on', () => {
    expect(resolve({}, '172.18.0.2')).to.equal('172.18.0.2')
    expect(isPublicAddress('172.18.0.2')).to.equal(false)
  })
})

describe('clientIp without a proxy (dev, the e2e suite)', () => {
  it('is the socket, and loopback', () => {
    const ip = clientIp(eventWith({}, '::1'))
    expect(ip).to.equal('::1')
    expect(isLoopback(ip)).to.equal(true)
  })

  it('names the unknown, and does not believe X-Forwarded-For with no socket to vouch for it', () => {
    expect(clientIp(eventWith({}))).to.equal('unknown')
    expect(clientIp(eventWith({ 'x-forwarded-for': '198.51.100.1' }))).to.equal('unknown')
    expect(isLoopback('unknown')).to.equal(true)
  })
})

describe('isPublicAddress', () => {
  it('is true only for an address a visitor could have', () => {
    for (const ip of ['203.0.113.9', '8.8.8.8', '2001:db8::1', '2a02:9130::5']) expect(isPublicAddress(ip), ip).to.equal(true)
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.31.255.255', '192.168.1.1', '169.254.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', 'unknown', '', 'not-an-ip', '256.1.1.1']) {
      expect(isPublicAddress(ip), ip).to.equal(false)
    }
    // 172.32 is outside 172.16.0.0/12.
    expect(isPublicAddress('172.32.0.1')).to.equal(true)
  })
})

describe('parseProxyList', () => {
  it('splits on commas and whitespace and drops blanks', () => {
    expect(parseProxyList(' 10.0.0.0/8,  130.176.0.0/16\n2600:9000::/28 ,')).to.deep.equal(['10.0.0.0/8', '130.176.0.0/16', '2600:9000::/28'])
    expect(parseProxyList(undefined)).to.deep.equal([])
  })
})

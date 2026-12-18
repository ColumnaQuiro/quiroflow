import { getHeader } from 'h3'
import type { H3Event } from 'h3'

// On its own, with nothing from Nuxt in it, so the unit tests can load it.
// The caller passes the configuration (clientIpOptions in publicRateLimit.ts).
//
// Which address a request came from depends on what is in front of the
// server, and a wrong answer is worse than none: the public rate limiter keys
// on it, so a header the client can write lets a visitor dodge the limit, and
// a proxy's own address puts every visitor in one shared window.
//
// - Netlify attaches the address it saw, `x-nf-client-connection-ip`, and a
//   client cannot supply it there. Anywhere else a client CAN, so the header
//   is only believed when the build is for Netlify (`trustedHeader`).
// - Behind our own proxies (CloudFront -> Caddy -> Node on AWS) the address
//   is in X-Forwarded-For, which each proxy appends to. Only the entries our
//   proxies wrote are trustworthy, so the chain is read from the right --
//   the socket's own peer first -- skipping every address that is one of our
//   proxies. The first one that is not is the client. A forged entry the
//   client put at the start is never reached.

export interface ClientIpOptions {
  /**
   * A header the edge sets from the connection itself, which a client cannot
   * supply through it. Netlify: `x-nf-client-connection-ip`. Empty: none.
   */
  trustedHeader?: string
  /**
   * Proxies whose X-Forwarded-For entries are believed, as addresses or CIDR
   * ranges, on top of loopback and the private ranges (where Caddy and the
   * container network sit).
   */
  trustedProxies?: readonly string[]
}

/** The address the request came from. */
export function clientIp(event: H3Event, options: ClientIpOptions = {}): string {
  return resolveClientIp(
    {
      header: (name) => getHeader(event, name),
      remoteAddress: event.node.req.socket?.remoteAddress,
    },
    options,
  )
}

export interface ClientIpRequest {
  header: (name: string) => string | undefined
  remoteAddress?: string
}

export function resolveClientIp(request: ClientIpRequest, options: ClientIpOptions = {}): string {
  if (options.trustedHeader) {
    const edge = stripPort(request.header(options.trustedHeader)?.split(',')[0] ?? '')
    if (edge) return edge
  }

  // Without a socket there is nothing to say whether X-Forwarded-For came
  // from one of our proxies or from the client, so it is not read at all.
  const remote = stripPort(request.remoteAddress ?? '')
  if (!remote) return 'unknown'

  const forwarded = (request.header('x-forwarded-for') ?? '')
    .split(',')
    .map(stripPort)
    .filter((entry) => entry.length > 0)
  const chain = [...forwarded, remote]
  const extra = parseRanges(options.trustedProxies ?? [])
  for (let i = chain.length - 1; i >= 0; i--) {
    if (!isTrustedProxy(chain[i], extra)) return chain[i]
  }
  // Every address is one of ours: nothing in front added the client.
  return chain[0]
}

/** Splits a comma- or space-separated list, as NUXT_TRUSTED_PROXIES is written. */
export function parseProxyList(value: string | undefined | null): string[] {
  return (value ?? '').split(/[\s,]+/).map((v) => v.trim()).filter(Boolean)
}

export function isLoopback(ip: string): boolean {
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip === 'unknown'
}

/**
 * Whether the address is one a visitor on the internet could have: not
 * loopback, private, link-local or unparseable. One that is not means the
 * proxies in front did not pass the client on.
 */
export function isPublicAddress(ip: string): boolean {
  const parsed = parseIp(ip)
  if (!parsed) return false
  return !DEFAULT_TRUSTED.some((range) => inRange(parsed, range))
}

// -- addresses ---------------------------------------------------------------

interface ParsedIp {
  version: 4 | 6
  value: bigint
}

interface IpRange {
  version: 4 | 6
  base: bigint
  bits: number
}

function isTrustedProxy(ip: string, extra: IpRange[]): boolean {
  const parsed = parseIp(ip)
  if (!parsed) return false
  return DEFAULT_TRUSTED.some((range) => inRange(parsed, range)) || extra.some((range) => inRange(parsed, range))
}

function inRange(ip: ParsedIp, range: IpRange): boolean {
  if (ip.version !== range.version) return false
  const shift = BigInt((ip.version === 4 ? 32 : 128) - range.bits)
  return ip.value >> shift === range.base >> shift
}

function parseRanges(list: readonly string[]): IpRange[] {
  const ranges: IpRange[] = []
  for (const entry of list) {
    const [address, prefix] = entry.trim().split('/')
    const parsed = parseIp(address)
    if (!parsed) continue
    const width = parsed.version === 4 ? 32 : 128
    const bits = prefix === undefined ? width : Number(prefix)
    if (!Number.isInteger(bits) || bits < 0 || bits > width) continue
    ranges.push({ version: parsed.version, base: parsed.value, bits })
  }
  return ranges
}

/** "1.2.3.4:5678" -> "1.2.3.4", "[2001:db8::1]:443" -> "2001:db8::1", "fe80::1%eth0" -> "fe80::1". */
function stripPort(raw: string): string {
  let value = raw.trim()
  if (value.startsWith('[')) {
    const end = value.indexOf(']')
    if (end > 0) value = value.slice(1, end)
  } else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(value)) {
    value = value.slice(0, value.lastIndexOf(':'))
  }
  const zone = value.indexOf('%')
  return zone >= 0 ? value.slice(0, zone) : value
}

function parseIp(raw: string): ParsedIp | null {
  const ip = stripPort(raw).toLowerCase()
  const v4 = parseIpv4(ip)
  if (v4 !== null) return { version: 4, value: v4 }
  const v6 = parseIpv6(ip)
  if (v6 === null) return null
  // ::ffff:1.2.3.4 is an IPv4 address as an IPv6 socket reports it.
  if (v6 >> 32n === 0xffffn) return { version: 4, value: v6 & 0xffffffffn }
  return { version: 6, value: v6 }
}

function parseIpv4(ip: string): bigint | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let value = 0n
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return null
    value = (value << 8n) | BigInt(Number(part))
  }
  return value
}

function parseIpv6(ip: string): bigint | null {
  if (!ip.includes(':')) return null
  const halves = ip.split('::')
  if (halves.length > 2) return null
  const head = ipv6Groups(halves[0])
  const tail = halves.length === 2 ? ipv6Groups(halves[1]) : []
  if (!head || !tail) return null
  let groups = head
  if (halves.length === 2) {
    const missing = 8 - head.length - tail.length
    if (missing < 1) return null
    groups = [...head, ...Array<string>(missing).fill('0'), ...tail]
  }
  if (groups.length !== 8) return null
  let value = 0n
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null
    value = (value << 16n) | BigInt(parseInt(group, 16))
  }
  return value
}

/** The colon-separated groups of half an IPv6 address; a trailing dotted quad is two groups. */
function ipv6Groups(part: string): string[] | null {
  if (!part) return []
  const groups = part.split(':')
  const last = groups[groups.length - 1]
  if (last.includes('.')) {
    const v4 = parseIpv4(last)
    if (v4 === null) return null
    groups.splice(groups.length - 1, 1, (v4 >> 16n).toString(16), (v4 & 0xffffn).toString(16))
  }
  return groups
}

const DEFAULT_TRUSTED: IpRange[] = parseRanges([
  '127.0.0.0/8',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '169.254.0.0/16',
  '100.64.0.0/10',
  '::1/128',
  'fc00::/7',
  'fe80::/10',
])

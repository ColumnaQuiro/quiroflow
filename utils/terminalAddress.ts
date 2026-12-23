// Countries where Stripe refuses a Terminal Location without address[state]
// (docs.stripe.com/terminal/fleet/locations-and-zones, checked 23 Dec 2026):
// the state in the US, the province in Spain and Italy. Asked for in
// Settings > Payments › Tap to Pay and checked again by
// server/api/terminal/location.post.ts.
const NEEDS_STATE = new Set(['AU', 'CA', 'ES', 'HK', 'IT', 'JP', 'MX', 'US'])

export function terminalAddressNeedsState(country: string | null | undefined): boolean {
  return NEEDS_STATE.has((country ?? '').toUpperCase())
}

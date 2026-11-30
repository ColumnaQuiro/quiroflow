/**
 * The online booking page's link parameters: which clinics, practitioners and
 * services a link (or an embed on a clinic's website) offers.
 *
 *   /book/<slug>?practitioner=<id>                 one practitioner's page
 *   /book/<slug>?type=<id>                         one service, e.g. a first visit
 *   /book/<slug>?practitioner=<id>,<id>&type=<id>  any mix of the three
 *   /book/<slug>?clinic=<id>                       one location of several
 *
 * The same idea as PracticeHub's per-practitioner and per-service booking
 * links, which is what clinics moving from it already have on their sites: a
 * widget on each practitioner's bio, a "book a first visit" button that goes
 * straight to that service.
 *
 * Ids, not names or slugs: a clinic renames a service ("Primera visita" ->
 * "Primera consulta") or a practitioner marries, and a link on a website
 * nobody remembers editing must keep working. Several ids are comma-separated
 * (or the parameter repeated). `type` and `practitioner` with one id each are
 * what the page has accepted since the first embeds, so every link already out
 * there means what it did.
 *
 * Nothing here is a permission: it narrows what the page offers, and the
 * booking itself is checked by create_public_booking as always. So an id the
 * page does not know -- a practitioner who left, a service no longer offered
 * online, a typo -- is dropped, and a parameter left with none is ignored, as
 * if the link had not had it. A stale link shows the clinic's whole page
 * rather than an error.
 */

import type { BookingLanguage } from '~/utils/bookingLanguage'

export const BOOKING_LINK_PARAMS = { clinics: 'clinic', practitioners: 'practitioner', types: 'type' } as const

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

type QueryValue = string | null | undefined | (string | null)[]

/** The ids a query parameter names: comma-separated, repeated, or both. Anything not an id is dropped. */
export function bookingLinkIds(value: QueryValue): string[] {
  const raw = Array.isArray(value) ? value : [value]
  const ids: string[] = []
  for (const part of raw) {
    if (typeof part !== 'string') continue
    for (const piece of part.split(',')) {
      const id = piece.trim().toLowerCase()
      if (UUID.test(id) && !ids.includes(id)) ids.push(id)
    }
  }
  return ids
}

/**
 * The items a link names, in the page's own order -- or null when the link
 * names none of them, which means "no filter", not "nothing".
 */
export function bookingLinkPick<T extends { id: string }>(items: T[], ids: string[]): T[] | null {
  if (ids.length === 0) return null
  const picked = items.filter((item) => ids.includes(item.id.toLowerCase()))
  return picked.length > 0 ? picked : null
}

/**
 * Narrows a list by a second condition unless that would leave nothing, in
 * which case the list stands as it was. Used where one parameter narrows what
 * another offers (a practitioner link shows the services they do), so that a
 * combination with no overlap degrades to the wider page instead of an empty one.
 */
export function narrowUnlessEmpty<T>(items: T[], keep: (item: T) => boolean): T[] {
  const narrowed = items.filter(keep)
  return narrowed.length > 0 ? narrowed : items
}

/**
 * Where a link is going to be put, which becomes its utm_source/utm_medium so
 * the bookings it brings say where they came from (booking_attribution, then
 * the lead's channel in Growth: 20260928160512_leads_from_attributed_bookings).
 *
 * The mediums matter as much as the sources. That migration counts a Google or
 * Meta spelling as "Google Ads"/"Meta Ads" when the medium is a paid one OR
 * MISSING -- so an Instagram bio link without a medium would be reported as an
 * ad. Every preset therefore carries an organic medium.
 *
 * The sources are spelled to land in the rows Growth already has: a
 * lowercase source is capitalised there (instagram -> "Instagram", the row
 * Instagram DM leads make), one with its own casing is kept as written
 * ("WhatsApp", as WhatsApp leads are named; "Google Maps", which must not
 * become plain "Google").
 */
export const BOOKING_LINK_CHANNELS = {
  google_maps: { source: 'Google Maps', medium: 'organic' },
  instagram: { source: 'instagram', medium: 'social' },
  facebook: { source: 'facebook', medium: 'social' },
  web: { source: 'web', medium: 'referral' },
  whatsapp: { source: 'WhatsApp', medium: 'messaging' },
  email: { source: 'email', medium: 'email' },
} as const

/** A preset, or 'other' with a source the clinic types. */
export type BookingLinkChannel = keyof typeof BOOKING_LINK_CHANNELS | 'other'

/** Medium for a source the clinic typed itself: not a paid one, for the same reason as above. */
export const BOOKING_LINK_OTHER_MEDIUM = 'referral'

export interface BookingLinkOptions {
  clinics?: string[]
  practitioners?: string[]
  types?: string[]
  /** Where the link goes; null or absent for no campaign parameters. */
  channel?: BookingLinkChannel | null
  /** The source when channel is 'other'. */
  otherSource?: string
  /** utm_campaign, as typed ("navidad", "flyer-gimnasio"). */
  campaign?: string
  /** The page's language (?lang=); absent for the visitor's own. */
  lang?: BookingLanguage | null
}

/** The query string for a booking link, '' for the whole page. Ids keep the order given. */
export function bookingLinkQuery(options: BookingLinkOptions): string {
  const parts: string[] = []
  for (const key of ['clinics', 'practitioners', 'types'] as const) {
    const ids = options[key] ?? []
    // Commas left as they are: they are legal in a query string and the link
    // stays readable when a clinic pastes it somewhere.
    if (ids.length) parts.push(`${BOOKING_LINK_PARAMS[key]}=${ids.map(encodeURIComponent).join(',')}`)
  }
  if (options.lang) parts.push(`lang=${options.lang}`)
  const utm = bookingLinkUtm(options)
  if (utm.source) parts.push(`utm_source=${encodeURIComponent(utm.source)}`, `utm_medium=${encodeURIComponent(utm.medium)}`)
  if (utm.campaign) parts.push(`utm_campaign=${encodeURIComponent(utm.campaign)}`)
  return parts.length ? `?${parts.join('&')}` : ''
}

/** The campaign parameters a choice of channel and campaign comes to; '' for none. */
export function bookingLinkUtm(options: Pick<BookingLinkOptions, 'channel' | 'otherSource' | 'campaign'>): { source: string; medium: string; campaign: string } {
  const campaign = (options.campaign ?? '').trim()
  if (!options.channel) return { source: '', medium: '', campaign }
  if (options.channel === 'other') {
    // A middle dot would cut the Growth channel short (channelOf splits on it).
    const source = (options.otherSource ?? '').trim().replace(/·/g, '-')
    return { source, medium: source ? BOOKING_LINK_OTHER_MEDIUM : '', campaign }
  }
  const preset = BOOKING_LINK_CHANNELS[options.channel]
  return { source: preset.source, medium: preset.medium, campaign }
}

/**
 * The booking page's own address: the clinic's subdomain where the app has a
 * domain (<slug>.app.quiroflow.com), /book/<slug> on this origin otherwise
 * (local development). `loc` is window.location, passed in so this runs in
 * tests.
 */
export function bookingPageUrl(slug: string, appDomain: string | null | undefined, loc: { protocol: string; port: string; origin: string }): string {
  if (!appDomain) return `${loc.origin}/book/${slug}`
  const port = loc.port ? `:${loc.port}` : ''
  return `${loc.protocol}//${slug}.${appDomain}${port}/`
}

/**
 * What a clinic pastes into its own website to embed the booking widget,
 * offering what the filters say (public/embed.js reads the data-* attributes
 * as the link's parameters).
 *
 * The script tag is the part that is easy to leave out and expensive to
 * leave out. The widget reads gclid/utm_* from its own query string, and an
 * iframe src does not inherit the page's -- so an embed without embed.js
 * records every booking as though it arrived from nowhere, including the ones
 * an ad was paid for. That was true of our own site for a week: 7 bookings,
 * none carrying a campaign, against 48 paid clicks to the page in the same
 * window. Handing over a snippet that already has it is the only version of
 * this a clinic cannot get wrong.
 *
 * `origin` is the one the clinic is looking at rather than a constant, so the
 * snippet is right in development and on any future domain.
 */
export function bookingEmbedSnippet(origin: string, slug: string, filters: { clinics?: string[]; practitioners?: string[]; types?: string[] } = {}): string {
  let attrs = `data-quiroflow-booking data-slug="${slug}"`
  for (const key of ['clinics', 'practitioners', 'types'] as const) {
    const ids = filters[key] ?? []
    if (ids.length) attrs += ` data-${BOOKING_LINK_PARAMS[key]}="${ids.join(',')}"`
  }
  return `<div ${attrs}></div>\n<script src="${origin}/embed.js" async></script>`
}

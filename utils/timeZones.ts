// Time zones for a clinic, which can be anywhere: the list is every IANA zone
// the browser knows, with the ones Spanish-speaking clinics use most first.

import type { UiLanguage } from './uiLanguage'

export interface ZoneOption {
  id: string
  city: string
  region: string
}

export const FREQUENT_ZONES: ZoneOption[] = [
  { id: 'Europe/Madrid', city: 'Madrid', region: 'Península y Baleares' },
  { id: 'Atlantic/Canary', city: 'Canarias', region: 'España' },
  { id: 'Europe/Lisbon', city: 'Lisboa', region: 'Portugal' },
  { id: 'Europe/London', city: 'Londres', region: 'Reino Unido' },
  { id: 'America/Mexico_City', city: 'Ciudad de México', region: 'México' },
  { id: 'America/Bogota', city: 'Bogotá', region: 'Colombia' },
  { id: 'America/Argentina/Buenos_Aires', city: 'Buenos Aires', region: 'Argentina' },
  { id: 'America/Santiago', city: 'Santiago', region: 'Chile' },
]

// The same eight in the other interface languages, too. The rest of the
// list is the zones' own ids, which have no language.
const FREQUENT_NAMES: Record<Exclude<UiLanguage, 'es'>, Record<string, { city: string; region: string }>> = {
  en: {
    'Europe/Madrid': { city: 'Madrid', region: 'Mainland Spain and Balearics' },
    'Atlantic/Canary': { city: 'Canary Islands', region: 'Spain' },
    'Europe/Lisbon': { city: 'Lisbon', region: 'Portugal' },
    'Europe/London': { city: 'London', region: 'United Kingdom' },
    'America/Mexico_City': { city: 'Mexico City', region: 'Mexico' },
  },
  pt: {
    'Europe/Madrid': { city: 'Madri', region: 'Espanha peninsular e Baleares' },
    'Atlantic/Canary': { city: 'Canárias', region: 'Espanha' },
    'Europe/London': { city: 'Londres', region: 'Reino Unido' },
    'America/Mexico_City': { city: 'Cidade do México', region: 'México' },
    'America/Bogota': { city: 'Bogotá', region: 'Colômbia' },
  },
  de: {
    'Europe/Madrid': { city: 'Madrid', region: 'Spanisches Festland und Balearen' },
    'Atlantic/Canary': { city: 'Kanarische Inseln', region: 'Spanien' },
    'Europe/Lisbon': { city: 'Lissabon', region: 'Portugal' },
    'Europe/London': { city: 'London', region: 'Vereinigtes Königreich' },
    'America/Mexico_City': { city: 'Mexiko-Stadt', region: 'Mexiko' },
    'America/Bogota': { city: 'Bogotá', region: 'Kolumbien' },
    'America/Argentina/Buenos_Aires': { city: 'Buenos Aires', region: 'Argentinien' },
  },
}

/** A zone's city and region as a screen in that language names them. */
export function zoneNameIn(zone: ZoneOption, lang: UiLanguage): { city: string; region: string } {
  const own = lang === 'es' ? undefined : FREQUENT_NAMES[lang][zone.id]
  return own ?? { city: zone.city, region: zone.region }
}

/** Every zone the runtime knows, frequent ones first; the frequent list alone where Intl cannot say. */
export function allZones(): ZoneOption[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
  const ids = intl.supportedValuesOf ? intl.supportedValuesOf('timeZone') : []
  const frequent = new Set(FREQUENT_ZONES.map((z) => z.id))
  const rest = ids.filter((id) => !frequent.has(id)).map(zoneFromId)
  return [...FREQUENT_ZONES, ...rest]
}

/** "America/Argentina/Buenos_Aires" -> city "Buenos Aires", region "America / Argentina". */
export function zoneFromId(id: string): ZoneOption {
  const known = FREQUENT_ZONES.find((z) => z.id === id)
  if (known) return known
  const parts = id.split('/')
  const city = (parts.pop() ?? id).replace(/_/g, ' ')
  return { id, city, region: parts.join(' / ').replace(/_/g, ' ') }
}

/** "UTC+2", "UTC−5", "UTC+5:30", "UTC" -- at the given moment, so summer time counts. */
export function utcOffsetLabel(id: string, at: Date = new Date()): string {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: id, timeZoneName: 'shortOffset' })
      .formatToParts(at)
      .find((p) => p.type === 'timeZoneName')?.value ?? 'GMT'
    const m = name.match(/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/)
    // Node says "GMT+0" where browsers say "GMT"; both are plain UTC.
    if (!m || (Number(m[2]) === 0 && !m[3])) return 'UTC'
    return `UTC${m[1] === '-' ? '−' : '+'}${Number(m[2])}${m[3] ? `:${m[3]}` : ''}`
  } catch {
    return ''
  }
}

function fold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/** Zones matching what was typed, by city, region (in Spanish and in `lang`) or id, accents ignored. */
export function searchZones(zones: ZoneOption[], query: string, lang: UiLanguage = 'es'): ZoneOption[] {
  const q = fold(query.trim())
  if (!q) return zones
  return zones.filter((z) => {
    const named = zoneNameIn(z, lang)
    return fold(`${z.city} ${z.region} ${named.city} ${named.region} ${z.id}`).includes(q)
  })
}

// The zones of each country onboarding offers (utils/countries.ts), the one
// most of its clinics are in first. Without this every new clinic was created
// in Europe/Madrid, wherever onboarding had just been told it was.
//
// Countries with more than one zone list the others, so a browser already in
// one of them is believed: that is what tells a clinic in Las Palmas from one
// in Madrid, which the country alone cannot. Old names browsers still report
// (Asia/Calcutta, Europe/Kiev, Asia/Saigon) are listed beside the new ones.
const COUNTRY_ZONES: Record<string, string> = {
  ES: 'Europe/Madrid Atlantic/Canary Africa/Ceuta',
  AD: 'Europe/Andorra',
  AL: 'Europe/Tirane',
  AT: 'Europe/Vienna',
  BA: 'Europe/Sarajevo',
  BE: 'Europe/Brussels',
  BG: 'Europe/Sofia',
  BY: 'Europe/Minsk',
  CH: 'Europe/Zurich',
  CY: 'Asia/Nicosia Asia/Famagusta Europe/Nicosia',
  CZ: 'Europe/Prague',
  DE: 'Europe/Berlin',
  DK: 'Europe/Copenhagen',
  EE: 'Europe/Tallinn',
  FI: 'Europe/Helsinki',
  FR: 'Europe/Paris',
  GB: 'Europe/London',
  GI: 'Europe/Gibraltar',
  GR: 'Europe/Athens',
  HR: 'Europe/Zagreb',
  HU: 'Europe/Budapest',
  IE: 'Europe/Dublin',
  IS: 'Atlantic/Reykjavik',
  IT: 'Europe/Rome',
  LI: 'Europe/Vaduz',
  LT: 'Europe/Vilnius',
  LU: 'Europe/Luxembourg',
  LV: 'Europe/Riga',
  MC: 'Europe/Monaco',
  MD: 'Europe/Chisinau',
  ME: 'Europe/Podgorica',
  MK: 'Europe/Skopje',
  MT: 'Europe/Malta',
  NL: 'Europe/Amsterdam',
  NO: 'Europe/Oslo',
  PL: 'Europe/Warsaw',
  PT: 'Europe/Lisbon Atlantic/Madeira Atlantic/Azores',
  RO: 'Europe/Bucharest',
  RS: 'Europe/Belgrade',
  RU: 'Europe/Moscow Europe/Kaliningrad Europe/Samara Europe/Volgograd Asia/Yekaterinburg Asia/Omsk Asia/Novosibirsk Asia/Krasnoyarsk Asia/Irkutsk Asia/Yakutsk Asia/Vladivostok Asia/Magadan Asia/Kamchatka',
  SE: 'Europe/Stockholm',
  SI: 'Europe/Ljubljana',
  SK: 'Europe/Bratislava',
  SM: 'Europe/San_Marino',
  TR: 'Europe/Istanbul',
  UA: 'Europe/Kiev Europe/Kyiv',
  US: 'America/New_York America/Chicago America/Denver America/Phoenix America/Los_Angeles America/Anchorage Pacific/Honolulu America/Detroit America/Indiana/Indianapolis America/Boise',
  CA: 'America/Toronto America/Vancouver America/Edmonton America/Winnipeg America/Regina America/Halifax America/St_Johns America/Montreal',
  AR: 'America/Argentina/Buenos_Aires America/Buenos_Aires America/Argentina/Cordoba America/Cordoba America/Argentina/Mendoza America/Mendoza America/Argentina/Salta America/Argentina/Ushuaia',
  BO: 'America/La_Paz',
  BR: 'America/Sao_Paulo America/Bahia America/Fortaleza America/Recife America/Belem America/Maceio America/Manaus America/Cuiaba America/Campo_Grande America/Porto_Velho America/Boa_Vista America/Rio_Branco America/Noronha America/Araguaina America/Santarem',
  CL: 'America/Santiago America/Punta_Arenas Pacific/Easter',
  CO: 'America/Bogota',
  CR: 'America/Costa_Rica',
  CU: 'America/Havana',
  DO: 'America/Santo_Domingo',
  EC: 'America/Guayaquil Pacific/Galapagos',
  GT: 'America/Guatemala',
  HN: 'America/Tegucigalpa',
  MX: 'America/Mexico_City America/Cancun America/Merida America/Monterrey America/Chihuahua America/Hermosillo America/Mazatlan America/Tijuana America/Matamoros America/Bahia_Banderas',
  NI: 'America/Managua',
  PA: 'America/Panama',
  PE: 'America/Lima',
  PR: 'America/Puerto_Rico',
  PY: 'America/Asuncion',
  SV: 'America/El_Salvador',
  UY: 'America/Montevideo',
  VE: 'America/Caracas',
  AE: 'Asia/Dubai',
  DZ: 'Africa/Algiers',
  EG: 'Africa/Cairo',
  IL: 'Asia/Jerusalem',
  KE: 'Africa/Nairobi',
  MA: 'Africa/Casablanca',
  NG: 'Africa/Lagos',
  QA: 'Asia/Qatar',
  SA: 'Asia/Riyadh',
  TN: 'Africa/Tunis',
  ZA: 'Africa/Johannesburg',
  AU: 'Australia/Sydney Australia/Melbourne Australia/Brisbane Australia/Adelaide Australia/Perth Australia/Darwin Australia/Hobart',
  CN: 'Asia/Shanghai',
  HK: 'Asia/Hong_Kong',
  ID: 'Asia/Jakarta Asia/Pontianak Asia/Makassar Asia/Jayapura',
  IN: 'Asia/Kolkata Asia/Calcutta',
  JP: 'Asia/Tokyo',
  KR: 'Asia/Seoul',
  MY: 'Asia/Kuala_Lumpur Asia/Kuching',
  NZ: 'Pacific/Auckland',
  PH: 'Asia/Manila',
  SG: 'Asia/Singapore',
  TH: 'Asia/Bangkok',
  VN: 'Asia/Ho_Chi_Minh Asia/Saigon',
}

/**
 * The country a zone belongs to, or null for a zone none of them lists.
 * Where the browser's clock is set says where somebody is far better than the
 * language their browser speaks: an English-language browser in Valencia is
 * in Spain, not in Britain.
 */
export function countryForZone(zone: string | null | undefined): string | null {
  if (!zone) return null
  for (const [code, zones] of Object.entries(COUNTRY_ZONES)) {
    if (zones.split(' ').includes(zone)) return code
  }
  return null
}

/** Whether `zone` is one of the country's own (an unlisted country has none). */
export function zoneInCountry(zone: string, country: string): boolean {
  return zonesOf(country).includes(zone)
}

// One string per country rather than a list: the i18n extractor reads any
// two-string array as an English/Spanish pair to translate.
function zonesOf(country: string): string[] {
  return COUNTRY_ZONES[country.toUpperCase()]?.split(' ') ?? []
}

/**
 * The zone a new clinic in `country` is most likely in: the browser's, when
 * that is one of the country's; otherwise the country's main one. A country
 * this does not know keeps the old default rather than borrowing the
 * browser's, which may be anywhere.
 */
export function clinicZoneForCountry(country: string, browserZone?: string | null): string {
  if (browserZone && zoneInCountry(browserZone, country)) return browserZone
  return zonesOf(country)[0] ?? 'Europe/Madrid'
}

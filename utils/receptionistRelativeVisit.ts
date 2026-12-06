// Whether what someone wrote is about a family member's visit rather than
// their own. On 5 Dec 2026 a clinic offered a patient times for her mother;
// she answered "el miércoles 23, mi madre ya está de vacaciones", and the
// receptionist moved the patient's OWN visit on the 23rd -- twice -- until
// the owner put it back. book_appointment now refuses to move or book the
// writer's own visit while their words point at someone else's, and the
// receptionist asks whose visit it is first.

/** Family words, Spanish and English, with the word used to name them back. */
const RELATIVES: [RegExp, string][] = [
  [/madre|mam[aá]|mami/, 'madre'],
  [/padre|pap[aá]|papi/, 'padre'],
  [/hij[oa]s?|niñ[oa]s?|peque(?:ñ[oa])?s?/, 'hijo o hija'],
  [/mujer|esposa|marido|espos[oa]|pareja|novi[oa]/, 'pareja'],
  [/abuel[oa]s?/, 'abuelo o abuela'],
  [/herman[oa]s?/, 'hermano o hermana'],
  [/suegr[oa]s?|t[ií][oa]s?|prim[oa]s?|sobrin[oa]s?/, 'familiar'],
]
const RELATIVES_EN: [RegExp, string][] = [
  [/mother|mum|mom/, 'madre'],
  [/father|dad/, 'padre'],
  [/son|daughter|kids?|child(?:ren)?/, 'hijo o hija'],
  [/wife|husband|partner|girlfriend|boyfriend/, 'pareja'],
  [/grand(?:mother|father|ma|pa)/, 'abuelo o abuela'],
  [/brother|sister/, 'hermano o hermana'],
]

// What a person's own visit is moved or cancelled for: bad news about a
// relative ("mi padre está en el hospital", "falleció mi madre") is a reason,
// not a visit for them.
const BAD_NEWS = /hospital|ingresad|urgencias|falleci|muri[oó]|muerto|luto|entierro|tanatorio|enferm|\bmal[oa]\b|fiebre|accidente|operad|passed away|died|funeral|\bill\b|\bsick\b/i

// The verbs that make the relative the one who comes: "mi madre ya está de
// vacaciones", "mi hijo puede el martes", "mi mujer prefiere por la tarde".
const COMES = '(?:ya\\s+)?(?:est[aá]|estar[aá]|puede|podr[ií]a|viene|vendr[ií]a|va|ir[aá]|ir[ií]a|tiene|prefiere|quiere|necesita|trabaja|sale|llega|termina|acaba|libra)'

function spanish(text: string): string | null {
  for (const [word, name] of RELATIVES) {
    const rel = word.source
    const patterns = [
      // "para mi madre", "a mi hijo".
      new RegExp(`(?:^|[^\\p{L}])(?:para|a)\\s+mis?\\s+(?:${rel})(?![\\p{L}])`, 'iu'),
      // "la cita de mi madre", "una hora para mi hija".
      new RegExp(`(?:cita|visita|revisi[oó]n|sesi[oó]n|hora|ajuste|consulta)\\s+(?:de|para)\\s+mis?\\s+(?:${rel})(?![\\p{L}])`, 'iu'),
      // "mi madre ya está de vacaciones", "mi hijo puede el martes".
      new RegExp(`(?:^|[^\\p{L}])mis?\\s+(?:${rel})\\s+${COMES}(?![\\p{L}])`, 'iu'),
    ]
    if (patterns.some((p) => p.test(text))) return name
  }
  return null
}

function english(text: string): string | null {
  for (const [word, name] of RELATIVES_EN) {
    const rel = word.source
    const patterns = [
      new RegExp(`\\bfor\\s+my\\s+(?:${rel})\\b`, 'i'),
      new RegExp(`\\bmy\\s+(?:${rel})'s\\s+(?:appointment|visit|session)\\b`, 'i'),
      new RegExp(`\\bmy\\s+(?:${rel})\\s+(?:is|will|can|could|prefers|wants|needs|works)\\b`, 'i'),
    ]
    if (patterns.some((p) => p.test(text))) return name
  }
  return null
}

/**
 * The family member whose visit their words are about ("madre", "pareja"…),
 * or null when they read as being about their own. Each message is judged on
 * its own, and one carrying bad news is left out.
 */
export function relativeVisitMentioned(messages: string[]): string | null {
  for (const message of messages) {
    const text = message.replace(/\s+/g, ' ').trim()
    if (!text || BAD_NEWS.test(text)) continue
    const found = spanish(text) ?? english(text)
    if (found) return found
  }
  return null
}

/** What book_appointment answers instead of moving or booking their own visit. */
export function relativeVisitRefusal(relative: string): string {
  return `What they wrote is about their ${relative}'s visit, not clearly about their own. Do not move or book their own visit, and do not hand over yet. Ask first, in one short question in their language, whether the visit is for them or for their ${relative} (in Spanish: «¿La cita es para ti o para tu ${relative}?»), and wait for the answer. If it is for them, book it then. If it is for their ${relative}, book it with family_member_name when that person is listed as their family; otherwise call hand_over_to_colleague saying whose visit it is and the day and time they want. Do not say anything was moved or booked.`
}

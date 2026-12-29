import { normalizeSearchTerm, searchNameFilter, sanitizeSearchToken } from '../utils/searchText'
import { fullNameOf } from '../utils/people'

// Asks before a second record is made for somebody who already has one.
//
// Nothing said a word when the same person was added twice, and a second
// record splits their history and their balance until somebody merges it. The
// Inbox already asked (InboxSignupSheet); this is for the screens where the
// details are typed: New patient, the calendar's "new patient" and the app's.
//
// Somebody counts as the same when the whole name matches, accents and
// capitals aside, or when the first name does and so does the phone or the
// email: a family sharing one number is several people.
export interface NewPerson {
  firstName: string
  lastName?: string | null
  email?: string | null
  phone?: string | null
}
export interface KnownPerson {
  id: string
  first_name: string
  last_name: string | null
  email: string | null
  date_of_birth: string | null
  phone_search: string | null
}

const fold = (s: string | null | undefined) => normalizeSearchTerm(s ?? '').trim().replace(/\s+/g, ' ')
/** The last nine digits: the same number with and without its country code. */
const phoneTail = (s: string | null | undefined) => {
  const digits = (s ?? '').replace(/\D/g, '')
  return digits.length >= 9 ? digits.slice(-9) : ''
}

export function samePerson(typed: NewPerson, known: KnownPerson): boolean {
  if (fold(typed.firstName) !== fold(known.first_name)) return false
  if (fold(typed.lastName) === fold(known.last_name)) return true
  if (fold(typed.email) && fold(typed.email) === fold(known.email)) return true
  const phone = phoneTail(typed.phone)
  return !!phone && (known.phone_search ?? '').split(/\s+/).some((n) => phoneTail(n) === phone)
}

export function usePatientDuplicates() {
  const supabase = useSupabaseClient()
  const t = useT()
  const { ask } = useConfirm()

  /** True when the patient may be created: nobody like them is on file, or the person said to go on. */
  async function mayCreate(typed: NewPerson): Promise<boolean> {
    if (!typed.firstName.trim()) return true
    const email = sanitizeSearchToken((typed.email ?? '').trim())
    const phone = phoneTail(typed.phone)
    const filters = [searchNameFilter(`${typed.firstName} ${typed.lastName ?? ''}`)]
    if (email) filters.push(`email.ilike.${email}`)
    if (phone) filters.push(`phone_search.ilike.%${phone}%`)
    const { data } = await supabase
      .from('patients')
      .select('id, first_name, last_name, email, date_of_birth, phone_search')
      .is('anonymized_at', null)
      .or(filters.join(','))
      .limit(50)
    // A read that fails does not stop the desk: this only warns.
    const found = ((data as KnownPerson[] | null) ?? []).filter((p) => samePerson(typed, p)).slice(0, 5)
    if (!found.length) return true
    const born = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(t('en-GB', 'es-ES'))
    const list = found.map((p) => ['• ' + fullNameOf(p), p.date_of_birth && born(p.date_of_birth), p.email].filter(Boolean).join(' · ')).join('\n')
    return ask({
      title: t('This person may already be a patient', 'Puede que esta persona ya sea paciente'),
      body: `${list}\n\n${t('A second record splits their history and their balance.', 'Una segunda ficha divide su historial y su saldo.')}`,
      confirmLabel: t('Create a new record anyway', 'Crear una ficha nueva igualmente'),
      cancelLabel: t('Go back', 'Volver'),
    })
  }

  return { mayCreate }
}

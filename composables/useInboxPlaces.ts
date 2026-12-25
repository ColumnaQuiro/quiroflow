import { directionsUrl } from '../utils/clinicLinks'

// Where the clinic is, to put in a reply: its name, its address and the map,
// as text. With more than one location the person says which. Shared by the
// web composer's + menu and the staff app's + panel, so relative imports only.
export interface InboxPlace { id: string; name: string; address: string | null }

export function useInboxPlaces(accountId: () => string) {
  const t = useT()
  const supabase = useSupabaseClient()
  const places = ref<InboxPlace[]>([])

  /** The locations with an address, or the sentence saying why there is none. */
  async function loadPlaces(): Promise<string | null> {
    const { data } = await supabase.from('clinics').select('id, name, address').eq('account_id', accountId()).is('archived_at', null).order('name')
    places.value = ((data ?? []) as InboxPlace[]).filter((p) => p.address?.trim())
    if (places.value.length) return null
    return data ? t('The clinic has no address yet (Settings on the web).', 'La clínica aún no tiene dirección (Ajustes, en la web).') : t('Could not read the address. Try again.', 'No se ha podido leer la dirección. Inténtalo de nuevo.')
  }
  /** Google's link opens on any phone; Apple's only on an iPhone, and there is no telling which one they have. */
  const placeText = (p: InboxPlace) => `${p.name}\n${p.address!.trim()}\n${directionsUrl({ name: p.name, address: p.address, phone: null }, 'android')}`

  return { places, loadPlaces, placeText }
}

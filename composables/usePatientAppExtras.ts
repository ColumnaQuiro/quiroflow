// What the patient's clinic shows in the app beyond booking: the Visibilidad
// switches, the in-app review and the banners (Settings › App de pacientes,
// 20261212160000_patient_app_settings.sql), from get_patient_app_extras.
//
// One read per person shown, shared by every screen that asks (the tab bar,
// Inicio, Cuidarme...), and asked again when the family switcher changes
// person or reload() is called.
//
// Fails OPEN, unlike usePatientAppInfo: these only show or hide parts of the
// app, whose data RLS guards on its own, so a failed read keeps the app as
// it always was instead of emptying it.
//
// No imports: loaded by the mobile build too.

export interface PatientAppBanner {
  id: string
  shape: 'card' | 'modal' | 'top'
  title: string
  body: string | null
  image_path: string | null
  button_label: string | null
  button_action: 'book' | 'visits' | 'bonos' | 'messages' | 'care' | 'url' | null
  button_url: string | null
  ends_on: string | null
}

export interface PatientAppReview {
  enabled: boolean
  afterVisit: number
  minStars: number
  url: string | null
  completedVisits: number
}

interface ExtrasState {
  key: string | null
  loaded: boolean
  features: Record<string, unknown>
  review: PatientAppReview
  banners: PatientAppBanner[]
  /** accounts.clinic_types, for the words (utils/clinicTypes.ts). null: not read yet, or an older database. */
  clinicTypes: string[] | null
}

const EMPTY_REVIEW: PatientAppReview = { enabled: false, afterVisit: 3, minStars: 5, url: null, completedVisits: 0 }

export function usePatientAppExtras() {
  const supabase = useSupabaseClient()
  // Taken here, not inside load(): after its await the request context is
  // gone on the server, and useState would throw (NUXT_E1001).
  const moneyRegion = useMoneyRegion()
  const { active } = useFamily()
  const state = useState<ExtrasState>('patient-app-extras', () => ({ key: null, loaded: false, features: {}, review: { ...EMPTY_REVIEW }, banners: [], clinicTypes: null }))
  const inFlight = useState<string | null>('patient-app-extras-loading', () => null)

  const personKey = computed(() => active.value?.patientId ?? 'me')

  async function load(force = false) {
    const key = personKey.value
    if (!force && (state.value.key === key || inFlight.value === key)) return
    inFlight.value = key
    const { data, error } = await supabase.rpc('get_patient_app_extras' as never, (active.value ? { p_patient_id: active.value.patientId } : {}) as never)
    if (inFlight.value === key) inFlight.value = null
    if (personKey.value !== key) return
    if (error || !data) {
      state.value = { key, loaded: true, features: {}, review: { ...EMPTY_REVIEW }, banners: state.value.key === key ? state.value.banners : [], clinicTypes: state.value.key === key ? state.value.clinicTypes : null }
      return
    }
    const raw = data as { features?: Record<string, unknown>; review?: Record<string, unknown>; banners?: PatientAppBanner[]; clinic_types?: string[] | null; region?: string | null }
    // The clinic's currency, for every price and balance the patient sees.
    moneyRegion.value = accountRegion(raw.region)
    const r = raw.review ?? {}
    state.value = {
      key,
      loaded: true,
      features: raw.features ?? {},
      review: {
        enabled: r.enabled === true,
        afterVisit: typeof r.after_visit === 'number' ? r.after_visit : 3,
        minStars: typeof r.min_stars === 'number' ? r.min_stars : 5,
        url: typeof r.url === 'string' ? r.url : null,
        completedVisits: typeof r.completed_visits === 'number' ? r.completed_visits : 0,
      },
      banners: Array.isArray(raw.banners) ? raw.banners : [],
      clinicTypes: Array.isArray(raw.clinic_types) ? raw.clinic_types : null,
    }
  }

  if (import.meta.client) {
    onMounted(() => load())
    watch(personKey, () => load())
  }

  const features = computed(() => readPatientAppFeatures(state.value.features))
  const review = computed(() => state.value.review)
  const banners = computed(() => state.value.banners)
  const loaded = computed(() => state.value.loaded && state.value.key === personKey.value)
  // The clinic's words for the patient: "Tu plan de cuidados" at a
  // chiropractor's, "Tu plan de tratamiento" anywhere else.
  const words = computed(() => clinicWords(state.value.clinicTypes))

  return { features, review, banners, loaded, words, reload: () => load(true) }
}

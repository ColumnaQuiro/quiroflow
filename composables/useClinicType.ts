// What kind of clinic this is, for the staff side, on the web and in the
// staff app: which modules it has switched off and the words its profession
// uses (utils/clinicTypes.ts). Both come in with get_my_bootstrap, so nothing
// here makes a request. In the app, useAccountStore is the shim in
// mobile/composables/useAccountStore.ts, which carries the same two fields.
//
// The patient side cannot read accounts: the patient app and the portal get
// the switches folded into their features map by get_patient_app_extras.
//
// An account that was never asked reads as chiropractic with everything on,
// which is what QuiroFlow was before the question existed.
import { clinicModuleOn, clinicWords, effectiveClinicTypes, type ClinicModuleKey } from '../utils/clinicTypes'

export function useClinicType() {
  const store = useAccountStore()
  const t = useT()

  const types = computed(() => effectiveClinicTypes(store.clinicTypes))
  const words = computed(() => clinicWords(store.clinicTypes))

  return {
    types,
    /** Whether the clinic has this module switched on. */
    on: (key: ClinicModuleKey) => clinicModuleOn(store.hiddenModules, key),
    /** "Ajuste", "Sesión", "Consulta"...: the usual visit, in the reader's language. */
    visitWord: computed(() => t(words.value.visit.en, words.value.visit.es)),
    /** "quiropráctico", "fisioterapeuta"...: lower case. */
    professionalWord: computed(() => t(words.value.professional.en, words.value.professional.es)),
    /** "Plan de cuidados" for chiropractors, "Plan de tratamiento" for everyone else. */
    planWord: computed(() => t(words.value.plan.en, words.value.plan.es)),
    /** The plural: "Planes de cuidados", "Planes de tratamiento". */
    plansWord: computed(() => t(words.value.plans.en, words.value.plans.es)),
  }
}

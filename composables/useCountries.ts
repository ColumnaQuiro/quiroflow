import type { Ref } from 'vue'
import { countriesIn, countryNameIn } from '../utils/countries'
import { uiLocaleTag } from '../utils/uiLanguage'

/** The countries, named and sorted in the interface's language. */
export function useCountries() {
  const { preference } = useLang()
  const locale = computed(() => uiLocaleTag(preference.value))
  return {
    countries: computed(() => countriesIn(locale.value)),
    countryName: (code: string) => countryNameIn(code, locale.value),
  }
}

/** One country's name in the interface's language, following its code. */
export function useCountryName(code: Ref<string>) {
  const { countryName } = useCountries()
  return computed(() => countryName(code.value))
}

<script setup lang="ts">
// Settings › Clinic › Clinic type (canvas AegJeeBE… «Tipo de clínica», board
// Ajustes): what kind of clinic this is, and which modules it uses.
//
// «Lujo y simplicidad» (canvas «Ajustes 11», 19 Dec 2026): the kinds are a
// multi-pick dropdown that shows what is chosen as neutral pills, the words
// they bring are read-only rows, and each module is a row with its switch.
// What used to be grey paragraphs is in the «i»s.
//
// The kind decides what starts switched on and the words the app uses
// (utils/clinicTypes.ts). Changing the kinds loads their starting set of
// modules; each switch then changes one on its own. Switching a module off
// hides it on the web, in the staff app and in the patient app, and deletes
// nothing. Saved as it is changed, like the other redesigned settings pages.
//
// Owners only: the route guard (utils/routePermissions.ts), the menu
// (ownerOnly) and the database, where neither column is in
// accounts_settings_permission.
import {
  CLINIC_MODULE_KEYS,
  CLINIC_MODULE_TEXT,
  CLINIC_TYPE_KEYS,
  CLINIC_TYPE_PROFILES,
  clinicWords,
  defaultHiddenModules,
  effectiveClinicTypes,
  orderedClinicTypes,
  type ClinicModuleKey,
  type ClinicTypeKey,
} from '~/utils/clinicTypes'

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const kinds = ref<ClinicTypeKey[]>([])
const hidden = ref<string[]>([])
const loading = ref(true)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

// A read that failed must not render as "no kinds, every module on": the
// first click would then save that over the clinic's real settings. The
// controls stay behind the skeleton until the row has actually been read.
const loadError = ref(false)

async function load() {
  const { data, error } = await supabase.from('accounts').select('clinic_types, hidden_modules').eq('id', store.accountId!).maybeSingle()
  loadError.value = !!error
  if (error) return
  kinds.value = effectiveClinicTypes(data?.clinic_types)
  hidden.value = data?.hidden_modules ?? []
  loading.value = false
}
onMounted(load)

async function save(patch: { clinic_types?: string[]; hidden_modules?: string[] }) {
  if (loading.value || loadError.value) return
  saveState.value = 'saving'
  const { error } = await supabase.from('accounts').update(patch).eq('id', store.accountId!)
  if (error) {
    saveState.value = 'error'
    showToast(error.message || t("Couldn't save. Try again.", 'No se ha podido guardar. Inténtalo de nuevo.'), 'error')
    await load()
    return
  }
  // The rest of the app reads these from the store, so it follows at once.
  if (patch.clinic_types) store.clinicTypes = patch.clinic_types
  if (patch.hidden_modules) store.hiddenModules = patch.hidden_modules
  saveState.value = 'saved'
}

function toggleKind(key: ClinicTypeKey) {
  const next = kinds.value.includes(key) ? kinds.value.filter((k) => k !== key) : [...kinds.value, key]
  // At least one: a clinic is always some kind.
  if (next.length === 0) {
    showToast(t('A clinic needs at least one kind.', 'La clínica necesita al menos un tipo.'), 'error')
    return
  }
  const ordered = orderedClinicTypes(next)
  kinds.value = ordered
  hidden.value = defaultHiddenModules(ordered)
  void save({ clinic_types: ordered, hidden_modules: hidden.value })
}

const isOn = (key: ClinicModuleKey) => !hidden.value.includes(key)
function setModule(key: ClinicModuleKey, value: boolean) {
  const next = CLINIC_MODULE_KEYS.filter((k) => (k === key ? !value : hidden.value.includes(k)))
  hidden.value = next
  void save({ hidden_modules: next })
}

const words = computed(() => clinicWords(kinds.value))

// The kinds' dropdown stays open while several are ticked; a click outside
// or Escape closes it.
const kindsOpen = ref(false)
const kindsRoot = ref<HTMLElement | null>(null)
function onKindsPointer(event: PointerEvent) {
  if (kindsOpen.value && !kindsRoot.value?.contains(event.target as Node)) kindsOpen.value = false
}
function onKindsKey(event: KeyboardEvent) {
  if (kindsOpen.value && event.key === 'Escape') kindsOpen.value = false
}
onMounted(() => {
  document.addEventListener('pointerdown', onKindsPointer)
  document.addEventListener('keydown', onKindsKey)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onKindsPointer)
  document.removeEventListener('keydown', onKindsKey)
})

const row = 'flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-2'
const labelCol = 'flex w-[220px] shrink-0 items-center gap-1 text-[14.5px] text-ink-900 max-sm:w-full'
const group = 'flex items-center gap-1 pb-2 text-[13px] text-ink-500'
const kindLabel = (key: ClinicTypeKey) => t(CLINIC_TYPE_PROFILES[key].label.en, CLINIC_TYPE_PROFILES[key].label.es)
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Clinic type', 'Tipo de clínica')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[900px] flex-1 flex-col gap-9" data-cy="clinic-type-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex items-center gap-1">
            <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Clinic type', 'Tipo de clínica') }}</h2>
            <UiInfoTip :text="t('The kind decides what starts switched on and which words are used. Each module can be switched on or off on its own, and it saves by itself.', 'El tipo decide qué viene encendido y qué palabras se usan. Cada módulo se puede encender o apagar aparte, y se guarda solo.')" />
          </header>

          <p v-if="loadError" role="alert" class="text-[14px] text-danger-text" data-cy="clinic-type-load-error">
            {{ t('These settings could not be loaded. Reload the page before changing them.', 'No se han podido cargar estos ajustes. Recarga la página antes de cambiarlos.') }}
          </p>

          <section :aria-label="t('Kind of clinic', 'Tipo de clínica')" class="border-b border-line-row">
            <div :class="row">
              <span :class="labelCol">
                {{ t('Kind', 'Tipo') }}
                <UiInfoTip :text="t('You can choose more than one if the clinic does several things (for example, chiropractic and physiotherapy).', 'Puedes elegir más de uno si la clínica hace varias cosas (por ejemplo, quiropráctica y fisioterapia).')" />
              </span>
              <UiSkeleton v-if="loading" class="h-9 w-full max-w-[320px] rounded-ctl" />
              <span v-else ref="kindsRoot" class="relative min-w-0 flex-1">
                <button
                  type="button"
                  class="relative flex min-h-9 w-full max-w-[320px] flex-wrap items-center gap-1.5 rounded-ctl border border-line-control bg-surface py-1 pl-1.5 pr-8 text-left hover:border-line-controlHover focus:border-ink-900 focus:outline-none focus:ring-1 focus:ring-ink-900 touch:min-h-11"
                  aria-haspopup="true"
                  :aria-expanded="kindsOpen"
                  data-cy="clinic-type-kinds"
                  @click="kindsOpen = !kindsOpen"
                >
                  <span v-for="key in kinds" :key="key" class="inline-flex h-6 items-center rounded-pill bg-chip-bg px-2.5 text-[13px] text-ink-900" data-cy="clinic-type-pill">{{ kindLabel(key) }}</span>
                  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted"><path d="M2 4l3 3 3-3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round" /></svg>
                </button>
                <div v-if="kindsOpen" role="group" :aria-label="t('Kind of clinic', 'Tipo de clínica')" class="absolute left-0 top-full z-20 mt-1 w-full max-w-[320px] rounded-ctl border border-line bg-surface p-1 shadow-popover">
                  <button
                    v-for="key in CLINIC_TYPE_KEYS"
                    :key="key"
                    type="button"
                    role="checkbox"
                    :aria-checked="kinds.includes(key)"
                    class="flex min-h-9 w-full items-center gap-2.5 rounded-ctlSm px-2.5 text-left text-[14px] text-ink-900 hover:bg-surface-subtle focus-visible:bg-surface-subtle focus-visible:outline-none touch:min-h-11"
                    :data-test="`clinic-type-${key}`"
                    @click="toggleKind(key)"
                  >
                    <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border" :class="kinds.includes(key) ? 'border-ink-900 bg-ink-900 text-surface' : 'border-line-control'" aria-hidden="true">
                      <svg v-if="kinds.includes(key)" width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
                    </span>
                    {{ kindLabel(key) }}
                  </button>
                </div>
              </span>
            </div>
            <template v-if="!loading">
              <div :class="row" data-cy="clinic-type-words">
                <span :class="labelCol">{{ t('The visit is called', 'La visita se llama') }}</span>
                <span class="min-w-0 flex-1 text-[14.5px] text-ink-900">{{ t(words.visit.en, words.visit.es) }}</span>
              </div>
              <div :class="row">
                <span :class="labelCol">{{ t('The practitioner', 'El profesional') }}</span>
                <span class="min-w-0 flex-1 text-[14.5px] text-ink-900 first-letter:uppercase">{{ t(words.professional.en, words.professional.es) }}</span>
              </div>
              <div :class="row">
                <span :class="labelCol">{{ t('The plan', 'El plan') }}</span>
                <span class="min-w-0 flex-1 text-[14.5px] text-ink-900">{{ t(words.plan.en, words.plan.es) }}</span>
              </div>
            </template>
          </section>

          <section aria-labelledby="h-modules">
            <h3 id="h-modules" :class="group">
              {{ t('Modules', 'Módulos') }}
              <UiInfoTip :text="t('Switching a module off hides it; nothing is deleted. Switch it back on and the data is still there.', 'Apagar un módulo lo esconde; no borra nada. Si lo vuelves a encender, los datos siguen ahí.')" />
            </h3>
            <UiSkeleton v-if="loading" class="h-40 w-full rounded-ctl" />
            <div v-else class="border-b border-line-row" data-cy="clinic-type-modules">
              <div v-for="key in CLINIC_MODULE_KEYS" :key="key" :class="row" class="!flex-nowrap max-sm:!flex-wrap">
                <span :id="`module-${key}`" :class="labelCol">{{ t(CLINIC_MODULE_TEXT[key].label.en, CLINIC_MODULE_TEXT[key].label.es) }}</span>
                <span :id="`module-${key}-desc`" class="min-w-0 flex-1 text-[14px] text-ink-500">{{ t(CLINIC_MODULE_TEXT[key].body.en, CLINIC_MODULE_TEXT[key].body.es) }}</span>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="isOn(key)"
                  :aria-labelledby="`module-${key}`"
                  :aria-describedby="`module-${key}-desc`"
                  class="relative h-[26px] w-11 shrink-0 rounded-full"
                  :class="isOn(key) ? 'bg-ink-900' : 'bg-toggle-off'"
                  :data-cy="`clinic-module-${key}`"
                  @click="setModule(key, !isOn(key))"
                >
                  <span class="absolute left-[3px] top-[3px] h-5 w-5 rounded-full bg-surface shadow-card transition-transform" :class="isOn(key) ? 'translate-x-[18px]' : 'translate-x-0'" />
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
    <SettingsSaveState :state="saveState" />
  </div>
</template>

<script setup lang="ts">
// Settings › Clinic › Clinic type (canvas AegJeeBE… «Tipo de clínica», board
// Ajustes): what kind of clinic this is, and which modules it uses.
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
const kindLabel = (key: ClinicTypeKey) => t(CLINIC_TYPE_PROFILES[key].label.en, CLINIC_TYPE_PROFILES[key].label.es)
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Clinic type', 'Tipo de clínica')" />
    <div class="flex-1 overflow-y-auto">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col gap-7" data-cy="clinic-type-settings" :data-ready="loading ? undefined : 'true'">
          <p class="text-[14px] leading-relaxed text-ink-muted">
            {{ t('The kind decides what starts switched on and which words are used. Each module can be switched on or off on its own.', 'El tipo decide qué viene encendido y qué palabras se usan. Cada módulo se puede encender o apagar aparte.') }}
          </p>

          <p v-if="loadError" role="alert" class="text-[14px] text-danger-text" data-cy="clinic-type-load-error">
            {{ t('These settings could not be loaded. Reload the page before changing them.', 'No se han podido cargar estos ajustes. Recarga la página antes de cambiarlos.') }}
          </p>

          <section aria-labelledby="h-kind" class="flex flex-col gap-2">
            <h2 id="h-kind" class="text-[14px] font-medium text-ink-muted">{{ t('Kind', 'Tipo') }}</h2>
            <UiSkeleton v-if="loading" class="h-11 w-full rounded-ctl" />
            <div v-else role="group" :aria-label="t('Kind of clinic', 'Tipo de clínica')" class="flex flex-wrap gap-x-5 border-b border-line-row" data-cy="clinic-type-kinds">
              <button
                v-for="key in CLINIC_TYPE_KEYS"
                :key="key"
                type="button"
                role="checkbox"
                :aria-checked="kinds.includes(key)"
                class="-mb-px min-h-[44px] border-b-2 py-2.5 text-[15px]"
                :class="kinds.includes(key) ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900'"
                :data-test="`clinic-type-${key}`"
                @click="toggleKind(key)"
              >
                {{ kindLabel(key) }}<span v-if="kinds.includes(key)" aria-hidden="true"> ✓</span>
              </button>
            </div>
          </section>

          <dl v-if="!loading" class="grid grid-cols-1 gap-4 text-[15px] sm:grid-cols-3" data-cy="clinic-type-words">
            <div>
              <dt class="text-[13.5px] text-ink-muted">{{ t('The visit is called', 'La visita se llama') }}</dt>
              <dd>{{ t(words.visit.en, words.visit.es) }}</dd>
            </div>
            <div>
              <dt class="text-[13.5px] text-ink-muted">{{ t('The practitioner', 'El profesional') }}</dt>
              <dd class="first-letter:uppercase">{{ t(words.professional.en, words.professional.es) }}</dd>
            </div>
            <div>
              <dt class="text-[13.5px] text-ink-muted">{{ t('The plan', 'El plan') }}</dt>
              <dd>{{ t(words.plan.en, words.plan.es) }}</dd>
            </div>
          </dl>

          <section aria-labelledby="h-modules">
            <h2 id="h-modules" class="mb-1 text-[14px] font-medium text-ink-muted">{{ t('Modules', 'Módulos') }}</h2>
            <UiSkeleton v-if="loading" class="h-40 w-full rounded-ctl" />
            <div v-else data-cy="clinic-type-modules">
              <SettingsSwitchRow
                v-for="key in CLINIC_MODULE_KEYS"
                :key="key"
                tone="ink"
                :model-value="isOn(key)"
                :title="t(CLINIC_MODULE_TEXT[key].label.en, CLINIC_MODULE_TEXT[key].label.es)"
                :description="t(CLINIC_MODULE_TEXT[key].body.en, CLINIC_MODULE_TEXT[key].body.es)"
                :data-cy="`clinic-module-${key}`"
                @update:model-value="setModule(key, $event)"
              />
            </div>
          </section>

          <p class="text-[13.5px] leading-relaxed text-ink-muted">
            {{ t('Switching a module off hides it; nothing is deleted. Switch it back on and the data is still there. It saves as you change it.', 'Apagar un módulo lo esconde; no borra nada. Si lo vuelves a encender, los datos siguen ahí. Se guarda solo al cambiar.') }}
          </p>
        </div>
      </div>
    </div>
    <SettingsSaveState :state="saveState" />
  </div>
</template>

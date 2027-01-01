<script setup lang="ts">
// The Exercises section's "By type" tab: what each patient type brings -- a
// programme given at once, and a schedule by visit -- and, after a change,
// whether the patients who already have the type should get it too. Nothing
// reaches them by surprise: a change applies to whoever is given the type
// from now on until someone presses "Update the N patients".
//
// Creating and renaming types is Settings > Patient types (clinic_config);
// this is exercises_manage. The database draws the same line
// (patient_types_guard).
const t = useT()
const store = useAccountStore()
const { can } = usePermission()
const { showToast } = useToast()
const types = usePatientTypes()
const programs = useExercisePrograms({ accountId: () => store.accountId })
const schedules = useExerciseSchedules({ accountId: () => store.accountId })
const supabase = useSupabaseClient()

const selectedId = ref<string | null>(null)
const rules = ref<{ id: string; name: string; trigger: { moment?: string; options?: Record<string, unknown> } | null; filters: Record<string, unknown> | null; enabled: boolean }[]>([])
onMounted(async () => {
  await Promise.all([types.load(), programs.load(), schedules.load()])
  if (!selectedId.value) selectedId.value = types.active.value[0]?.id ?? null
  const { data } = await supabase.from('automation_rules').select('id, name, trigger, filters, enabled').eq('trigger->>subject', 'patient').in('trigger->>moment', ['type_added', 'type_removed'])
  rules.value = (data ?? []) as typeof rules.value
})
const selected = computed(() => types.types.value.find((x) => x.id === selectedId.value) ?? null)
const rulesForSelected = computed(() => rules.value.filter((r) => !r.filters?.trigger_type_id || r.filters.trigger_type_id === selectedId.value))

// The change just made to this type, waiting for "update everyone or only new ones".
const pendingSync = ref<string | null>(null)
const saving = ref(false)
const saved = ref(false)
const syncing = ref(false)

async function setDefault(field: 'exercise_program_id' | 'exercise_schedule_id', value: string) {
  const ty = selected.value
  if (!ty) return
  saving.value = true
  saved.value = false
  const err = await types.update(ty.id, { [field]: value || null })
  saving.value = false
  if (err) {
    showToast(err, 'error')
    return
  }
  if (ty.members > 0) pendingSync.value = ty.id
  saved.value = true
}

async function syncNow() {
  const ty = selected.value
  if (!ty) return
  syncing.value = true
  try {
    const r = await types.sync(ty.id)
    pendingSync.value = null
    showToast(
      t(`${r.patients} patients updated · ${r.exercises} exercises given · ${r.ended} ended`, `${r.patients} pacientes actualizados · ${r.exercises} ejercicios asignados · ${r.ended} finalizados`),
    )
  } catch (e) {
    showToast(serverMessage(e) ?? t('They could not be updated.', 'No se han podido actualizar.'), 'error')
  } finally {
    syncing.value = false
  }
}

const program = computed(() => programs.programs.value.find((p) => p.id === selected.value?.exercise_program_id) ?? null)
function choose(id: string) {
  selectedId.value = id
  pendingSync.value = null
  saved.value = false
}
const membersLabel = (n: number) => (n === 1 ? t('1 patient', '1 paciente') : t(`${n} patients`, `${n} pacientes`))
</script>

<template>
  <div data-cy="exercises-type-defaults" :data-ready="types.loading.value ? undefined : 'true'">
    <div v-if="!types.loading.value && types.active.value.length === 0" class="px-4 py-10 text-center text-[13px] text-ink-muted">
      <p>{{ t('No patient types yet.', 'Aún no hay tipos de paciente.') }}</p>
      <UiBtn v-if="can('clinic_config') && can('settings_access')" variant="link" tone="ink" to="/settings/patient-types" class="mt-1.5" data-cy="type-defaults-create">{{ t('Create types in Settings', 'Crear tipos en Ajustes') }}</UiBtn>
      <p v-else class="mt-1">{{ t('Someone who can configure the clinic creates them in Settings.', 'Los crea en Ajustes quien puede configurar la clínica.') }}</p>
    </div>

    <div v-else class="grid grid-cols-1 gap-x-10 gap-y-5 md:grid-cols-[240px_minmax(0,1fr)]">
      <nav :aria-label="t('Patient types', 'Tipos de paciente')">
        <p class="hidden px-2.5 pb-1.5 pt-1 text-[13px] text-ink-muted md:block">{{ t('Patient types', 'Tipos de paciente') }}</p>
        <div class="flex gap-0.5 overflow-x-auto [scrollbar-width:none] md:flex-col">
          <button
            v-for="ty in types.active.value"
            :key="ty.id"
            type="button"
            :aria-current="selectedId === ty.id ? 'true' : undefined"
            class="flex h-9 shrink-0 items-center gap-2.5 rounded-ctl px-2.5 text-left text-[13px] text-ink-900 outline-none focus-visible:shadow-focus touch:h-11"
            :class="selectedId === ty.id ? 'bg-chip-bg2 font-medium' : 'hover:bg-surface-subtle'"
            data-cy="type-defaults-type"
            @click="choose(ty.id)"
          >
            <span class="h-2 w-2 shrink-0 rounded-full" :style="{ background: PATIENT_TYPE_DOT[ty.color] }" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate">{{ ty.name }}</span>
            <span class="tabular-nums font-normal text-ink-muted">{{ ty.members }}</span>
          </button>
        </div>
        <UiBtn v-if="can('clinic_config') && can('settings_access')" variant="link" tone="muted" to="/settings/patient-types" class="mt-2.5 px-2.5" data-cy="type-defaults-create">{{ t('Create types in Settings', 'Crear tipos en Ajustes') }}</UiBtn>
      </nav>

      <section v-if="selected" class="min-w-0">
        <div class="flex items-baseline gap-2.5 pb-1">
          <h2 class="truncate text-[18px] font-semibold tracking-tightTitle text-ink-900">{{ selected.name }}</h2>
          <NuxtLink :to="{ path: '/patients', query: { types: selected.id } }" class="shrink-0 text-[13px] text-ink-muted hover:text-ink-900">{{ membersLabel(selected.members) }}</NuxtLink>
          <UiAutoSaveStatus v-if="saving || saved" class="ml-auto shrink-0" :state="saving ? 'saving' : 'saved'" />
        </div>

        <div class="grid grid-cols-1 gap-x-4 gap-y-2 border-b border-line-row py-3.5 sm:grid-cols-[190px_minmax(0,1fr)]">
          <span class="flex items-center gap-1 self-start text-[13px] text-ink-muted sm:h-10">
            <label for="type-program">{{ t('Programme with the type', 'Programa al poner el tipo') }}</label>
            <UiInfoTip :text="t('Assigned as soon as a patient is given the type. Exercises can be added or removed on each record as usual.', 'Se asigna en cuanto se pone el tipo. En cada ficha se pueden añadir o quitar ejercicios como siempre.')" />
          </span>
          <div class="min-w-0">
            <UiSelect id="type-program" :model-value="selected.exercise_program_id ?? ''" class="w-full max-w-[360px]" :disabled="saving" data-cy="type-defaults-program" @update:model-value="setDefault('exercise_program_id', String($event))">
              <option value="">{{ t('None', 'Ninguno') }}</option>
              <option v-for="p in programs.programs.value" :key="p.id" :value="p.id">{{ p.name }}</option>
            </UiSelect>
            <p v-if="program" class="mt-2 text-[13px] text-ink-muted">{{ program.exercise_program_items.map((i) => i.exercises?.name).filter(Boolean).join(' · ') }}</p>
            <p v-else-if="!programs.loading.value && !programs.programs.value.length" class="mt-2 text-[13px] text-ink-muted">{{ t('Make programmes and schedules in the Library tab.', 'Los programas y pautas se crean en la pestaña Biblioteca.') }}</p>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-x-4 gap-y-2 border-b border-line-row py-3.5 sm:grid-cols-[190px_minmax(0,1fr)]">
          <span class="flex items-center gap-1 text-[13px] text-ink-muted">
            <label for="type-schedule">{{ t('Schedule by visit', 'Pauta por visita') }}</label>
            <UiInfoTip :text="t('Moves on with their visits. Only for patients who are not already following a schedule.', 'Avanza con sus visitas. Solo para quien no siga ya una pauta.')" />
          </span>
          <UiSelect id="type-schedule" :model-value="selected.exercise_schedule_id ?? ''" class="w-full max-w-[360px]" :disabled="saving" data-cy="type-defaults-schedule" @update:model-value="setDefault('exercise_schedule_id', String($event))">
            <option value="">{{ t('None', 'Ninguna') }}</option>
            <option v-for="s in schedules.templates.value" :key="s.id" :value="s.id">{{ s.name }}</option>
          </UiSelect>
        </div>

        <div v-if="selected.members > 0 && (pendingSync === selected.id || selected.exercise_program_id || selected.exercise_schedule_id)" class="grid grid-cols-1 gap-x-4 gap-y-2 border-b border-line-row py-4 text-[13px] sm:grid-cols-[190px_minmax(0,1fr)]" data-cy="type-defaults-sync">
          <span class="flex items-center gap-1 text-ink-muted">
            {{ t('Who already has it', 'Quien ya lo tiene') }}
            <UiInfoTip :text="t('They keep what they had until you bring them up to date. An exercise someone removed by hand does not come back.', 'Siguen con lo que tenían hasta que los pongas al día. Un ejercicio que alguien quitó a mano no vuelve.')" />
          </span>
          <p class="text-ink-900">
            <template v-if="pendingSync === selected.id">{{ t('This change has not reached them yet.', 'Este cambio aún no les ha llegado.') }} </template>
            <UiBtn variant="link" tone="ink" inline :loading="syncing" data-cy="type-defaults-resync" @click="syncNow">{{ selected.members === 1 ? t('Bring the patient up to date', 'Poner al día al paciente') : t(`Bring the ${selected.members} patients up to date`, `Poner al día a los ${selected.members} pacientes`) }}</UiBtn>
          </p>
        </div>

        <div class="grid grid-cols-1 gap-x-4 gap-y-2 border-b border-line-row py-4 text-[13px] sm:grid-cols-[190px_minmax(0,1fr)]">
          <span class="text-ink-muted">{{ t('Documents and messages', 'Documentos y mensajes') }}</span>
          <div class="text-ink-900">
            <p>
              {{ t('With an automation that starts with “Patient type given”.', 'Con una automatización que empiece por «Se pone un tipo de paciente».') }}
              <UiBtn v-if="can('communication_config')" variant="link" tone="ink" inline to="/automations">{{ t('Automations', 'Automatizaciones') }}</UiBtn>
            </p>
            <ul v-if="rulesForSelected.length" class="mt-2 flex flex-col gap-1.5" data-cy="type-defaults-rules">
              <li v-for="r in rulesForSelected" :key="r.id">
                <UiBtn v-if="can('communication_config')" variant="link" tone="ink" inline :to="`/automations/${r.id}`">{{ r.name }}</UiBtn>
                <span v-else>{{ r.name }}</span>
                <span class="text-ink-muted"> · {{ r.trigger?.moment === 'type_added' ? t('when given', 'al ponerlo') : t('when taken away', 'al quitarlo') }}<template v-if="!r.enabled"> · {{ t('off', 'apagada') }}</template></span>
              </li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

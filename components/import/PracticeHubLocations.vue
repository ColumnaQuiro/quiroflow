<script setup lang="ts">
import type { ImportJobStepResult, PracticeHubLocationResult } from '~/utils/importJobReport'

// «Sedes de PracticeHub»: which clinic each PracticeHub location's
// appointments go into (utils/practicehubImport/locations.ts), for a clinic
// whose PracticeHub has more than one location.
//
// The locations come from the newest PracticeHub job whose Appointments step
// has run -- a preview is enough: that step reports each location, its visits,
// its rooms' names and the clinic it went to (chosen here, the same name, or
// the job's clinic). Nothing shows before one has run, or for one location.
//
// `mapping` is what the next job is started with: the locations chosen here
// before, and any changed now. A location left as the import suggested stays
// out of it, so it keeps following its name.
const props = defineProps<{
  /** The job being watched: when one ends, its locations are read again. */
  jobStatus?: string | null
}>()
const mapping = defineModel<Record<string, string> | null>('mapping', { default: null })

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()

const locations = ref<PracticeHubLocationResult[]>([])
const choice = reactive<Record<string, string>>({})

async function load() {
  if (!store.accountId) return
  const { data } = await supabase
    .from('import_jobs')
    .select('results')
    .eq('account_id', store.accountId)
    .eq('source', 'practicehub')
    .filter('results', 'cs', JSON.stringify([{ step: 'appointments' }]))
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const results = ((data?.results ?? []) as unknown as ImportJobStepResult[])
  const found = results.find((r) => r.step === 'appointments')?.locations ?? []
  locations.value = found
  for (const key of Object.keys(choice)) delete choice[key]
  for (const l of found) choice[l.id] = l.clinicId
}

onMounted(() => { load().catch(() => {}) })
watch(() => props.jobStatus, (now, before) => {
  if (before && before !== now && (now === 'done' || now === 'failed' || now === 'cancelled')) load().catch(() => {})
})

const clinics = computed(() => store.clinics)
const shown = computed(() => locations.value.length > 1 && clinics.value.length > 0)

watchEffect(() => {
  if (!shown.value) { mapping.value = null; return }
  const out: Record<string, string> = {}
  for (const l of locations.value) {
    const to = choice[l.id]
    if (to && (l.how === 'chosen' || to !== l.clinicId)) out[l.id] = to
  }
  mapping.value = out
})

const nf = new Intl.NumberFormat('es-ES')
function visitsText(n: number) {
  return t(`${nf.format(n)} visits`, `${nf.format(n)} visitas`)
}
function locationTitle(l: PracticeHubLocationResult) {
  return l.name || t(`Location ${l.id}`, `Sede ${l.id}`)
}
</script>

<template>
  <section v-if="shown" class="space-y-3" data-cy="ph-locations">
    <div class="space-y-1">
      <h3 class="text-[14px] font-medium text-ink-900">{{ t('PracticeHub locations', 'Sedes de PracticeHub') }}</h3>
      <p class="max-w-3xl text-[13px] leading-relaxed text-ink-muted2">
        {{ t('Each location\'s appointments go into the clinic chosen here. Change one, then preview or sync: visits the import put in another clinic move to this one, unless someone moved them by hand.', 'Las citas de cada sede van a la clínica elegida aquí. Cambia una y después previsualiza o sincroniza: las visitas que la importación dejó en otra clínica pasan a esta, salvo las que alguien movió a mano.') }}
      </p>
    </div>
    <ul class="divide-y divide-line-row border-y border-line-row">
      <li v-for="l in locations" :key="l.id" class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3" :data-cy="`ph-location-${l.id}`">
        <div class="min-w-0">
          <p class="text-[14px] text-ink-900">{{ locationTitle(l) }}</p>
          <p class="text-[13px] text-ink-muted">
            {{ visitsText(l.visits) }}<template v-if="l.rooms.length"> · {{ t('Rooms', 'Salas') }}: {{ l.rooms.join(', ') }}</template>
          </p>
        </div>
        <select
          v-model="choice[l.id]"
          :aria-label="t(`Clinic for ${locationTitle(l)}`, `Clínica de ${locationTitle(l)}`)"
          class="h-9 max-w-[260px] rounded-ctl border border-line-control bg-surface px-3 text-[14px] font-normal text-ink-900 focus:border-brand focus:outline-none touch:h-11"
          :data-cy="`ph-location-clinic-${l.id}`"
        >
          <option v-for="c in clinics" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
      </li>
    </ul>
  </section>
</template>

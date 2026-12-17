<script setup lang="ts">
import { ROM_MOVES, ROM_REGIONS, cleanRecord, fractionText, isEmptyRecord, moveName, regionCode, regionName, type RomRecord, type RomRegion } from '../../utils/rangeOfMotion'

// Ficha › Progreso › Movilidad: how the patient's range of motion has
// changed, zone by zone. Two visits on one cross -- the earlier in grey, the
// later in ink with its circles where it hurt -- a sentence saying what got
// better, and a table of the last visits. Beside Postura and Sentadilla in
// PostureSection, or on its own when the clinic has posture switched off.
// Also the staff app's Progreso tab, so imports stay relative and nothing
// here reaches the web's store.
const props = withDefaults(defineProps<{ patientId: string; heading?: boolean }>(), { heading: false })

const t = useT()
const supabase = useSupabaseClient()
interface Visit { id: string; startsAt: string; records: Partial<Record<RomRegion, RomRecord>> }
const visits = ref<Visit[]>([])
const loading = ref(true)
const region = ref<RomRegion>('cx')
const fromId = ref('')
const toId = ref('')

async function load() {
  loading.value = true
  const { data: appts } = await supabase.from('appointments').select('id, starts_at').eq('patient_id', props.patientId).is('deleted_at', null).order('starts_at')
  const list = (appts as { id: string; starts_at: string }[] | null) ?? []
  const byId = new Map<string, Partial<Record<RomRegion, RomRecord>>>()
  for (let i = 0; i < list.length; i += 200) {
    const { data } = await supabase.from('visit_range_of_motion').select('appointment_id, region, ranges, painful').in('appointment_id', list.slice(i, i + 200).map((a) => a.id))
    for (const r of (data as { appointment_id: string; region: RomRegion; ranges: unknown; painful: unknown }[] | null) ?? []) {
      const rec = cleanRecord(r)
      if (isEmptyRecord(rec)) continue
      byId.set(r.appointment_id, { ...byId.get(r.appointment_id), [r.region]: rec })
    }
  }
  visits.value = list.filter((a) => byId.has(a.id)).map((a) => ({ id: a.id, startsAt: a.starts_at, records: byId.get(a.id)! }))
  region.value = ROM_REGIONS.find((r) => visits.value.some((v) => v.records[r])) ?? 'cx'
  loading.value = false
}
watch(() => props.patientId, load, { immediate: true })

/** The visits that marked this zone, oldest first. */
const inZone = computed(() => visits.value.filter((v) => v.records[region.value]))
watch(
  inZone,
  (list) => {
    fromId.value = list[0]?.id ?? ''
    toId.value = list[list.length - 1]?.id ?? ''
  },
  { immediate: true },
)
const from = computed(() => inZone.value.find((v) => v.id === fromId.value) ?? null)
const to = computed(() => inZone.value.find((v) => v.id === toId.value) ?? null)
const comparing = computed(() => !!from.value && !!to.value && from.value.id !== to.value.id)

const day = (iso: string) => new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short' }).replace('.', '')
const dayYear = (iso: string) => new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', year: 'numeric' })

// "Since 12 Nov: better in 3 movements, the same in 2, worse in 1."
const verdict = computed(() => {
  if (!comparing.value) return ''
  const a = from.value!.records[region.value]!, b = to.value!.records[region.value]!
  let better = 0, same = 0, worse = 0
  for (const m of ROM_MOVES) {
    const x = a.ranges[m], y = b.ranges[m]
    if (x === undefined || y === undefined) continue
    if (y > x) better++
    else if (y < x) worse++
    else same++
  }
  const parts = [
    better ? t(`better in ${better}`, `mejor en ${better}`) : '',
    same ? t(`the same in ${same}`, `igual en ${same}`) : '',
    worse ? t(`worse in ${worse}`, `peor en ${worse}`) : '',
  ].filter(Boolean)
  return parts.length ? t(`Since ${day(from.value!.startsAt)}: ${parts.join(', ')} of the movements.`, `Desde el ${day(from.value!.startsAt)}: ${parts.join(', ')} de los movimientos.`) : ''
})

// The table: the first visit and the last three, so it fits.
const columns = computed(() => {
  const list = inZone.value
  return list.length <= 4 ? list : [list[0]!, ...list.slice(-3)]
})
function cell(v: Visit, m: (typeof ROM_MOVES)[number]): string {
  const rec = v.records[region.value]
  if (!rec) return '—'
  const x = rec.ranges[m]
  const base = x === undefined ? '—' : fractionText(x, t)
  return rec.painful.includes(m) ? `${base} · ${t('pain', 'dolor')}` : base
}
const hasZone = (r: RomRegion) => visits.value.some((v) => v.records[r])
const selectClass = 'h-9 rounded-ctl border border-line-control bg-surface px-2.5 text-[13px] text-ink-900 touch:h-11'
</script>

<template>
  <section class="flex flex-col gap-4" data-cy="rom-progress" :data-ready="loading ? undefined : 'true'">
    <h3 v-if="heading" class="text-[15px] font-semibold text-ink-900">{{ t('Range of motion', 'Movilidad') }}</h3>
    <div v-if="loading" class="h-56 w-full animate-pulse rounded-card bg-surface-subtle" />
    <p v-else-if="!visits.length" class="rounded-card border border-dashed border-line-control p-6 text-center text-[13.5px] text-ink-muted" data-cy="rom-progress-empty">
      {{ t('No range of motion marked yet. It is marked beside the note on My Day.', 'Aún no hay movilidad marcada. Se marca junto a la nota en Mi día.') }}
    </p>
    <template v-else>
      <div class="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div class="flex gap-4 text-[14px]" role="group" :aria-label="t('Zone', 'Zona')">
          <button
            v-for="r in ROM_REGIONS"
            :key="r"
            type="button"
            class="touch:min-h-11"
            :class="region === r ? 'font-semibold text-ink-900' : hasZone(r) ? 'text-ink-muted hover:text-ink-900' : 'cursor-default text-ink-faint'"
            :aria-pressed="region === r"
            :disabled="!hasZone(r)"
            :title="regionName(r, t)"
            :data-cy="`rom-progress-region-${r}`"
            @click="region = r"
          >{{ regionCode(r) }}</button>
        </div>
        <div v-if="inZone.length > 1" class="flex flex-wrap items-center gap-2 text-[13px] text-ink-muted">
          <span>{{ t('Comparing', 'Comparando') }}</span>
          <select v-model="fromId" :class="selectClass" :aria-label="t('From', 'Desde')" data-cy="rom-progress-from">
            <option v-for="v in inZone" :key="v.id" :value="v.id">{{ dayYear(v.startsAt) }}</option>
          </select>
          <span>{{ t('with', 'con') }}</span>
          <select v-model="toId" :class="selectClass" :aria-label="t('To', 'Hasta')" data-cy="rom-progress-to">
            <option v-for="v in inZone" :key="v.id" :value="v.id">{{ dayYear(v.startsAt) }}</option>
          </select>
        </div>
      </div>

      <div class="flex flex-col gap-6 md:flex-row md:items-start">
        <div class="flex w-full max-w-[380px] flex-col gap-3 self-center md:self-start">
          <RomCross
            v-if="to"
            :record="to.records[region]!"
            :previous="comparing ? from!.records[region]! : null"
            :label="t(`Range of motion, ${regionName(region, t)}, ${day(to.startsAt)}`, `Rango de movimiento, ${regionName(region, t)}, ${day(to.startsAt)}`)"
          />
          <div class="flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 text-[12.5px] text-ink-muted">
            <span v-if="comparing" class="flex items-center gap-1.5"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M2 10l8-8" class="stroke-ink-faint" stroke-width="2" stroke-linecap="round" /></svg>{{ day(from!.startsAt) }}</span>
            <span v-if="to" class="flex items-center gap-1.5"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M2 10l8-8" class="stroke-ink-900" stroke-width="2" stroke-linecap="round" /></svg>{{ day(to.startsAt) }}</span>
            <span class="flex items-center gap-1.5"><span class="h-3 w-3 rounded-full border-2 border-brand" aria-hidden="true" />{{ t('Hurts', 'Duele') }}</span>
          </div>
        </div>
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <p v-if="verdict" class="text-[14px] text-ink-900" data-cy="rom-progress-verdict">{{ verdict }}</p>
          <div class="overflow-x-auto">
            <table class="w-full min-w-[420px] text-left" data-cy="rom-progress-table">
              <thead>
                <tr class="border-b border-line">
                  <th class="py-2 pr-3 text-[12.5px] font-normal text-ink-muted">{{ t('Movement', 'Movimiento') }}</th>
                  <th v-for="v in columns" :key="v.id" class="py-2 pr-3 text-[12.5px] font-normal tabular-nums text-ink-muted">{{ day(v.startsAt) }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="m in ROM_MOVES" :key="m" class="border-b border-line-row">
                  <td class="py-2 pr-3 text-[13.5px] text-ink-900">{{ moveName(m, t) }}</td>
                  <td v-for="v in columns" :key="v.id" class="py-2 pr-3 text-[13.5px] tabular-nums text-ink-700">{{ cell(v, m) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

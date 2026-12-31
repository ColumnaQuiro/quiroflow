<script setup lang="ts">
import { ROM_MOVES, ROM_REGIONS, cleanRecord, fractionText, isEmptyRecord, moveName, moveShort, regionName, type RomRecord, type RomRegion } from '../../utils/rangeOfMotion'

// Ficha › Progreso › Movilidad: how the patient's range of motion has
// changed, zone by zone. Two visits on one cross -- the earlier in grey, the
// later in ink with its circles where it hurt -- a sentence saying what got
// better, and a table of the last visits. A tab of the record's Valoraciones
// (components/patients/ProgressTab.vue) and of My Day's history panel.
// Also the staff app's Progreso tab, so imports stay relative and nothing
// here reaches the web's store.
const props = defineProps<{ patientId: string }>()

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

// "Better in 5 of 6 movements. The same in 1. Still hurts: left rot."
const verdict = computed(() => {
  if (!comparing.value) return null
  const a = from.value!.records[region.value]!, b = to.value!.records[region.value]!
  let better = 0, same = 0, worse = 0
  for (const m of ROM_MOVES) {
    const x = a.ranges[m], y = b.ranges[m]
    if (x === undefined || y === undefined) continue
    if (y > x) better++
    else if (y < x) worse++
    else same++
  }
  const n = better + same + worse
  const said = [
    better ? t(`Better in ${better} of ${n} movements.`, `Mejor en ${better} de ${n} movimientos.`) : '',
    worse ? t(`Worse in ${worse}.`, `Peor en ${worse}.`) : '',
    same ? t(`The same in ${same}.`, `Igual en ${same}.`) : '',
  ].filter(Boolean)
  const list = (moves: readonly (typeof ROM_MOVES)[number][]) => new Intl.ListFormat(t('en-GB', 'es-ES'), { style: 'long', type: 'conjunction' }).format(moves.map((m) => moveShort(m, t))).replace(/\.$/, '') // «rot.» already ends the sentence
  const still = b.painful.filter((m) => a.painful.includes(m))
  const now = b.painful.filter((m) => !a.painful.includes(m))
  if (still.length) said.push(t(`Still hurts: ${list(still)}.`, `Aún duele: ${list(still)}.`))
  if (now.length) said.push(t(`Hurts now: ${list(now)}.`, `Ahora duele: ${list(now)}.`))
  return said.length ? { main: said[0]!, rest: said.slice(1).join(' ') } : null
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
  return rec.painful.includes(m) ? t(`${base}, hurts`, `${base}, duele`) : base
}
const zones = computed(() => ROM_REGIONS.map((r) => ({ value: r, label: regionName(r, t), disabled: !visits.value.some((v) => v.records[r]), cy: `rom-progress-region-${r}` })))
</script>

<template>
  <section class="flex flex-col gap-6" data-cy="rom-progress" :data-ready="loading ? undefined : 'true'">
    <div v-if="loading" class="h-56 w-full animate-pulse rounded-card bg-surface-subtle" />
    <p v-else-if="!visits.length" class="py-6 text-[13.5px] text-ink-muted" data-cy="rom-progress-empty">
      {{ t('No range of motion marked yet. It is marked beside the note on My Day.', 'Aún no hay movilidad marcada. Se marca junto a la nota en Mi día.') }}
    </p>
    <template v-else>
      <div class="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-b border-line-divider pb-3">
        <PostureTextTabs v-model="region" :label="t('Zone', 'Zona')" :options="zones" />
        <PostureDatePair v-model:from="fromId" v-model:to="toId" class="w-full sm:w-auto" :items="inZone.map((v) => ({ id: v.id, at: v.startsAt }))" cy="rom-progress" />
      </div>

      <div class="flex w-full max-w-[380px] flex-col gap-3">
        <RomCross
          v-if="to"
          :record="to.records[region]!"
          :previous="comparing ? from!.records[region]! : null"
          :label="t(`Range of motion, ${regionName(region, t)}, ${day(to.startsAt)}`, `Rango de movimiento, ${regionName(region, t)}, ${day(to.startsAt)}`)"
        />
        <div class="flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 text-[12.5px] text-ink-muted">
          <span v-if="to" class="flex items-center gap-1.5"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M2 10l8-8" class="stroke-ink-900" stroke-width="2" stroke-linecap="round" /></svg>{{ day(to.startsAt) }}</span>
          <span v-if="comparing" class="flex items-center gap-1.5"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M2 10l8-8" class="stroke-ink-faint" stroke-width="2" stroke-linecap="round" /></svg>{{ day(from!.startsAt) }}</span>
          <span class="flex items-center gap-1.5"><span class="h-3 w-3 rounded-full border-2 border-danger-text" aria-hidden="true" />{{ t('Hurts', 'Duele') }}</span>
        </div>
      </div>

      <div class="flex flex-col gap-2">
        <p v-if="verdict" class="text-[14px] text-ink-muted" data-cy="rom-progress-verdict"><span class="font-medium text-ink-900">{{ verdict.main }}</span> {{ verdict.rest }}</p>
        <table class="w-full text-[13.5px]" data-cy="rom-progress-table">
          <thead>
            <tr class="border-b border-line-divider text-[12.5px] text-ink-muted">
              <th scope="col" class="py-2 pr-2 text-left font-normal">{{ t('Movement', 'Movimiento') }}</th>
              <th v-for="(v, i) in columns" :key="v.id" scope="col" class="whitespace-nowrap py-2 pl-2 text-right font-normal tabular-nums sm:pl-4" :class="i > 0 && i < columns.length - 1 ? 'max-sm:hidden' : ''">{{ day(v.startsAt) }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="m in ROM_MOVES" :key="m" class="border-b border-line-divider">
              <td class="py-2.5 pr-2 text-ink-900">{{ moveName(m, t) }}</td>
              <td v-for="(v, i) in columns" :key="v.id" class="whitespace-nowrap py-2.5 pl-2 text-right tabular-nums sm:pl-4" :class="[i === 0 && columns.length > 1 ? 'text-ink-muted' : 'text-ink-900', i > 0 && i < columns.length - 1 ? 'max-sm:hidden' : '']">{{ cell(v, m) }}</td>
            </tr>
          </tbody>
        </table>
        <p class="text-[12.5px] text-ink-muted">{{ t('Marked beside the note on My Day.', 'Se marca junto a la nota en Mi día.') }}</p>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { ROM_MOVES, ROM_REGIONS, ROM_STEPS, cleanRecord, fractionText, isEmptyRecord, moveName, regionCode, regionName, type RomMove, type RomRecord, type RomRegion } from '../../utils/rangeOfMotion'

// Range of motion for one visit (visit_range_of_motion): the cross for each
// zone (CX, DX, LX), marked in quarters by tapping the line or the buttons
// under it, "Dolor" for a circle where it hurts, and in grey where the
// patient was the last time that zone was marked. Saved as it is tapped, one
// row per zone. Opened from beside the note on My Day and in the staff app's
// visit screen (canvas Fyh9H8Xf…).
//
// Every change the practitioner makes is emitted (`change`), so the note
// beside it can keep its "Movilidad CX: …" line in step. Loading emits
// nothing: opening a visit marked before must not rewrite its note.
const props = defineProps<{ appointmentId: string; accountId: string; teamMemberId: string | null; editable: boolean }>()
const emit = defineEmits<{ change: [region: RomRegion, record: RomRecord]; loaded: [records: Partial<Record<RomRegion, RomRecord>>] }>()

const t = useT()
const supabase = useSupabaseClient()
const empty = (): RomRecord => ({ ranges: {}, painful: [] })

const records = ref<Partial<Record<RomRegion, RomRecord>>>({})
const previous = ref<Partial<Record<RomRegion, { record: RomRecord; day: string }>>>({})
const region = ref<RomRegion>('cx')
const showPrevious = ref(true)
const loading = ref(true)
const saveError = ref('')

async function load() {
  loading.value = true
  const [{ data: mine }, { data: appt }] = await Promise.all([
    supabase.from('visit_range_of_motion').select('region, ranges, painful').eq('appointment_id', props.appointmentId),
    supabase.from('appointments').select('patient_id, starts_at').eq('id', props.appointmentId).maybeSingle(),
  ])
  const own: Partial<Record<RomRegion, RomRecord>> = {}
  for (const r of (mine as { region: RomRegion; ranges: unknown; painful: unknown }[] | null) ?? []) own[r.region] = cleanRecord(r)
  records.value = own
  // Open on the first zone with marks, else cervical.
  region.value = ROM_REGIONS.find((r) => !isEmptyRecord(own[r])) ?? 'cx'
  previous.value = {}
  const a = appt as { patient_id: string | null; starts_at: string } | null
  if (a?.patient_id) {
    // The patient's visits before this one, newest first, and for each zone the first of them that marked it.
    const { data: before } = await supabase.from('appointments').select('id, starts_at').eq('patient_id', a.patient_id).lt('starts_at', a.starts_at).is('deleted_at', null).order('starts_at', { ascending: false }).limit(30)
    const visits = (before as { id: string; starts_at: string }[] | null) ?? []
    if (visits.length) {
      const { data: rows } = await supabase.from('visit_range_of_motion').select('appointment_id, region, ranges, painful').in('appointment_id', visits.map((v) => v.id))
      const list = (rows as { appointment_id: string; region: RomRegion; ranges: unknown; painful: unknown }[] | null) ?? []
      const prev: Partial<Record<RomRegion, { record: RomRecord; day: string }>> = {}
      for (const r of ROM_REGIONS) {
        const hit = visits.find((v) => list.some((x) => x.appointment_id === v.id && x.region === r && !isEmptyRecord(cleanRecord(x))))
        const row = hit && list.find((x) => x.appointment_id === hit.id && x.region === r)
        if (hit && row) prev[r] = { record: cleanRecord(row), day: hit.starts_at }
      }
      previous.value = prev
    }
  }
  loading.value = false
  emit('loaded', { ...records.value })
}
watch(() => props.appointmentId, load, { immediate: true })

const current = computed(() => records.value[region.value] ?? empty())
const prevHere = computed(() => previous.value[region.value] ?? null)
const prevDay = computed(() => (prevHere.value ? new Date(prevHere.value.day).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short' }).replace('.', '') : ''))

// Saved per change, one zone at a time in order, so the last tap wins.
let chain: Promise<void> = Promise.resolve()
function commit(next: RomRecord) {
  if (!props.editable) return
  const r = region.value
  records.value = { ...records.value, [r]: next }
  emit('change', r, next)
  const snapshot = { ranges: { ...next.ranges }, painful: [...next.painful] }
  chain = chain.then(async () => {
    saveError.value = ''
    const { error } = isEmptyRecord(snapshot)
      ? await supabase.from('visit_range_of_motion').delete().eq('appointment_id', props.appointmentId).eq('region', r)
      : await supabase
          .from('visit_range_of_motion')
          .upsert({ account_id: props.accountId, appointment_id: props.appointmentId, region: r, ranges: snapshot.ranges, painful: snapshot.painful, updated_by: props.teamMemberId, updated_at: new Date().toISOString() } as never, { onConflict: 'appointment_id,region' })
    if (error) saveError.value = t("Couldn't save the range of motion. Try again.", 'No se ha podido guardar la movilidad. Inténtalo de nuevo.')
  })
}
function setMove(m: RomMove, v: number) {
  const c = current.value
  commit({ ranges: { ...c.ranges, [m]: v }, painful: [...c.painful] })
}
function togglePain(m: RomMove) {
  const c = current.value
  commit({ ranges: { ...c.ranges }, painful: c.painful.includes(m) ? c.painful.filter((x) => x !== m) : ROM_MOVES.filter((x) => x === m || c.painful.includes(x)) })
}
function allNormal() {
  commit({ ranges: Object.fromEntries(ROM_MOVES.map((m) => [m, 1])), painful: [] })
}
function sameAsLast() {
  if (prevHere.value) commit({ ranges: { ...prevHere.value.record.ranges }, painful: [...prevHere.value.record.painful] })
}
function clearZone() {
  commit(empty())
}

const marked = (r: RomRegion) => !isEmptyRecord(records.value[r])
const optClass = (on: boolean) =>
  `h-10 min-w-[42px] rounded-ctlSm px-2 text-[14px] tabular-nums ${on ? 'bg-ink-900 font-medium text-surface' : 'border border-line-control bg-surface text-ink-900 hover:bg-surface-subtle'} ${props.editable ? '' : 'cursor-default'}`
const painClass = (on: boolean) =>
  `inline-flex h-10 items-center gap-2 rounded-ctlSm bg-surface px-3 text-[14px] ${on ? 'border-[1.5px] border-brand text-brand-text' : 'border border-line-control text-ink-900 hover:bg-surface-subtle'} ${props.editable ? '' : 'cursor-default'}`
const linkClass = 'text-[13px] text-ink-900 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900 disabled:text-ink-muted2 disabled:no-underline'
</script>

<template>
  <div class="flex flex-col gap-4" data-cy="rom-panel" :data-ready="loading ? undefined : 'true'">
    <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
      <div class="flex gap-1.5" role="group" :aria-label="t('Zone', 'Zona')">
        <button
          v-for="r in ROM_REGIONS"
          :key="r"
          type="button"
          :class="optClass(region === r)"
          class="relative !min-w-[52px]"
          :aria-pressed="region === r"
          :title="regionName(r, t)"
          :data-cy="`rom-region-${r}`"
          @click="region = r"
        >
          {{ regionCode(r) }}
          <span v-if="marked(r) && region !== r" class="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-ink-900" :aria-label="t('marked', 'marcada')" />
        </button>
      </div>
      <span class="text-[13px] text-ink-muted">{{ regionName(region, t) }}</span>
    </div>

    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
      <label v-if="prevHere" class="flex items-center gap-2 text-ink-700">
        <input v-model="showPrevious" type="checkbox" class="h-4 w-4" data-cy="rom-show-previous" />
        {{ t(`See last time (${prevDay})`, `Ver la última vez (${prevDay})`) }}
      </label>
      <template v-if="editable">
        <button v-if="prevHere && isEmptyRecord(current)" type="button" :class="linkClass" data-cy="rom-same-as-last" @click="sameAsLast">{{ t('Same as last time', 'Igual que la última') }}</button>
        <button type="button" :class="linkClass" data-cy="rom-all-normal" @click="allNormal">{{ t('All normal', 'Todo normal') }}</button>
        <button type="button" :class="linkClass" :disabled="isEmptyRecord(current)" data-cy="rom-clear" @click="clearZone">{{ t('Clear', 'Borrar') }}</button>
      </template>
    </div>

    <div v-if="loading" class="mx-auto aspect-[360/290] w-full max-w-[340px] animate-pulse rounded-card bg-surface-subtle" />
    <RomCross
      v-else
      class="mx-auto w-full max-w-[340px]"
      :record="current"
      :previous="showPrevious ? prevHere?.record ?? null : null"
      :editable="editable"
      :label="t(`Range of motion, ${regionName(region, t)}`, `Rango de movimiento, ${regionName(region, t)}`)"
      @set="setMove"
    />

    <div class="flex flex-col">
      <div v-for="m in ROM_MOVES" :key="m" class="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line-row py-2.5" :data-cy="`rom-row-${m}`">
        <span class="w-full text-[14px] text-ink-900 sm:w-[150px]">{{ moveName(m, t) }}</span>
        <div class="flex gap-1.5" role="group" :aria-label="moveName(m, t)">
          <button
            v-for="s in ROM_STEPS"
            :key="s"
            type="button"
            :class="optClass(current.ranges[m] === s)"
            :aria-pressed="current.ranges[m] === s"
            :disabled="!editable"
            :data-cy="`rom-step-${m}-${s * 4}`"
            @click="setMove(m, s)"
          >{{ s === 1 ? t('Normal', 'Normal') : fractionText(s, t) }}</button>
        </div>
        <button type="button" :class="painClass(current.painful.includes(m))" :aria-pressed="current.painful.includes(m)" :disabled="!editable" :data-cy="`rom-pain-${m}`" @click="togglePain(m)">
          <span class="h-2.5 w-2.5 rounded-full border-2 border-brand" aria-hidden="true" />{{ t('Pain', 'Dolor') }}
        </button>
      </div>
    </div>

    <p v-if="saveError" role="alert" class="text-[13px] text-danger-text">{{ saveError }}</p>
    <p class="text-[13px] leading-relaxed text-ink-muted">{{ t('Tap the line or pick the fraction; a circle on the cross means it hurts. Saved with this visit and shown in the patient\'s Progress.', 'Toca la línea o elige la fracción; un círculo en la cruz es que duele. Se guarda con esta visita y sale en Ficha › Progreso.') }}</p>
  </div>
</template>

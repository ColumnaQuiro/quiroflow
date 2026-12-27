<script setup lang="ts">
// "Bloquear tiempo" on the agenda: the web's availability block
// (components/calendar/AvailabilityBlockModal.vue) as a sheet, to make one
// and, from a tap on its tile, to change or remove it. The same rows, read
// and written in the CLINIC's time zone (utils/blockRows), so a block set from
// a phone abroad still closes the right hours.
//
// Tipo › "Franja" is not a block: a named, coloured stretch painted behind
// the visits, kept in calendar_bands. Changing Tipo between the two moves the
// row from one table to the other.
//
// A repeated one is a row per day sharing series_id. Changing or removing one
// of a series asks what the web asks: only this one, or the whole series.
//
// Someone who sees only their own diary can only block their own time; a
// whole-clinic closure is for whoever sees the whole clinic.
//
// Visits already booked inside the time are listed before saving, as on the
// web (components/calendar/BlockClashes.vue), and the button becomes "Block
// anyway": a block moves and cancels nothing, they stay booked.
import { appointmentsUnderBlock } from '../../utils/moveClash'
import { BLOCK_KINDS, blockKindOf, type BlockKind } from '../../utils/blockKinds'
import { BLOCK_COLORS } from '../../utils/calendarPalette'
import { blockRangeOn, blockTimesOf, shiftedSeries, type BlockTimes, type EditedBlock } from '../utils/blockRows'

const props = defineProps<{
  date: string
  /** HH:MM to start from (a slot held on the timeline). */
  time?: string | null
  practitionerId?: string | null
  practitioners: { id: string; full_name: string }[]
  rooms?: { id: string; name: string }[]
  /** Changing this one instead of making another. */
  block?: EditedBlock | null
}>()
const emit = defineEmits<{ saved: [message: string]; close: [] }>()

const supabase = useSupabaseClient()
const t = useT()
const { ask } = useAppConfirm()
const { context, ownDiaryOnly } = usePractitionerContext()
const tz = computed(() => context.value?.timeZone ?? DEFAULT_CLINIC_TIMEZONE)

function plusHour(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${String(Math.min(23, h + 1)).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}
const saved = props.block ? blockTimesOf(props.block, tz.value) : null
const day = ref(saved?.day ?? props.date)
const endDay = ref(saved?.endDay ?? props.date)
const wholeDay = ref(saved?.wholeDay ?? false)
const from = ref(saved && !saved.wholeDay ? saved.from : (props.time ?? '13:00'))
const to = ref(saved && !saved.wholeDay ? saved.to : plusHour(from.value))
// The end date is asked for when it can differ: a whole day, or a saved block
// that runs over several.
const severalDays = computed(() => wholeDay.value || (!!saved && saved.endDay !== saved.day))
watch(day, (d, before) => {
  if (!severalDays.value || endDay.value < d || endDay.value === before) endDay.value = d
})
watch(wholeDay, (on) => {
  if (!on && !severalDays.value) endDay.value = day.value
})
const times = computed<BlockTimes>(() => ({ day: day.value, endDay: severalDays.value ? endDay.value : day.value, wholeDay: wholeDay.value, from: from.value, to: to.value }))
const range = computed(() => (day.value ? blockRangeOn(day.value, times.value, tz.value) : null))

// Their own diary by default when they have one; otherwise the column it was
// opened from, or the whole clinic.
const me = context.value?.teamMemberId ?? ''
const who = ref<string>(props.block ? (props.block.practitioner_id ?? '') : ownDiaryOnly.value ? me : (props.practitionerId ?? (props.practitioners.some((p) => p.id === me) ? me : '')))
const room = ref(props.block?.room_id ?? '')
const note = ref(props.block?.note ?? '')
const color = ref(props.block?.color ?? '')
const error = ref('')
const saving = ref(false)

type Kind = BlockKind | 'band'
const KINDS: { value: Kind; en: string; es: string }[] = [...BLOCK_KINDS, { value: 'band', en: 'Band (does not block)', es: 'Franja (no bloquea)' }]
const kind = ref<Kind>(props.block?.band ? 'band' : blockKindOf(props.block?.kind))
const isBand = computed(() => kind.value === 'band')

const options = computed(() => {
  if (ownDiaryOnly.value && context.value) return [{ id: context.value.teamMemberId, full_name: context.value.fullName }]
  // Somebody no longer at this clinic keeps the block that is theirs.
  const listed = props.practitioners
  return who.value && !listed.some((p) => p.id === who.value) ? [...listed, { id: who.value, full_name: t('Another practitioner', 'Otro profesional') }] : listed
})

// -- One table or the other ----------------------------------------------------
type BlockTable = 'availability_blocks' | 'calendar_bands'
const table = computed<BlockTable>(() => (isBand.value ? 'calendar_bands' : 'availability_blocks'))
const originalTable: BlockTable = props.block?.band ? 'calendar_bands' : 'availability_blocks'
// The two share every column written here but `kind`; typed as the wider one.
const rowsOf = (name: BlockTable) => supabase.from(name as 'availability_blocks')

// -- An existing series ----------------------------------------------------------
const seriesId = props.block?.series_id ?? null
const scope = ref<'one' | 'all'>('one')
const seriesCount = ref(0)
if (seriesId) {
  rowsOf(originalTable)
    .select('id', { count: 'exact', head: true })
    .eq('series_id', seriesId)
    .then(({ count }) => (seriesCount.value = count ?? 0))
}
const inSeries = computed(() => !!seriesId && seriesCount.value > 1)
const wholeSeries = computed(() => inSeries.value && scope.value === 'all')

// -- A new one that repeats --------------------------------------------------------
const repeatDays = ref<string[]>([day.value])

interface UnderBlock {
  id: string
  starts_at: string
  ends_at: string
  practitioner_id: string | null
  room_id: string | null
  clinic_id: string | null
  status: string | null
  deleted_at: string | null
  patients: { first_name: string; last_name: string | null } | null
}
const clinicId = computed(() => props.block?.clinic_id ?? context.value?.clinicId ?? null)
const clashes = ref<UnderBlock[]>([])
let run = 0
async function checkClashes() {
  const mine = ++run
  const c = context.value
  const r = range.value
  if (!c || !r || isBand.value || r.ends_at <= r.starts_at) {
    clashes.value = []
    return
  }
  let q = supabase
    .from('appointments')
    .select('id, starts_at, ends_at, practitioner_id, room_id, clinic_id, status, deleted_at, patients(first_name, last_name)')
    .eq('account_id', c.accountId)
    .is('deleted_at', null)
    .not('status', 'in', '(cancelled,no_show)')
    .lt('starts_at', r.ends_at)
    .gt('ends_at', r.starts_at)
    .order('starts_at')
    .limit(100)
  if (who.value) q = q.eq('practitioner_id', who.value)
  else if (clinicId.value) q = q.eq('clinic_id', clinicId.value)
  const { data } = await q
  if (mine !== run) return
  clashes.value = appointmentsUnderBlock({ practitionerId: who.value || null, roomId: room.value || null, clinicId: clinicId.value, startsAt: r.starts_at, endsAt: r.ends_at }, (data as unknown as UnderBlock[] | null) ?? [])
}
let timer: ReturnType<typeof setTimeout> | undefined
watch([range, who, room, isBand, () => context.value?.accountId], () => {
  clearTimeout(timer)
  timer = setTimeout(checkClashes, 250)
}, { immediate: true })
onBeforeUnmount(() => clearTimeout(timer))
const clashName = (v: UnderBlock) => fullNameOf(v.patients) || t('Patient', 'Paciente')

type Written = { error: { message: string } | null; data?: { id: string }[] | null }
// A write the role is not allowed answers with no rows and no error.
const refused = () => ({ message: t("It wasn't saved: your role can't change it.", 'No se ha guardado: tu rol no puede cambiarlo.') })
async function save() {
  if (!context.value || saving.value) return
  error.value = ''
  const r = range.value
  if (!r || r.ends_at <= r.starts_at) {
    error.value = t('End must be after start.', 'La hora de fin debe ser posterior a la de inicio.')
    return
  }
  // The rule is not finished: BlockRepeatFields says what is missing.
  if (!props.block && !repeatDays.value.length) return
  saving.value = true
  const fields = {
    account_id: context.value.accountId,
    clinic_id: clinicId.value,
    room_id: room.value || null,
    practitioner_id: who.value || null,
    ...(isBand.value ? {} : { kind: kind.value as BlockKind }),
    note: note.value.trim() || null,
    color: color.value || null,
    created_by: context.value.teamMemberId,
  }
  let result: Written
  const moved = !!props.block && table.value !== originalTable
  if (props.block && wholeSeries.value) {
    const { data: rows, error: readError } = await rowsOf(originalTable).select('id, starts_at').eq('series_id', seriesId!)
    if (readError || !rows) result = { error: readError ?? { message: t('Could not read the series.', 'No se pudo leer la serie.') } }
    else {
      const next = shiftedSeries(rows, props.block, times.value, tz.value).map((x) => ({ ...x, ...fields, series_id: seriesId }))
      result = moved ? await moveRows(next, () => rowsOf(originalTable).delete().eq('series_id', seriesId!)) : await rowsOf(table.value).upsert(next as never, { onConflict: 'id' })
    }
  } else if (props.block) {
    const id = props.block.id
    if (moved) result = await moveRows([{ id, ...fields, ...r }], () => rowsOf(originalTable).delete().eq('id', id))
    else {
      result = await rowsOf(table.value).update({ ...fields, ...r } as never).eq('id', id).select('id')
      if (!result.error && !result.data?.length) result = { error: refused() }
    }
  } else if (repeatDays.value.length > 1) {
    const series = crypto.randomUUID()
    result = await rowsOf(table.value).insert(repeatDays.value.map((d) => ({ ...fields, series_id: series, ...blockRangeOn(d, times.value, tz.value) })) as never)
  } else {
    result = await rowsOf(table.value).insert({ ...fields, ...r } as never)
  }
  saving.value = false
  if (result.error) {
    error.value = result.error.message
    return
  }
  emit('saved', props.block ? t('Saved.', 'Guardado.') : isBand.value ? t('Band added.', 'Franja añadida.') : t('Time blocked.', 'Tiempo bloqueado.'))
}

// A block turned into a band (or back): written to its new table first, then
// taken from the old one, so a refused write loses nothing. Same ids.
async function moveRows(rows: Record<string, unknown>[], removeOld: () => PromiseLike<{ error: { message: string } | null }>): Promise<Written> {
  const { error: insertError } = await rowsOf(table.value).insert(rows as never)
  return insertError ? { error: insertError } : await removeOld()
}

async function remove() {
  if (!props.block || saving.value) return
  const band = !!props.block.band
  const title = wholeSeries.value
    ? band
      ? t(`Remove all ${seriesCount.value} bands in this series?`, `¿Eliminar las ${seriesCount.value} franjas de esta serie?`)
      : t(`Remove all ${seriesCount.value} blocks in this series?`, `¿Eliminar los ${seriesCount.value} bloqueos de esta serie?`)
    : band
      ? t('Remove this band?', '¿Eliminar esta franja?')
      : t('Remove this block?', '¿Eliminar este bloqueo?')
  if (!(await ask({ title, confirmLabel: t('Remove', 'Eliminar'), danger: true }))) return
  saving.value = true
  const q = rowsOf(originalTable).delete()
  const { data, error: e } = await (wholeSeries.value ? q.eq('series_id', seriesId!) : q.eq('id', props.block.id)).select('id')
  saving.value = false
  if (e || !data?.length) {
    error.value = e?.message ?? refused().message
    return
  }
  emit('saved', band ? t('Band removed.', 'Franja eliminada.') : t('Block removed.', 'Bloqueo eliminado.'))
}

const title = computed(() =>
  props.block ? (isBand.value ? t('Edit band', 'Editar franja') : t('Edit block', 'Editar bloqueo')) : isBand.value ? t('New band', 'Nueva franja') : t('Block time', 'Bloquear tiempo'),
)
const label = 'flex min-w-0 flex-col gap-1 text-[13px] font-normal text-ink-muted'
const field = 'h-11 w-full min-w-0 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900'
</script>

<template>
  <AppSheet :label="title" :width="440" as="form" cy="block-time-sheet" @submit.prevent="save" @close="emit('close')">
    <p class="text-[17px] font-semibold text-ink-900">{{ title }}</p>
    <p class="-mt-1.5 text-[13px] leading-snug text-ink-muted" data-cy="block-hint">
      {{ isBand ? t('Painted behind the visits with its name. Visits can still be booked on it.', 'Se pinta detrás de las citas con su nombre. Se puede seguir reservando encima.') : t('Nothing can be booked in it, online or at the desk.', 'No se puede reservar en ese tiempo, ni online ni desde recepción.') }}
    </p>

    <!-- One of a series: which of them this changes -->
    <div v-if="inSeries" role="radiogroup" :aria-label="t('Apply to', 'Aplicar a')" class="border-y border-line" data-cy="block-series-scope">
      <p class="pt-2.5 text-[13px] text-ink-muted">{{ block?.band ? t(`This band repeats: it is one of ${seriesCount}.`, `Esta franja se repite: es una de ${seriesCount}.`) : t(`This block repeats: it is one of ${seriesCount}.`, `Este bloqueo se repite: es uno de ${seriesCount}.`) }}</p>
      <label v-for="s in ['one', 'all'] as const" :key="s" class="flex min-h-11 items-center justify-between gap-3 text-[15px] text-ink-900" :class="s === 'all' ? 'border-t border-line-row' : ''">
        {{ s === 'one' ? t('Only this one', 'Solo este') : t('The whole series', 'Toda la serie') }}
        <input v-model="scope" type="radio" :value="s" class="h-5 w-5 accent-brand" :data-cy="`block-scope-${s}`" />
      </label>
    </div>

    <label :class="label">
      {{ t('Type', 'Tipo') }}
      <select v-model="kind" :class="field" data-cy="block-kind">
        <option v-for="k in KINDS" :key="k.value" :value="k.value">{{ t(k.en, k.es) }}</option>
      </select>
    </label>
    <label :class="label">
      {{ isBand ? t('Name', 'Nombre') : t('Note', 'Nota') }}
      <input v-model="note" type="text" :placeholder="isBand ? t('e.g. Special', 'p. ej. Especial') : t('Training, lunch, holiday…', 'Formación, comida, vacaciones…')" :class="field" data-cy="block-note" />
    </label>

    <div class="grid gap-2" :class="severalDays ? 'grid-cols-2' : 'grid-cols-1'">
      <label :class="label">
        {{ severalDays ? t('Start date', 'Fecha de inicio') : t('Day', 'Día') }}
        <input v-model="day" type="date" required :class="field" data-cy="block-day" />
      </label>
      <label v-if="severalDays" :class="label">
        {{ t('End date', 'Fecha de fin') }}
        <input v-model="endDay" type="date" required :min="day" :class="field" data-cy="block-end-day" />
      </label>
    </div>
    <label class="flex min-h-11 items-center justify-between gap-3 text-[15px] text-ink-900">
      {{ t('Whole day', 'Todo el día') }}
      <input v-model="wholeDay" type="checkbox" class="h-5 w-5 accent-brand" data-cy="block-whole-day" />
    </label>
    <div v-if="!wholeDay" class="grid grid-cols-2 gap-2">
      <label :class="label">
        {{ t('From', 'Desde') }}
        <input v-model="from" type="time" step="300" required :class="field" data-cy="block-from" />
      </label>
      <label :class="label">
        {{ t('To', 'Hasta') }}
        <input v-model="to" type="time" step="300" required :class="field" data-cy="block-to" />
      </label>
    </div>

    <div class="grid gap-2" :class="rooms?.length ? 'grid-cols-2' : 'grid-cols-1'">
      <label :class="label">
        {{ t('For', 'Para') }}
        <select v-model="who" :class="field" data-cy="block-who">
          <option v-for="p in options" :key="p.id" :value="p.id">{{ p.full_name }}</option>
          <option v-if="!ownDiaryOnly" value="">{{ t('The whole clinic', 'Toda la clínica') }}</option>
        </select>
      </label>
      <label v-if="rooms?.length" :class="label">
        {{ t('Room', 'Sala') }}
        <select v-model="room" :class="field" data-cy="block-room">
          <option value="">{{ t('All rooms', 'Todas las salas') }}</option>
          <option v-for="r in rooms" :key="r.id" :value="r.id">{{ r.name }}</option>
        </select>
      </label>
    </div>

    <div>
      <p id="block-colour" class="text-[13px] text-ink-muted">{{ t('Colour', 'Color') }}</p>
      <!-- Ten to a row, each a full-height tap round a small disc. -->
      <div role="radiogroup" aria-labelledby="block-colour" class="-mx-1 grid grid-cols-10">
        <button
          v-for="c in [{ hex: '', en: 'No colour', es: 'Sin color' }, ...BLOCK_COLORS]"
          :key="c.hex"
          type="button"
          role="radio"
          :aria-checked="color === c.hex"
          :aria-label="t(c.en, c.es)"
          class="flex h-11 items-center justify-center"
          :data-cy="c.hex ? 'block-color' : 'block-color-none'"
          :data-color="c.hex || undefined"
          @click="color = c.hex"
        >
          <span class="h-6 w-6 rounded-full border border-line-control" :class="[c.hex ? '' : 'block-swatch-none', color === c.hex ? 'ring-2 ring-ink-900 ring-offset-2 ring-offset-surface' : '']" :style="c.hex ? { background: c.hex } : undefined" />
        </button>
      </div>
    </div>

    <BlockRepeatFields v-if="!block" v-model:days="repeatDays" :day="day" :band="isBand" />

    <div v-if="clashes.length" role="status" class="border-t border-line pt-3 text-[13px]" data-cy="block-clashes">
      <p class="font-normal text-warning-text">
        {{ clashes.length === 1 ? t('There is already a visit booked in this time', 'Ya hay una cita reservada en este horario') : t(`There are already ${clashes.length} visits booked in this time`, `Ya hay ${clashes.length} citas reservadas en este horario`) }}
      </p>
      <ul class="mt-1.5 flex flex-col gap-0.5 text-ink-700">
        <li v-for="v in clashes.slice(0, 6)" :key="v.id" class="truncate" data-cy="block-clash">{{ clockLabel(clinicTimeLabel(new Date(v.starts_at), tz)) }} · {{ clashName(v) }}</li>
        <li v-if="clashes.length > 6" class="text-ink-muted">{{ t(`and ${clashes.length - 6} more`, `y ${clashes.length - 6} más`) }}</li>
      </ul>
      <p class="mt-1.5 text-[13px] text-ink-muted">{{ t('Blocking does not move or cancel them: they stay booked.', 'Bloquear no las mueve ni las cancela: siguen reservadas.') }}</p>
    </div>

    <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
    <AppButton variant="primary" type="submit" :disabled="saving || (!block && !repeatDays.length)" data-cy="block-save">
      {{ saving ? t('Saving…', 'Guardando…') : clashes.length ? t('Block anyway', 'Bloquear igualmente') : block || isBand ? t('Save', 'Guardar') : t('Block', 'Bloquear') }}
    </AppButton>
    <AppButton v-if="block" variant="danger" :disabled="saving" data-cy="block-remove" @click="remove">
      {{ wholeSeries ? t('Remove series', 'Eliminar serie') : block.band ? t('Remove band', 'Eliminar franja') : t('Remove block', 'Eliminar bloqueo') }}
    </AppButton>
    <AppButton variant="quiet" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</AppButton>
  </AppSheet>
</template>

<style scoped>
/* "No colour" is the block as it has always looked: grey stripes. */
.block-swatch-none {
  background: repeating-linear-gradient(135deg, rgb(var(--color-line-control)) 0 3px, rgb(var(--color-surface)) 3px 7px);
}
</style>

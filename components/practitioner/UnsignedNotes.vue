<script setup lang="ts">
import { uiLocaleTag } from '../../utils/uiLanguage'

// "Notas sin firmar · N" in Mi Día's header: this practitioner's past visits
// whose note is still to do, so a day that ended in a rush does not leave a
// visit undocumented for good.
//
// There is no "signed" flag on a note. Signing on Mi Día (MyDayPatientView's
// signAndComplete) is saving the note and marking the visit completed, so
// the honest reading of "unsigned" is either half missing:
//   - a visit still booked after it ended (with or without a note: written
//     and not signed, or never written), or
//   - a visit completed (charged at the desk, say) with no note at all.
// Over the last 14 days (owner, 6 Dec 2026: older visits are ones nobody will close), in this clinic, cancelled and no-show visits aside
// (nothing to write). Opening one goes to its day with the visit open.
const props = defineProps<{ clinicId: string | null; practitionerId: string | null; privacyMode?: boolean }>()
const emit = defineEmits<{ open: [visit: { id: string; starts_at: string }] }>()

const supabase = useSupabaseClient()
const t = useT()
const { preference } = useLang()

interface Row {
  id: string
  starts_at: string
  status: string
  patients: { first_name: string; last_name: string | null } | null
  appointment_types: { name: string } | null
  visit_notes: { id: string }[] | null
}
const DAYS = 14
const rows = ref<Row[]>([])
const open = ref(false)
let token = 0

async function load() {
  const my = ++token
  if (!props.clinicId || !props.practitionerId) {
    rows.value = []
    return
  }
  const since = new Date()
  since.setDate(since.getDate() - DAYS)
  since.setHours(0, 0, 0, 0)
  const base = () =>
    supabase
      .from('appointments')
      .select('id, starts_at, status, patients(first_name, last_name), appointment_types(name), visit_notes(id)')
      .eq('clinic_id', props.clinicId!)
      .eq('practitioner_id', props.practitionerId!)
      .is('deleted_at', null)
      .gte('starts_at', since.toISOString())
      .lt('ends_at', new Date().toISOString())
      .order('starts_at', { ascending: false })
  // Two reads rather than one: the completed ones are many and only those
  // without a note count; every booked one counts.
  const [booked, completed] = await Promise.all([base().eq('status', 'booked').limit(500), base().eq('status', 'completed').limit(1000)])
  if (my !== token) return
  // A read that fails shows nothing rather than a wrong count.
  if (booked.error || completed.error) {
    rows.value = []
    return
  }
  const noNote = ((completed.data as unknown as Row[] | null) ?? []).filter((r) => !(r.visit_notes ?? []).length)
  rows.value = [...((booked.data as unknown as Row[] | null) ?? []), ...noNote].sort((a, b) => b.starts_at.localeCompare(a.starts_at))
}
watch(() => [props.clinicId, props.practitionerId], load, { immediate: true })
defineExpose({ reload: load })

function reason(r: Row) {
  if (!(r.visit_notes ?? []).length) return t('No note', 'Sin nota')
  return t('Not signed', 'Sin firmar')
}
function when(iso: string) {
  const d = new Date(iso)
  const tag = uiLocaleTag(preference.value)
  return `${d.toLocaleDateString(tag, { weekday: 'short', day: 'numeric', month: 'short' })} · ${d.toLocaleTimeString(tag, { hour: '2-digit', minute: '2-digit' })}`
}
function name(r: Row) {
  return `${r.patients?.first_name ?? ''} ${r.patients?.last_name ?? ''}`.trim()
}
function pick(r: Row) {
  open.value = false
  emit('open', { id: r.id, starts_at: r.starts_at })
}

const root = ref<HTMLElement | null>(null)
function onDocClick(e: MouseEvent) {
  if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') open.value = false
}
onMounted(() => {
  document.addEventListener('mousedown', onDocClick)
  document.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocClick)
  document.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div v-if="rows.length" ref="root" class="relative flex items-center" data-cy="myday-unsigned">
    <span class="mx-2 hidden h-5 w-px bg-line sm:block" aria-hidden="true" />
    <button
      type="button"
      class="inline-flex h-9 items-center gap-1.5 rounded-ctl px-2.5 text-[13px] text-ink-900 hover:bg-surface-subtle touch:h-11"
      :class="{ 'bg-surface-subtle': open }"
      :aria-expanded="open"
      aria-haspopup="true"
      :title="t('Past visits whose note is missing or not signed', 'Visitas pasadas con la nota sin hacer o sin firmar')"
      data-cy="myday-unsigned-open"
      @click="open = !open"
    >
      <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M10.5 2.5l3 3-7.5 7.5-3.5.5.5-3.5 7.5-7.5z" stroke-linejoin="round" /></svg>
      {{ t('Unsigned notes', 'Notas sin firmar') }}
      <span class="inline-flex h-5 min-w-5 items-center justify-center rounded-pill bg-surface-subtle2 px-1.5 text-[12px] tabular-nums" data-cy="myday-unsigned-count">{{ rows.length }}</span>
    </button>
    <div
      v-if="open"
      class="absolute right-0 top-full z-30 mt-1 flex max-h-[min(480px,70vh)] w-[min(380px,calc(100vw-32px))] flex-col rounded-card border border-line bg-surface shadow-popover"
      role="dialog"
      :aria-label="t('Unsigned notes', 'Notas sin firmar')"
    >
      <p class="border-b border-line px-4 py-3 text-[12px] leading-snug text-ink-muted2">
        {{ t(`Visits from the last ${DAYS} days with no note, or with a note not signed yet.`, `Visitas de los últimos ${DAYS} días sin nota, o con la nota sin firmar.`) }}
      </p>
      <ul class="min-h-0 flex-1 overflow-y-auto py-1">
        <li v-for="r in rows" :key="r.id">
          <button type="button" class="flex w-full items-baseline gap-3 px-4 py-2.5 text-left hover:bg-surface-subtle" data-cy="myday-unsigned-row" @click="pick(r)">
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[13.5px] text-ink-900" :class="{ 'blur-sm select-none': privacyMode }">{{ name(r) }}</span>
              <span class="mt-0.5 block truncate text-[12px] text-ink-muted2"><span class="tabular-nums">{{ when(r.starts_at) }}</span><template v-if="r.appointment_types?.name"> · {{ r.appointment_types.name }}</template></span>
            </span>
            <span class="shrink-0 text-[12px] text-ink-600">{{ reason(r) }}</span>
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>

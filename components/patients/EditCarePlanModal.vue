<script setup lang="ts">
import type { Json } from '~/types/database.types'
import { cleanVisitMarkers, markerVisitNumbers, MAX_VISIT_MARKERS, type CarePlanVisitMarker } from '~/utils/carePlanVisitMarkers'
import { cleanNextPhases, MAX_NEXT_PHASES, nextPhaseLabel, readNextPhases, type CarePlanNextPhase } from '~/utils/carePlanPhases'
import { CARE_PLAN_TEMPLATE_COLUMNS, carePlanTemplateSummary, readCarePlanTemplate, sortCarePlanTemplates, type CarePlanTemplate } from '~/utils/carePlanTemplates'

interface CarePlan {
  id: string
  name: string
  frequency_value: number
  frequency_unit: 'week' | 'month'
  visits_per_period?: number | null
  total_visits: number | null
  started_at: string
  payment_kind?: string | null
  package_purchase_id?: string | null
  patient_membership_id?: string | null
  visit_markers?: CarePlanVisitMarker[] | null
  next_phases?: unknown
}

// Two uses, one form. For a patient (patientId): a new plan or "Edit plan",
// optionally started from one of the clinic's templates. As a template
// (asTemplate, Settings > Care plans): the same plan without a patient --
// no start date, and payment says only the kind, since a template cannot
// name a patient's bono or membership.
const props = defineProps<{ patientId?: string; plan?: CarePlan | null; asTemplate?: boolean; template?: CarePlanTemplate | null }>()
const emit = defineEmits<{ close: []; saved: [] }>()

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()

// A modal dialog: focus stays inside it, Escape closes it, and focus goes
// back to whatever opened it (useFocusTrap).
const dialogPanel = ref<HTMLElement | null>(null)
const dialogTitleId = useId()
useFocusTrap(dialogPanel, () => emit('close'))

// What the form starts from: the plan being edited, or the template.
const source = props.asTemplate ? props.template : props.plan
const name = ref(props.asTemplate ? (props.template?.name ?? '') : (props.plan?.name ?? t('Care plan', 'Plan de cuidados')))
// "N visits every M weeks": frequency_value is the interval M (what the
// calendar series and Care Plan Alerts read), visits_per_period is N.
const visitsPerPeriod = ref(source?.visits_per_period ?? 1)
const frequencyValue = ref(source?.frequency_value ?? 1)
const frequencyUnit = ref<'week' | 'month'>(source?.frequency_unit ?? 'week')
const totalVisits = ref(source?.total_visits ?? 10)
// "Sin fin": a plan with no end (total_visits null), as maintenance usually is.
const noEnd = ref(source ? source.total_visits === null : false)
const startedAt = ref(props.plan?.started_at ?? new Date().toISOString().slice(0, 10))
const saving = ref(false)
const error = ref('')

// Re-exam visits (care_plan_visit_markers migration): "visit 12, and every 12
// after", optionally with the appointment type it should be booked as. A
// row without a type only highlights the visit; with one, booking it as
// anything else is flagged. An edit is a new phase, so they are copied over.
interface MarkerRow {
  at: number
  repeat: boolean
  every: number
  appointment_type_id: string
  label: string
}
const markers = ref<MarkerRow[]>(
  (source?.visit_markers ?? []).map((m) => ({ at: m.at, repeat: !!m.every, every: m.every ?? m.at, appointment_type_id: m.appointment_type_id ?? '', label: m.label ?? '' })),
)
function addMarker() {
  const last = markers.value[markers.value.length - 1]
  // The second row is usually the visit before the first ("scans on 11, review on 12").
  markers.value.push(last ? { ...last, at: Math.max(1, last.at - 1), label: '' } : { at: 12, repeat: true, every: 12, appointment_type_id: '', label: '' })
}
function markerPreview(m: MarkerRow) {
  const nums = markerVisitNumbers({ at: m.at || 1, every: m.repeat ? m.every || 1 : null })
  return m.repeat ? t(`Visits ${nums.join(', ')}…`, `Visitas ${nums.join(', ')}…`) : t(`Visit ${nums[0]} only`, `Solo la visita ${nums[0]}`)
}
const appointmentTypes = ref<{ id: string; name: string }[]>([])

// What the plan goes on to (care_plan_next_phases migration): "2 a week for
// 8 visits, then 1 a week for 4". The first starts by itself, as a plan of
// its own, when this one's last visit is marked done. Only the last may have
// no end, and a plan with no end queues nothing. An edit is a new phase, so
// they are copied over, as the markers are.
const nextPhases = ref<CarePlanNextPhase[]>(readNextPhases(source?.next_phases))
function addNextPhase() {
  const last = nextPhases.value[nextPhases.value.length - 1]
  if (last && last.total_visits === null) last.total_visits = 4
  const prev = last ?? { visits_per_period: visitsPerPeriod.value || 1, frequency_value: frequencyValue.value || 1, frequency_unit: frequencyUnit.value }
  // One step less often than the phase before: 2 a week -> 1 a week -> every 2 weeks.
  const fewer = prev.visits_per_period > 1
  nextPhases.value.push({
    visits_per_period: fewer ? prev.visits_per_period - 1 : 1,
    frequency_value: fewer ? prev.frequency_value : Math.min(52, prev.frequency_value + 1),
    frequency_unit: prev.frequency_unit,
    total_visits: 4,
  })
}
const phasesSummary = computed(() => {
  const first = nextPhaseLabel({ visits_per_period: visitsPerPeriod.value || 1, frequency_value: frequencyValue.value || 1, frequency_unit: frequencyUnit.value, total_visits: Math.max(1, Math.round(totalVisits.value || 1)) }, t)
  return [first, ...cleanNextPhases(nextPhases.value).map((p) => nextPhaseLabel(p, t))].join(' → ')
})

// How it is paid: at the normal prices visit by visit, from one of the
// patient's bonos, or under one of their memberships -- what the clinic
// already sells, linked (care_plan_payment migration). Nothing is charged
// from here.
type PaymentKind = 'per_visit' | 'bono' | 'membership'
const paymentKind = ref<PaymentKind>((source?.payment_kind as PaymentKind) ?? 'per_visit')
const bonoId = ref(props.plan?.package_purchase_id ?? '')
const membershipId = ref(props.plan?.patient_membership_id ?? '')
const bonos = ref<{ id: string; label: string }[]>([])
const memberships = ref<{ id: string; label: string }[]>([])

// The clinic's templates (Settings > Care plans). Choosing one fills in the
// form, which can still be changed for this patient; nothing keeps the plan
// tied to it.
const templates = ref<CarePlanTemplate[]>([])
const templateId = ref('')
function applyTemplate() {
  const tpl = templates.value.find((x) => x.id === templateId.value)
  if (!tpl) return
  name.value = tpl.name
  visitsPerPeriod.value = tpl.visits_per_period
  frequencyValue.value = tpl.frequency_value
  frequencyUnit.value = tpl.frequency_unit
  noEnd.value = tpl.total_visits === null
  if (tpl.total_visits !== null) totalVisits.value = tpl.total_visits
  nextPhases.value = tpl.next_phases.map((p) => ({ ...p }))
  markers.value = tpl.visit_markers.map((m) => ({ at: m.at, repeat: !!m.every, every: m.every ?? m.at, appointment_type_id: m.appointment_type_id ?? '', label: m.label ?? '' }))
  paymentKind.value = tpl.payment_kind
  // The patient's own bono or membership, when there is only one to choose.
  if (tpl.payment_kind === 'bono' && !bonoId.value && bonos.value.length === 1) bonoId.value = bonos.value[0]!.id
  if (tpl.payment_kind === 'membership' && !membershipId.value && memberships.value.length === 1) membershipId.value = memberships.value[0]!.id
}

onMounted(async () => {
  if (props.asTemplate) {
    const { data: types } = await supabase.from('appointment_types').select('id, name').is('archived_at', null).order('sort_order').order('name')
    appointmentTypes.value = (types as { id: string; name: string }[] | null) ?? []
    return
  }
  const [{ data: own }, { data: shared }, { data: mems }, { data: types }, { data: tpls }] = await Promise.all([
    supabase.from('package_purchases').select('id, package_name, sessions_total, sessions_used, is_closed').eq('patient_id', props.patientId!).eq('is_closed', false),
    supabase.from('package_purchase_shares').select('package_purchases(id, package_name, sessions_total, sessions_used, is_closed)').eq('patient_id', props.patientId!),
    supabase.from('patient_memberships').select('id, membership_name, price_cents, status').eq('patient_id', props.patientId!).eq('status', 'active'),
    supabase.from('appointment_types').select('id, name').is('archived_at', null).order('sort_order').order('name'),
    supabase.from('care_plan_templates').select(CARE_PLAN_TEMPLATE_COLUMNS).eq('account_id', store.accountId!),
  ])
  templates.value = sortCarePlanTemplates(((tpls ?? []) as Record<string, unknown>[]).map(readCarePlanTemplate))
  appointmentTypes.value = (types as { id: string; name: string }[] | null) ?? []
  type P = { id: string; package_name: string; sessions_total: number; sessions_used: number; is_closed: boolean }
  const open = [...((own ?? []) as P[]), ...(((shared ?? []) as { package_purchases: P | null }[]).map((r) => r.package_purchases).filter((p): p is P => !!p && !p.is_closed))]
    .filter((p) => p.sessions_total - p.sessions_used > 0)
  bonos.value = open.map((p) => ({ id: p.id, label: t(`${p.package_name} · ${p.sessions_total - p.sessions_used} left`, `${p.package_name} · quedan ${p.sessions_total - p.sessions_used}`) }))
  memberships.value = ((mems ?? []) as { id: string; membership_name: string; price_cents: number }[]).map((m) => ({ id: m.id, label: `${m.membership_name} · ${formatEur(m.price_cents)}` }))
})

async function saveTemplate() {
  if (!name.value.trim()) {
    error.value = t('Give the template a name.', 'Ponle un nombre a la plantilla.')
    return
  }
  saving.value = true
  const row = {
    account_id: store.accountId!,
    name: name.value.trim().slice(0, 80),
    frequency_value: Math.min(52, Math.max(1, Math.round(frequencyValue.value || 1))),
    frequency_unit: frequencyUnit.value,
    visits_per_period: Math.min(7, Math.max(1, Math.round(visitsPerPeriod.value || 1))),
    total_visits: noEnd.value ? null : Math.min(200, Math.max(1, Math.round(totalVisits.value || 1))),
    payment_kind: paymentKind.value,
    visit_markers: cleanVisitMarkers(
      markers.value.map((m) => ({ at: m.at, every: m.repeat ? m.every : null, appointment_type_id: m.appointment_type_id || null, label: m.label })),
    ) as unknown as Json,
    next_phases: (noEnd.value ? [] : cleanNextPhases(nextPhases.value)) as unknown as Json,
  }
  const { error: e } = props.template
    ? await supabase.from('care_plan_templates').update(row).eq('id', props.template.id)
    : await supabase.from('care_plan_templates').insert(row)
  saving.value = false
  if (e) {
    error.value = `${t('The template was not saved.', 'No se ha guardado la plantilla.')} (${e.message})`
    return
  }
  emit('saved')
}

async function save() {
  error.value = ''
  if (props.asTemplate) return saveTemplate()
  if (paymentKind.value === 'bono' && !bonoId.value) {
    error.value = t('Choose the bono that pays for it.', 'Elige el bono con el que se paga.')
    return
  }
  if (paymentKind.value === 'membership' && !membershipId.value) {
    error.value = t('Choose the membership that pays for it.', 'Elige la membresía con la que se paga.')
    return
  }
  saving.value = true
  // Inserts a new plan rather than updating the existing one in place, so
  // progress already made under the old cadence isn't silently reattributed
  // to the changed one -- "Edit Plan" starts a fresh phase.
  const { error: insertError } = await supabase.from('care_plans').insert({
    account_id: store.accountId!,
    patient_id: props.patientId!,
    name: name.value.trim() || t('Care plan', 'Plan de cuidados'),
    frequency_value: Math.max(1, Math.round(frequencyValue.value || 1)),
    frequency_unit: frequencyUnit.value,
    visits_per_period: Math.min(7, Math.max(1, Math.round(visitsPerPeriod.value || 1))),
    total_visits: noEnd.value ? null : Math.max(1, Math.round(totalVisits.value || 1)),
    started_at: startedAt.value,
    payment_kind: paymentKind.value,
    package_purchase_id: paymentKind.value === 'bono' ? bonoId.value : null,
    patient_membership_id: paymentKind.value === 'membership' ? membershipId.value : null,
    visit_markers: cleanVisitMarkers(
      markers.value.map((m) => ({ at: m.at, every: m.repeat ? m.every : null, appointment_type_id: m.appointment_type_id || null, label: m.label })),
    ) as unknown as Json,
    next_phases: (noEnd.value ? [] : cleanNextPhases(nextPhases.value)) as unknown as Json,
    created_by: store.teamMember?.id ?? null,
  })
  saving.value = false
  if (insertError) {
    error.value = `${t('The plan was not saved.', 'No se ha guardado el plan.')} (${insertError.message})`
    return
  }
  emit('saved')
}

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()
</script>

<template>
  <div class="fixed inset-0 z-20 flex items-center justify-center bg-scrim/40 p-4" v-backdrop-close="() => emit('close')">
    <div ref="dialogPanel" role="dialog" aria-modal="true" :aria-labelledby="dialogTitleId" class="max-h-full w-full overflow-y-auto max-w-sm rounded-card bg-surface p-6 shadow-popover">
      <div class="flex items-center justify-between">
        <h2 :id="dialogTitleId" class="text-lg font-semibold text-ink-900">
          {{ asTemplate ? (template ? t('Edit template', 'Editar plantilla') : t('New template', 'Nueva plantilla')) : plan ? t('Edit plan', 'Editar plan') : t('New care plan', 'Nuevo plan de cuidados') }}
        </h2>
        <button type="button" :aria-label="t('Close', 'Cerrar')" class="text-ink-faint hover:text-ink-600 -m-2 p-2 touch:-m-3 touch:p-3" @click="emit('close')"><UiCloseIcon /></button>
      </div>

      <form class="mt-4 space-y-4" @submit.prevent="save">
        <div v-if="!asTemplate && templates.length" data-cy="plan-from-template">
          <label :for="`${fieldId}-template`" class="block text-sm font-normal text-ink-700">{{ t('Start from a template', 'Empezar desde una plantilla') }}</label>
          <select :id="`${fieldId}-template`" v-model="templateId" class="mt-1 w-full rounded-ctl border border-line-control px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand bg-surface text-ink-900" data-cy="plan-template-select" @change="applyTemplate">
            <option value="">{{ t('None · fill it in by hand', 'Ninguna · rellenarlo a mano') }}</option>
            <option v-for="tpl in templates" :key="tpl.id" :value="tpl.id">{{ tpl.name }} · {{ carePlanTemplateSummary(tpl, t) }}</option>
          </select>
        </div>
        <div>
          <label :for="`${fieldId}-name`" class="block text-sm font-normal text-ink-700">{{ t('Name', 'Nombre') }}</label>
          <input :id="`${fieldId}-name`" v-model="name" type="text" maxlength="80" data-cy="plan-name" class="mt-1 w-full rounded-ctl border border-line-control px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand bg-surface text-ink-900" />
        </div>
        <div class="flex flex-wrap items-end gap-2">
          <div>
            <label :for="`${fieldId}-visitsPerPeriod`" class="block text-sm font-normal text-ink-700">{{ t('Visits', 'Visitas') }}</label>
            <input :id="`${fieldId}-visitsPerPeriod`" v-model.number="visitsPerPeriod" type="number" min="1" max="7" class="mt-1 w-16 rounded-ctl border border-line-control px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand bg-surface text-ink-900" data-cy="plan-visits-per-period" />
          </div>
          <span class="pb-2 text-sm text-ink-muted">{{ t('every', 'cada') }}</span>
          <input v-model.number="frequencyValue" type="number" min="1" :aria-label="t('Every how many', 'Cada cuántas')" class="w-16 rounded-ctl border border-line-control px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand bg-surface text-ink-900" data-cy="plan-every" />
          <div class="min-w-[7rem] flex-1">
            <select v-model="frequencyUnit" :aria-label="t('Period', 'Periodo')" class="w-full rounded-ctl border border-line-control px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand bg-surface text-ink-900" data-cy="plan-unit">
              <option value="week">{{ frequencyValue > 1 ? t('weeks', 'semanas') : t('week', 'semana') }}</option>
              <option value="month">{{ frequencyValue > 1 ? t('months', 'meses') : t('month', 'mes') }}</option>
            </select>
          </div>
          <p class="w-full text-[12px] text-ink-muted" data-cy="plan-cadence-preview">{{ carePlanCadenceLabel({ frequency_value: frequencyValue || 1, frequency_unit: frequencyUnit, visits_per_period: visitsPerPeriod || 1 }, t) }}</p>
        </div>
        <div>
          <label :for="`${fieldId}-totalVisits`" class="block text-sm font-normal text-ink-700">{{ t('Total visits in plan', 'Visitas totales en el plan') }}</label>
          <input :id="`${fieldId}-totalVisits`" v-model.number="totalVisits" type="number" min="1" :disabled="noEnd" class="mt-1 w-full rounded-ctl border border-line-control px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand bg-surface text-ink-900 disabled:opacity-50" data-cy="plan-total-visits" />
          <label class="mt-1.5 flex items-center gap-2 text-[13px] text-ink-700">
            <input v-model="noEnd" type="checkbox" class="h-4 w-4 accent-brand" data-cy="plan-no-end" />
            {{ t('No end · runs until a new plan replaces it', 'Sin fin · sigue hasta que lo sustituya un plan nuevo') }}
          </label>
        </div>
        <div v-if="!asTemplate">
          <label :for="`${fieldId}-startedAt`" class="block text-sm font-normal text-ink-700">{{ t('Start date', 'Fecha de inicio') }}</label>
          <input :id="`${fieldId}-startedAt`" v-model="startedAt" type="date" class="mt-1 w-full rounded-ctl border border-line-control px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand bg-surface text-ink-900" />
        </div>

        <fieldset v-if="!noEnd" data-cy="plan-next-phases">
          <legend class="block text-sm font-normal text-ink-700">{{ t('Then', 'Después') }}</legend>
          <p class="text-[12px] text-ink-muted">{{ t('Each phase starts by itself the day after the last visit of the one before is marked done.', 'Cada fase empieza sola el día después de marcar como hecha la última visita de la anterior.') }}</p>
          <div v-for="(p, i) in nextPhases" :key="i" class="mt-2 space-y-1.5 rounded-ctl border border-line p-2" data-cy="plan-next-phase">
            <div class="flex flex-wrap items-center gap-1.5 text-sm text-ink-700">
              <input v-model.number="p.visits_per_period" type="number" min="1" max="7" :aria-label="t('Visits', 'Visitas')" class="w-14 rounded-ctl border border-line-control px-2 py-1 text-sm bg-surface text-ink-900" data-cy="plan-next-per-period" />
              <span>{{ p.visits_per_period === 1 ? t('visit every', 'visita cada') : t('visits every', 'visitas cada') }}</span>
              <input v-model.number="p.frequency_value" type="number" min="1" max="52" :aria-label="t('Every how many', 'Cada cuántas')" class="w-14 rounded-ctl border border-line-control px-2 py-1 text-sm bg-surface text-ink-900" data-cy="plan-next-every" />
              <select v-model="p.frequency_unit" :aria-label="t('Period', 'Periodo')" class="rounded-ctl border border-line-control px-2 py-1 text-sm bg-surface text-ink-900" data-cy="plan-next-unit">
                <option value="week">{{ p.frequency_value > 1 ? t('weeks', 'semanas') : t('week', 'semana') }}</option>
                <option value="month">{{ p.frequency_value > 1 ? t('months', 'meses') : t('month', 'mes') }}</option>
              </select>
              <button type="button" :aria-label="t('Remove', 'Quitar')" class="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-ctlSm text-ink-faint outline-none hover:text-ink-600 focus-visible:shadow-focus touch:h-10 touch:w-10" data-cy="plan-next-remove" @click="nextPhases.splice(i, 1)"><UiCloseIcon /></button>
            </div>
            <div class="flex flex-wrap items-center gap-1.5 text-sm text-ink-700">
              <span>{{ t('for', 'durante') }}</span>
              <input
                :value="p.total_visits ?? 4"
                type="number"
                min="1"
                max="200"
                :disabled="p.total_visits === null"
                :aria-label="t('Visits in this phase', 'Visitas de esta fase')"
                class="w-16 rounded-ctl border border-line-control px-2 py-1 text-sm bg-surface text-ink-900 disabled:opacity-50"
                data-cy="plan-next-total"
                @change="p.total_visits = Math.min(200, Math.max(1, Math.round(Number(($event.target as HTMLInputElement).value) || 1)))"
              />
              <span>{{ t('visits', 'visitas') }}</span>
              <label v-if="i === nextPhases.length - 1" class="ml-2 inline-flex items-center gap-1 text-[13px]">
                <input type="checkbox" :checked="p.total_visits === null" class="h-4 w-4 accent-brand" data-cy="plan-next-no-end" @change="p.total_visits = ($event.target as HTMLInputElement).checked ? null : 4" />
                {{ t('No end', 'Sin fin') }}
              </label>
            </div>
          </div>
          <button v-if="nextPhases.length < MAX_NEXT_PHASES" type="button" class="mt-2 text-[12.5px] font-normal text-brand-text hover:underline" data-cy="plan-next-add" @click="addNextPhase">
            {{ t('+ Add a next phase', '+ Añadir fase siguiente') }}
          </button>
          <p v-if="nextPhases.length" class="mt-1.5 text-[12px] text-ink-muted" data-cy="plan-phases-summary">{{ phasesSummary }}</p>
        </fieldset>

        <fieldset data-cy="plan-markers">
          <legend class="block text-sm font-normal text-ink-700">{{ t('Re-exams', 'Revisiones') }}</legend>
          <p class="text-[12px] text-ink-muted">{{ t('Visits counted from the start of the plan, booked ones included.', 'Visitas contadas desde el inicio del plan, incluidas las reservadas.') }}</p>
          <div v-for="(m, i) in markers" :key="i" class="mt-2 space-y-1.5 rounded-ctl border border-line p-2" data-cy="plan-marker">
            <div class="flex flex-wrap items-center gap-1.5 text-sm text-ink-700">
              <span>{{ t('Visit', 'Visita') }}</span>
              <input v-model.number="m.at" type="number" min="1" max="999" :aria-label="t('Visit number', 'Número de visita')" class="w-16 rounded-ctl border border-line-control px-2 py-1 text-sm bg-surface text-ink-900" data-cy="plan-marker-at" />
              <label class="inline-flex items-center gap-1">
                <input v-model="m.repeat" type="checkbox" data-cy="plan-marker-repeat" />
                {{ t('then every', 'y luego cada') }}
              </label>
              <input v-if="m.repeat" v-model.number="m.every" type="number" min="1" max="999" :aria-label="t('Every how many visits', 'Cada cuántas visitas')" class="w-16 rounded-ctl border border-line-control px-2 py-1 text-sm bg-surface text-ink-900" data-cy="plan-marker-every" />
              <span v-if="m.repeat">{{ t('visits', 'visitas') }}</span>
              <button type="button" :aria-label="t('Remove', 'Quitar')" class="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-ctlSm text-ink-faint outline-none hover:text-ink-600 focus-visible:shadow-focus touch:h-10 touch:w-10" data-cy="plan-marker-remove" @click="markers.splice(i, 1)"><UiCloseIcon /></button>
            </div>
            <div class="flex gap-1.5">
              <select v-model="m.appointment_type_id" :aria-label="t('Booked as', 'Se reserva como')" class="min-w-0 flex-1 rounded-ctl border border-line-control px-2 py-1 text-sm bg-surface text-ink-900" data-cy="plan-marker-type">
                <option value="">{{ t('Any type (highlight only)', 'Cualquier tipo (solo destacar)') }}</option>
                <option v-for="ty in appointmentTypes" :key="ty.id" :value="ty.id">{{ t(`Booked as ${ty.name}`, `Como ${ty.name}`) }}</option>
              </select>
              <input v-model="m.label" type="text" maxlength="40" :placeholder="t('Re-exam', 'Revisión')" :aria-label="t('Label', 'Etiqueta')" class="w-28 rounded-ctl border border-line-control px-2 py-1 text-sm bg-surface text-ink-900" data-cy="plan-marker-label" />
            </div>
            <p class="text-[12px] text-ink-muted" data-cy="plan-marker-preview">{{ markerPreview(m) }}</p>
          </div>
          <button v-if="markers.length < MAX_VISIT_MARKERS" type="button" class="mt-2 text-[12.5px] font-normal text-brand-text hover:underline" data-cy="plan-marker-add" @click="addMarker">
            {{ t('+ Add re-exam visit', '+ Añadir visita de revisión') }}
          </button>
        </fieldset>

        <fieldset data-cy="plan-payment">
          <legend class="block text-sm font-normal text-ink-700">{{ t('How it is paid', 'Cómo se paga') }}</legend>
          <div class="mt-1 grid grid-cols-3 gap-1.5">
            <button
              v-for="k in (['per_visit', 'bono', 'membership'] as const)"
              :key="k"
              type="button"
              class="rounded-ctl border px-2 py-2 text-[12.5px] font-normal"
              :class="paymentKind === k ? 'border-brand bg-brand-tint text-brand-text2' : 'border-line-control text-ink-700'"
              :aria-pressed="paymentKind === k"
              :data-cy="`plan-pay-${k}`"
              @click="paymentKind = k"
            >
              {{ k === 'per_visit' ? t('Per visit', 'Por visita') : k === 'bono' ? t('Bono', 'Bono') : t('Membership', 'Membresía') }}
            </button>
          </div>
          <p v-if="asTemplate && paymentKind !== 'per_visit'" class="mt-1.5 text-[12px] text-ink-muted" data-cy="template-pay-note">
            {{ paymentKind === 'bono' ? t("The patient's bono is chosen when the plan starts.", 'El bono del paciente se elige al empezar el plan.') : t("The patient's membership is chosen when the plan starts.", 'La membresía del paciente se elige al empezar el plan.') }}
          </p>
          <select v-if="!asTemplate && paymentKind === 'bono'" v-model="bonoId" class="mt-2 w-full rounded-ctl border border-line-control px-3 py-2 text-sm bg-surface text-ink-900" data-cy="plan-pay-bono-select">
            <option value="" disabled>{{ bonos.length ? t('Choose a bono…', 'Elige un bono…') : t('No open bono: sell one in Money', 'Sin bono abierto: véndelo en Dinero') }}</option>
            <option v-for="b in bonos" :key="b.id" :value="b.id">{{ b.label }}</option>
          </select>
          <select v-if="!asTemplate && paymentKind === 'membership'" v-model="membershipId" class="mt-2 w-full rounded-ctl border border-line-control px-3 py-2 text-sm bg-surface text-ink-900" data-cy="plan-pay-membership-select">
            <option value="" disabled>{{ memberships.length ? t('Choose a membership…', 'Elige una membresía…') : t('No active membership: start one in Money', 'Sin membresía activa: empiézala en Dinero') }}</option>
            <option v-for="m in memberships" :key="m.id" :value="m.id">{{ m.label }}</option>
          </select>
          <p v-if="paymentKind === 'per_visit'" class="mt-1.5 text-[12px] text-ink-muted">{{ t('Each visit is charged at its normal price.', 'Cada visita se cobra a su precio habitual.') }}</p>
        </fieldset>

        <p v-if="error" class="text-sm text-danger-text">{{ error }}</p>

        <div class="flex justify-end gap-2 pt-2">
          <button type="button" class="rounded-ctl border border-line-control px-4 py-2 text-sm text-ink-700 hover:bg-surface-subtle" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</button>
          <button type="submit" :disabled="saving" class="rounded-ctl bg-brand px-4 py-2 text-sm font-normal text-brand-on hover:bg-brand-hover disabled:opacity-50">
            {{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}
          </button>
        </div>
      </form>
    </div>
  </div>
</template>

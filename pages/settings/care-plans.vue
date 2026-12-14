<script setup lang="ts">
import { maintenanceConfig, MAINTENANCE_COLUMNS, type MaintenanceRow } from '~/utils/planRenewal'
import { CARE_PLAN_TEMPLATE_COLUMNS, readCarePlanTemplate, sortCarePlanTemplates, type CarePlanTemplate } from '~/utils/carePlanTemplates'
import { nextPhaseLabel, type CarePlanNextPhase } from '~/utils/carePlanPhases'
import { carePlanCadenceLabel } from '~/utils/carePlanCadence'
import { moveItem } from '~/utils/appointmentTypes'
import { formatEur } from '~/utils/billing'

// Settings › Contenido clínico › Planes de cuidados (canvas «Ajustes 8», 13 Dec
// 2026), in two parts.
//
// Plantillas (care_plan_templates): the clinic's care plans without a
// patient, in rows. Each row says its phases as neutral pills with an arrow
// between them -- «3 veces por semana · 12 visitas → 2 veces por semana · 12
// visitas» -- and opens in a panel (SettingsCarePlanTemplatePanel). Dragging
// sets sort_order, the order «Nuevo plan de cuidados» offers them in. Any
// template can be deleted, the maintenance one included.
//
// Al terminar un plan: what the review at the end of a plan proposes
// (usePlanRenewal), saved as it changes, no Save button.
//   Plan de mantenimiento  any template, or none: care_plan_templates.is_maintenance,
//                          one per clinic (a unique index). Deleting the chosen
//                          template leaves «Ninguno».
//   Ofrecer la membresía   accounts.maintenance_membership_id.
//   Volver a Recuperaciones accounts.maintenance_discharge_recall_months.
//
// The habits pack (maintenance_habits_*) is gone from here and from the
// review: readings are sent when they are needed, from the record or My Day,
// as exercises are. Its columns stay, unread, for the release still deployed.

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
// "Planes de cuidados" for chiropractors, "Planes de tratamiento" for the rest.
const { plansWord } = useClinicType()
const { showToast } = useToast()

const loading = ref(true)
const templates = ref<CarePlanTemplate[]>([])
const maintenanceTemplateId = ref('')
const membershipId = ref('')
const recallMonths = ref(3)
const memberships = ref<{ id: string; name: string; price_cents: number; billing_interval: string | null; billing_interval_count: number | null }[]>([])
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

async function loadTemplates() {
  const { data } = await supabase.from('care_plan_templates').select(CARE_PLAN_TEMPLATE_COLUMNS).eq('account_id', store.accountId!)
  templates.value = sortCarePlanTemplates(((data ?? []) as Record<string, unknown>[]).map(readCarePlanTemplate))
  maintenanceTemplateId.value = templates.value.find((x) => x.is_maintenance)?.id ?? ''
}

onMounted(async () => {
  const [{ data: account }, { data: mems }] = await Promise.all([
    supabase.from('accounts').select(MAINTENANCE_COLUMNS).eq('id', store.accountId!).single(),
    supabase.from('memberships').select('id, name, price_cents, billing_interval, billing_interval_count').order('name'),
  ])
  memberships.value = mems ?? []
  await loadTemplates()
  const c = maintenanceConfig(account as MaintenanceRow | null)
  // One that has since been deleted reads as none.
  membershipId.value = memberships.value.some((m) => m.id === c.membershipId) ? c.membershipId! : ''
  recallMonths.value = c.dischargeRecallMonths
  loading.value = false
})

/** Every phase of a template, the first one included: what its pills say. */
function phasesOf(tpl: CarePlanTemplate): CarePlanNextPhase[] {
  const first: CarePlanNextPhase = { visits_per_period: tpl.visits_per_period, frequency_value: tpl.frequency_value, frequency_unit: tpl.frequency_unit, total_visits: tpl.total_visits }
  return tpl.total_visits === null ? [first] : [first, ...tpl.next_phases]
}

function periodLabel(m: { billing_interval: string | null; billing_interval_count: number | null }) {
  const n = m.billing_interval_count ?? 1
  if (m.billing_interval === 'year') return n === 1 ? t('/year', '/año') : t(` every ${n} years`, ` cada ${n} años`)
  if (m.billing_interval === 'week') return n === 1 ? t('/week', '/semana') : t(` every ${n} weeks`, ` cada ${n} semanas`)
  return n === 1 ? t('/month', '/mes') : t(` every ${n} months`, ` cada ${n} meses`)
}

// --- order, by dragging ---------------------------------------------------------
async function applyOrder(next: CarePlanTemplate[]) {
  const before = templates.value
  templates.value = next.map((tpl, i) => ({ ...tpl, sort_order: i + 1 }))
  const results = await Promise.all(templates.value.map((tpl) => supabase.from('care_plan_templates').update({ sort_order: tpl.sort_order }).eq('id', tpl.id)))
  const failed = results.find((r) => r.error)
  if (failed) {
    templates.value = before
    showToast(t(`The new order was not saved: ${failed.error!.message}`, `No se ha guardado el nuevo orden: ${failed.error!.message}`), 'error', 8000)
  }
}
const drag = useDragReorder({ onMove: (from, to) => applyOrder(moveItem(templates.value, from, to)) })
const nextOrder = computed(() => Math.max(0, ...templates.value.map((x) => x.sort_order)) + 1)

// --- «Al terminar un plan», saved as it changes ------------------------------------
async function setMaintenance(id: string) {
  saveState.value = 'saving'
  // One per clinic (a unique index): the old one is let go before the new one is marked.
  const { error: off } = await supabase.from('care_plan_templates').update({ is_maintenance: false }).eq('account_id', store.accountId!).eq('is_maintenance', true)
  const { error: on } = off || !id ? { error: off } : await supabase.from('care_plan_templates').update({ is_maintenance: true }).eq('id', id)
  await loadTemplates()
  if (off || on) {
    saveState.value = 'error'
    showToast((off ?? on)!.message, 'error')
    return
  }
  saveState.value = 'saved'
}

async function writeAccount(values: { maintenance_membership_id?: string | null; maintenance_discharge_recall_months?: number }) {
  saveState.value = 'saving'
  const { error } = await supabase.from('accounts').update(values).eq('id', store.accountId!)
  if (error) {
    saveState.value = 'error'
    showToast(error.message, 'error')
    return
  }
  saveState.value = 'saved'
}
function saveMembership() {
  writeAccount({ maintenance_membership_id: membershipId.value || null })
}
function saveMonths() {
  const months = Math.min(24, Math.max(1, Math.round(recallMonths.value || 3)))
  recallMonths.value = months
  writeAccount({ maintenance_discharge_recall_months: months })
}

// --- the panel, and deleting -------------------------------------------------------
const panel = ref<{ tpl: CarePlanTemplate | null; key: number } | null>(null)
let panelKey = 0
function openPanel(tpl: CarePlanTemplate | null) {
  panel.value = { tpl, key: ++panelKey }
}
async function onChanged(id: string) {
  await loadTemplates()
  // A new template stays open, now as itself, so the rest can be filled in.
  if (panel.value && !panel.value.tpl) panel.value = { tpl: templates.value.find((x) => x.id === id) ?? null, key: panel.value.key }
  else if (panel.value?.tpl) panel.value.tpl = templates.value.find((x) => x.id === id) ?? panel.value.tpl
}

const deleting = ref<CarePlanTemplate | null>(null)
const deleteBusy = ref(false)
async function confirmDelete() {
  if (!deleting.value) return
  deleteBusy.value = true
  const { error } = await supabase.from('care_plan_templates').delete().eq('id', deleting.value.id)
  deleteBusy.value = false
  if (error) {
    showToast(error.message, 'error')
    return
  }
  if (panel.value?.tpl?.id === deleting.value.id) panel.value = null
  deleting.value = null
  await loadTemplates()
}

const maintenanceInfo = computed(() =>
  t(
    'Any of your templates, or none. It is the plan the review proposes at the end of a plan if the patient keeps coming; whoever does the review can change it. If you delete the chosen template, it goes back to «None».',
    'Cualquiera de tus plantillas, o ninguna. Es el plan que propone la revisión al terminar un plan, si el paciente sigue viniendo; quien hace la revisión lo puede cambiar. Si borras la plantilla elegida, queda en «Ninguno».',
  ),
)

const input = 'h-9 touch:h-11 min-w-0 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
const fieldRow = 'flex min-h-[52px] flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line-row py-2 text-[14.5px]'
const fieldLabel = 'flex min-w-0 flex-1 items-center gap-1 text-ink-900'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-40'
const pill = 'inline-flex h-7 items-center rounded-full border border-line bg-surface px-3 text-[13px] text-ink-700'
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="plansWord" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[920px] flex-1 flex-col" data-cy="care-plan-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex items-center gap-3">
            <div class="flex flex-1 items-center gap-1">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ plansWord }}</h2>
              <SettingsHelpIcon :text="t('The clinic\'s plans, ready to start from a patient\'s record: the initial phase, a corrective plan, maintenance. Each patient\'s plan can still be changed.', 'Los planes de la clínica, listos para empezar desde la ficha del paciente: la fase inicial, un plan correctivo, el mantenimiento. El de cada paciente se puede cambiar igualmente.')" />
            </div>
            <UiBtn variant="primary" data-cy="template-new" @click="openPanel(null)">{{ t('New template', 'Nueva plantilla') }}</UiBtn>
          </header>

          <section aria-labelledby="h-templates" class="mt-6" data-cy="care-plan-templates">
            <div class="flex items-center gap-1 pb-2.5">
              <h3 id="h-templates" class="text-[15px] font-medium text-ink-900">{{ t('Templates', 'Plantillas') }}</h3>
              <SettingsHelpIcon :text="t('Drag to put them in order: it is the order they appear in «New care plan».', 'Arrastra para ordenarlas: es el orden en que salen en «Nuevo plan de cuidados».')" />
            </div>
            <template v-if="loading">
              <div v-for="i in 3" :key="i" class="flex min-h-[56px] items-center border-t border-line-row" aria-hidden="true"><UiSkeleton class="ml-10 h-4 w-64 rounded-ctlSm" /></div>
            </template>
            <div v-else-if="!templates.length" class="flex flex-col items-start gap-3 border-t border-line-row py-6" data-cy="templates-empty">
              <p class="text-[14.5px] text-ink-900">{{ t('No templates yet.', 'Aún no hay plantillas.') }}</p>
              <p class="max-w-[520px] text-[13.5px] leading-snug text-ink-muted">
                {{ t("Make the plans you use most, such as an initial phase, a corrective plan or maintenance, and start a patient's plan from them.", 'Crea los planes que más usas, como una fase inicial, un plan correctivo o el mantenimiento, y empieza el plan de un paciente desde ellos.') }}
              </p>
              <UiBtn variant="secondary" data-cy="template-new-first" @click="openPanel(null)">{{ t('Create the first template', 'Crear la primera plantilla') }}</UiBtn>
            </div>
            <ol v-else :aria-label="t('Templates, in order', 'Plantillas, en orden')">
              <li
                v-for="(tpl, i) in templates"
                :key="tpl.id"
                class="group relative flex min-h-[60px] items-center gap-3 border-t border-line-row py-2"
                :class="[drag.dragIndex.value === i ? 'opacity-40' : '', panel?.tpl?.id === tpl.id ? 'bg-surface-subtle' : '']"
                data-cy="template-row"
                v-bind="drag.rowBindings(tpl.id, i)"
              >
                <span v-if="drag.dropLine(i)" class="pointer-events-none absolute inset-x-0 h-0.5 bg-ink-900" :class="drag.dropLine(i) === 'below' ? '-bottom-px' : '-top-px'" aria-hidden="true" />
                <button
                  type="button"
                  class="flex h-[34px] w-7 shrink-0 cursor-grab items-center justify-center rounded-ctl text-ink-faint active:cursor-grabbing hover:text-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-900"
                  :title="t('Drag to reorder', 'Arrastra para cambiar el orden')"
                  :aria-label="t(`Move ${tpl.name} (↑ ↓)`, `Mover ${tpl.name} (↑ ↓)`)"
                  data-cy="template-drag-handle"
                  v-bind="drag.handleBindings(tpl.id, i, templates.length)"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
                </button>
                <button type="button" class="flex min-w-0 flex-1 flex-col items-start gap-1.5 py-1 text-left sm:flex-row sm:items-center sm:gap-4" data-cy="template-open" @click="openPanel(tpl)">
                  <span class="w-[180px] shrink-0 truncate text-[14.5px] text-ink-900" data-cy="template-name">{{ tpl.name }}</span>
                  <span class="flex flex-wrap items-center gap-1.5" data-cy="template-summary">
                    <template v-for="(p, j) in phasesOf(tpl)" :key="j">
                      <svg v-if="j > 0" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="text-ink-faint3" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                      <span :class="pill" data-cy="template-phase-pill">{{ nextPhaseLabel(p, t) }}</span>
                    </template>
                  </span>
                </button>
                <span class="flex shrink-0">
                  <button type="button" :class="iconBtn" :aria-label="t(`Edit ${tpl.name}`, `Editar ${tpl.name}`)" :title="t('Edit', 'Editar')" data-cy="template-edit" @click="openPanel(tpl)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>
                  </button>
                  <button type="button" :class="iconBtn" :aria-label="t(`Delete ${tpl.name}`, `Eliminar ${tpl.name}`)" :title="t('Delete', 'Eliminar')" data-cy="template-delete" @click="deleting = tpl">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                  </button>
                </span>
              </li>
            </ol>
            <div class="border-t border-line-row" />
          </section>

          <section v-if="!loading" aria-labelledby="h-plan-end" class="mt-10" data-cy="plan-end-settings">
            <h3 id="h-plan-end" class="pb-2.5 text-[15px] font-medium text-ink-900">{{ t('When a plan ends', 'Al terminar un plan') }}</h3>
            <div :class="fieldRow">
              <label for="maintenance-template" :class="fieldLabel">
                {{ t('Maintenance plan', 'Plan de mantenimiento') }}
                <SettingsHelpIcon :text="maintenanceInfo" />
              </label>
              <select id="maintenance-template" v-model="maintenanceTemplateId" :class="[input, 'w-[300px]']" data-cy="maintenance-template" @change="setMaintenance(maintenanceTemplateId)">
                <option value="">{{ t('None', 'Ninguno') }}</option>
                <option v-for="tpl in templates" :key="tpl.id" :value="tpl.id">{{ tpl.name }} · {{ carePlanCadenceLabel(tpl, t) }}</option>
              </select>
            </div>
            <div :class="fieldRow">
              <label for="maintenance-membership" :class="fieldLabel">
                {{ t('Offer the membership', 'Ofrecer la membresía') }}
                <SettingsHelpIcon :text="t('Offered with the maintenance plan when a plan ends. If the patient accepts, they are signed up to it.', 'Se ofrece junto al plan de mantenimiento al terminar un plan. Si el paciente la acepta, se le da de alta en ella.')" />
              </label>
              <select id="maintenance-membership" v-model="membershipId" :class="[input, 'w-[300px]']" data-cy="maintenance-membership" @change="saveMembership">
                <option value="">{{ t('None', 'Ninguna') }}</option>
                <option v-for="m in memberships" :key="m.id" :value="m.id">{{ m.name }} · {{ formatEur(m.price_cents) }}{{ periodLabel(m) }}</option>
              </select>
            </div>
            <div :class="fieldRow">
              <label for="maintenance-recall" :class="fieldLabel">
                {{ t('At discharge, back in Recalls', 'Al dar el alta, volver a Recuperaciones') }}
                <SettingsHelpIcon :text="t('A discharged patient leaves Recalls until then, and comes back on their own.', 'Un paciente dado de alta sale de Recuperaciones hasta entonces, y vuelve solo.')" />
              </label>
              <span class="flex items-center gap-2 text-[14px] text-ink-900">
                {{ t('After', 'A los') }}
                <input id="maintenance-recall" v-model.number="recallMonths" type="number" min="1" max="24" :class="[input, 'w-16 px-2 text-center tabular-nums']" data-cy="maintenance-recall-months" @change="saveMonths" />
                {{ recallMonths === 1 ? t('month', 'mes') : t('months', 'meses') }}
              </span>
            </div>
            <div class="border-t border-line-row" />
          </section>
        </div>
      </div>
    </div>

    <SettingsCarePlanTemplatePanel v-if="panel" :key="panel.key" :template="panel.tpl" :next-order="nextOrder" @close="panel = null" @changed="onChanged" @remove="(tpl) => (deleting = tpl)" />
    <SettingsSaveState v-if="!panel" :state="saveState" />

    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :busy="deleteBusy"
      :title="t(`Delete ${deleting.name}?`, `¿Eliminar ${deleting.name}?`)"
      :confirm-label="t('Delete template', 'Eliminar plantilla')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">
        {{ t("Patients' plans started from it stay as they are.", 'Los planes de los pacientes que empezaron con ella se quedan como están.') }}
        <template v-if="deleting.is_maintenance">{{ t(' It is the maintenance plan: that goes back to «None».', ' Es el plan de mantenimiento: queda en «Ninguno».') }}</template>
      </p>
    </UiConfirmDialog>
  </div>
</template>

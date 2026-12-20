<script setup lang="ts">
import { EMAIL_TEMPLATES, FLOW_TEMPLATES, type AutomationTemplate } from '~/utils/automationTemplates'
import { say } from '~/utils/automationCatalog'

// "Start from a template": a card per automation, grouped by what it is for
// (canvas «Automatizaciones · propuesta», row 2, 19 Dec 2026: no pills, the
// group a grey line above). Choosing one creates it, PAUSED, with the clinic's
// name and address written in, and opens it in the builder -- these reach
// real patients, and one that started sending because someone wanted to see
// what the button did would be a bad way to find out.

const props = defineProps<{ existingNames: string[]; hasGrowth: boolean }>()
const emit = defineEmits<{ close: []; created: [id: string] }>()
const t = useT()
const { create: createFrom, creating, error } = useCreateFromTemplate()

// Matched on the name in the clinic's language, because a rule records no
// template of origin: renaming one lets it be added again, the forgiving way
// round.
const taken = computed(() => new Set(props.existingNames.map((n) => n.trim().toLowerCase())))
const isAdded = (tpl: AutomationTemplate) => taken.value.has(say(t, tpl.name).trim().toLowerCase())
const locked = (tpl: AutomationTemplate) => !!tpl.growth && !props.hasGrowth

const GROUPS: { label: [string, string]; keys: string[] }[] = [
  { label: ['Win patients back', 'Recuperar pacientes'], keys: ['win-back-after-visit', 'recall-second-visit', 'recall-maintenance-3m', 'recall-reactivation-6m', 'unfinished-care-plans'] },
  { label: ['Before and after the visit', 'Antes y después de la visita'], keys: ['reminder-24h', 'first-visit-welcome', 'satisfaction-check', 'no-show', 'referral-thanks'] },
  { label: ['Payments and dates', 'Pagos y fechas'], keys: ['payment-reminder', 'birthday', 'ask-for-review'] },
]
const groups = computed(() => {
  const placed = new Set(GROUPS.flatMap((g) => g.keys))
  const list = GROUPS.map((g) => ({ label: t(g.label[0], g.label[1]), items: g.keys.map((k) => FLOW_TEMPLATES.find((x) => x.key === k)).filter((x): x is AutomationTemplate => !!x) }))
  // Anything added to the catalog later, and the lead one, still shows.
  const rest = FLOW_TEMPLATES.filter((x) => !placed.has(x.key))
  if (rest.length) list.push({ label: t('Leads', 'Leads'), items: rest })
  list.push({ label: t('Emails for patients', 'Emails para pacientes'), items: EMAIL_TEMPLATES })
  return list.filter((g) => g.items.length)
})

async function create(tpl: AutomationTemplate) {
  if (locked(tpl)) return
  const id = await createFrom(tpl)
  if (id) emit('created', id)
}
</script>

<template>
  <UiModal :title="t('Start from a template', 'Empezar desde una plantilla')" size="xl" data-test="templates-dialog" @close="emit('close')">
    <p class="-mt-2 text-[14px] text-ink-500">{{ t("It is created paused, with your clinic's details. You read it before switching it on.", 'Se crea pausada y con los datos de tu clínica. La revisas antes de activarla.') }}</p>
    <section v-for="g in groups" :key="g.label" class="mt-5">
      <h3 class="mb-2.5 text-[13px] font-normal text-ink-muted">{{ g.label }}</h3>
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <button
          v-for="tpl in g.items"
          :key="tpl.key"
          type="button"
          class="group flex min-h-[124px] flex-col gap-1.5 rounded-card border border-line bg-surface p-4 text-left outline-none hover:border-line-control focus-visible:shadow-focus disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="!!creating || locked(tpl)"
          :data-test="`template-${tpl.key}`"
          @click="create(tpl)"
        >
          <span class="text-[14.5px] font-medium text-ink-900">{{ say(t, tpl.name) }}</span>
          <span class="text-[13px] leading-snug text-ink-600">{{ say(t, tpl.description) }}</span>
          <span class="mt-auto flex items-center justify-between gap-3 pt-1 text-[12.5px] text-ink-muted">
            <span>{{ creating === tpl.key ? t('Creating…', 'Creando…') : say(t, tpl.summary) }}</span>
            <span v-if="locked(tpl)" class="shrink-0 whitespace-nowrap">{{ t('Needs Growth', 'Necesita Growth') }}</span>
            <span v-else-if="isAdded(tpl)" class="shrink-0 whitespace-nowrap" data-test="template-added">{{ t('You have it', 'Ya la tienes') }}</span>
            <span v-else class="hidden shrink-0 items-center gap-1 whitespace-nowrap text-ink-900 group-hover:flex group-focus-visible:flex">
              {{ t('Use', 'Usar') }}
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="h-3.5 w-3.5"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
            </span>
          </span>
        </button>
      </div>
    </section>
    <p v-if="error" class="mt-3 text-[13px] text-danger-text">{{ error }}</p>
  </UiModal>
</template>

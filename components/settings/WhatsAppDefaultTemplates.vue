<script setup lang="ts">
import { templateEditBlocker, templateRejectionReason, type ExistingTemplate } from '~/utils/whatsappTemplateDraft'
import {
  DEFAULT_TEMPLATE_GROUPS,
  DEFAULT_TEMPLATES,
  defaultTemplateBody,
  type DefaultTemplate,
  type DefaultTemplateKey,
  type DefaultTemplateResult,
} from '~/utils/whatsappDefaultTemplates'

// Settings › WhatsApp › Plantillas › "Las de QuiroFlow": every message
// QuiroFlow starts a conversation with, the template it uses and where that
// stands at Meta, with the text already written for the ones still missing.
//
// A clinic that has none of them yet (just connected) gets the whole list as
// checkboxes instead, to send in one go -- or "Not now", which lands here.
//
// Choosing a template of the clinic's own for a message, and what fills its
// blanks, is the parent's: it comes in through the `use` slot, behind "···",
// and opens by itself when something there needs attention.

type Listed = ExistingTemplate & { rejectedReason?: string | null }

const props = defineProps<{
  templates: Listed[]
  inReview: Listed[]
  /** Meta's list has been read: "not there" means something. */
  loaded: boolean
  connected: boolean
  /** The template chosen now for each message that has an account column. */
  chosen: Partial<Record<DefaultTemplateKey, string>>
  /** Messages whose `use` slot needs to be seen: a warning, or no list to pick from. */
  autoOpen: Partial<Record<DefaultTemplateKey, boolean>>
  accountId: string
  /** Whether a visit type takes a deposit, an online booking has a notify number, Leads has one: what to tick first. */
  usesDeposits: boolean
  hasBookingNotify: boolean
  hasLeadNotify: boolean
  /** A message to open and scroll to on arrival (?open= from a link elsewhere). */
  openKey?: string | null
}>()
const emit = defineEmits<{ changed: []; edit: [template: Listed]; use: [template: DefaultTemplate] }>()
const t = useT()

type State = 'missing' | 'unchosen' | 'approved' | 'review' | 'rejected' | 'not_at_meta' | 'unknown'

const nameFor = (d: DefaultTemplate) => (d.columns ? (props.chosen[d.key] ?? '').trim() : d.name)
const approvedOf = (name: string) => props.templates.filter((x) => x.name === name)
const reviewOf = (name: string) => props.inReview.filter((x) => x.name === name)

function stateOf(d: DefaultTemplate): State {
  const name = nameFor(d)
  if (!props.loaded) return name ? 'unknown' : 'missing'
  // Nothing chosen, but a template under QuiroFlow's own name is at Meta.
  if (!name) return approvedOf(d.name).length ? 'unchosen' : 'missing'
  const approved = approvedOf(name)
  const review = reviewOf(name)
  if (approved.length) return 'approved'
  if (review.some((x) => x.status === 'REJECTED' || x.status === 'DISABLED')) return 'rejected'
  if (review.length) return 'review'
  // Our own name, not at Meta: it was never sent (or was deleted). Someone
  // else's name not at Meta is the clinic's own mistake, said as such.
  return name === d.name ? 'missing' : 'not_at_meta'
}

const langs = (list: Listed[]) => [...new Set(list.map((x) => x.language))].join(', ')
function statusText(d: DefaultTemplate): string {
  const name = nameFor(d)
  const state = stateOf(d)
  if (state === 'missing') return t('Not created', 'Sin crear')
  if (state === 'unchosen') return t('At Meta, but not chosen: not sent', 'Está en Meta, pero sin elegir: no se envía')
  if (state === 'unknown') return name
  if (state === 'not_at_meta') return t('Not at Meta: not sent', 'No está en Meta: no se envía')
  const review = reviewOf(name)
  if (state === 'review') return t('In review at Meta · not sent yet', 'En revisión en Meta · todavía no se envía')
  if (state === 'rejected') {
    const reason = review.find((x) => x.rejectedReason)?.rejectedReason
    const why = reason ? templateRejectionReason(reason) : null
    return why ? t(`Rejected: ${why.en}`, `Rechazada: ${why.es}`) : t('Rejected by Meta', 'Rechazada por Meta')
  }
  const rejected = review.filter((x) => x.status === 'REJECTED')
  const pending = review.filter((x) => x.status !== 'REJECTED')
  let text = t(`Approved · ${langs(approvedOf(name))}`, `Aprobada · ${langs(approvedOf(name))}`)
  if (rejected.length) text += t(` · ${langs(rejected)} rejected`, ` · ${langs(rejected)} rechazada`)
  if (pending.length) text += t(` · ${langs(pending)} in review`, ` · ${langs(pending)} en revisión`)
  return text
}

/** The variant "Edit" opens: the Spanish one when there is one. */
function editable(d: DefaultTemplate): Listed | null {
  const name = nameFor(d)
  const state = stateOf(d)
  const pool = state === 'approved' ? approvedOf(name) : state === 'rejected' ? reviewOf(name).filter((x) => x.status === 'REJECTED') : []
  const pick = pool.find((x) => x.language === 'es') ?? pool[0] ?? null
  return pick && !templateEditBlocker(pick) ? pick : null
}

const groups = computed(() =>
  DEFAULT_TEMPLATE_GROUPS.map((g) => ({
    ...g,
    rows: DEFAULT_TEMPLATES.filter((d) => d.group === g.key),
  })),
)
const missing = computed(() => DEFAULT_TEMPLATES.filter((d) => stateOf(d) === 'missing'))
const ready = computed(() => DEFAULT_TEMPLATES.filter((d) => stateOf(d) === 'approved').length)
const canSend = computed(() => props.connected && props.loaded)

// --- the first time: all of them, as a list to tick ---
const dismissKey = computed(() => `qf.whatsapp-defaults-later.${props.accountId}`)
const dismissed = ref(false)
onMounted(() => {
  try {
    dismissed.value = localStorage.getItem(dismissKey.value) === '1'
  } catch {
    // Storage blocked: the list shows again next time, which is harmless.
  }
})
// Only a number with nothing at Meta yet, which is what a clinic that has
// just connected has: one that already runs templates of its own goes
// straight to the list.
const firstTime = computed(() => canSend.value && !dismissed.value && props.templates.length === 0 && props.inReview.length === 0)
function notNow() {
  dismissed.value = true
  try {
    localStorage.setItem(dismissKey.value, '1')
  } catch {
    // Storage blocked: dismissed for this visit only.
  }
}
/** Not ticked to begin with: what the clinic does not use yet. */
function unusedHint(d: DefaultTemplate): string {
  if (d.key.startsWith('deposit_') && !props.usesDeposits) return t('You do not take deposits yet', 'No usas depósitos todavía')
  if (d.key === 'staff_booking' && !props.hasBookingNotify) return t('No notify number in Online Booking', 'Sin número de aviso en Reserva online')
  if (d.key === 'staff_lead' && !props.hasLeadNotify) return t('No notify number in Leads', 'Sin número de aviso en Leads')
  return ''
}
const ticked = ref<Record<string, boolean>>({})
watch(
  () => [props.usesDeposits, props.hasBookingNotify, props.hasLeadNotify],
  () => {
    ticked.value = Object.fromEntries(DEFAULT_TEMPLATES.map((d) => [d.key, !unusedHint(d)]))
  },
  { immediate: true },
)
const tickedList = computed(() => DEFAULT_TEMPLATES.filter((d) => ticked.value[d.key]))

// Texts changed in the draft from the first-time list, kept until they are sent.
const custom = ref<Partial<Record<DefaultTemplateKey, Record<string, string>>>>({})
const bodiesFor = (d: DefaultTemplate) =>
  custom.value[d.key] ?? {
    es: defaultTemplateBody(d, 'es'),
    en: defaultTemplateBody(d, 'en'),
  }

// --- the draft ---
const drafting = ref<{ d: DefaultTemplate; mode: 'send' | 'save' } | null>(null)
function savedDraft(bodies: Record<string, string>) {
  if (drafting.value) custom.value = { ...custom.value, [drafting.value.d.key]: bodies }
  drafting.value = null
}
function sentDraft(result: DefaultTemplateResult) {
  drafting.value = null
  showResults([result])
  emit('changed')
}

// --- sending several at once ---
const sending = ref(false)
const sendError = ref('')
const results = ref<DefaultTemplateResult[] | null>(null)
async function sendMany(list: DefaultTemplate[]) {
  if (!list.length || sending.value) return
  sending.value = true
  sendError.value = ''
  try {
    const res = await useStaffFetch<{ results: DefaultTemplateResult[] }>('/api/whatsapp/default-templates', {
      method: 'POST',
      body: {
        templates: list.map((d) => ({ key: d.key, bodies: bodiesFor(d) })),
      },
    })
    showResults(res.results)
    custom.value = {}
    emit('changed')
  } catch (e) {
    sendError.value = withServerDetail(t('Could not send them to Meta.', 'No se han podido enviar a Meta.'), e, t('Detail:', 'Detalle:'))
  } finally {
    sending.value = false
  }
}
function showResults(list: DefaultTemplateResult[]) {
  results.value = list
}
const sentCount = computed(() => (results.value ?? []).filter((r) => r.created.length).length)
const failures = computed(() =>
  (results.value ?? []).flatMap((r) => {
    const d = DEFAULT_TEMPLATES.find((x) => x.key === r.key)
    return r.failed.map((f) => ({
      key: `${r.key}.${f.language}`,
      title: d ? t(d.title.en, d.title.es) : r.name,
      language: f.language,
      problem: t(f.problem.en, f.problem.es),
    }))
  }),
)

// --- "···": the parent's controls for choosing another template ---
const opened = ref<Partial<Record<DefaultTemplateKey, boolean>>>({})
const isOpen = (d: DefaultTemplate) => !!d.columns && (opened.value[d.key] ?? !!props.autoOpen[d.key])
// Once open by itself it stays open: picking the template that answers the
// warning should not fold the controls away under the person's hand.
watch(
  () => props.autoOpen,
  (auto) => {
    const add = Object.fromEntries(Object.entries(auto).filter(([k, v]) => v && opened.value[k as DefaultTemplateKey] === undefined).map(([k]) => [k, true]))
    if (Object.keys(add).length) opened.value = { ...opened.value, ...add }
  },
  { immediate: true },
)
onMounted(() => {
  const d = DEFAULT_TEMPLATES.find((x) => x.key === props.openKey)
  if (!d) return
  if (d.columns) opened.value = { ...opened.value, [d.key]: true }
  nextTick(() => document.querySelector(`[data-default-key="${d.key}"]`)?.scrollIntoView({ block: 'center' }))
})
</script>

<template>
  <section class="flex flex-col gap-6" data-cy="whatsapp-defaults">
    <!-- Just connected: everything QuiroFlow sends, ticked, to send at once. -->
    <template v-if="firstTime">
      <div class="flex max-w-[680px] flex-col gap-2" data-cy="whatsapp-defaults-first-time">
        <h2 class="text-[20px] font-semibold text-ink-900">
          {{ t('Your WhatsApp is connected. Now the templates.', 'Tu WhatsApp ya está conectado. Ahora, las plantillas.') }}
        </h2>
        <p class="text-[14px] leading-relaxed text-ink-500">
          {{
            t(
              'These are the messages QuiroFlow sends. They are already written: send them to Meta and each one is used as soon as it is approved.',
              'Estos son los mensajes que envía QuiroFlow. Ya están redactados: envíalos a Meta y cada uno se usa en cuanto lo aprueba.',
            )
          }}
        </p>
      </div>
      <fieldset class="flex max-w-[760px] flex-col">
        <legend class="sr-only">
          {{ t('Templates to send', 'Plantillas que enviar') }}
        </legend>
        <div v-for="d in DEFAULT_TEMPLATES" :key="d.key" class="flex min-h-[48px] items-center gap-3 border-t border-line-row py-2" :data-default-key="d.key">
          <input :id="`tick-${d.key}`" v-model="ticked[d.key]" type="checkbox" class="h-[18px] w-[18px] accent-ink-900" data-cy="whatsapp-default-tick" />
          <label :for="`tick-${d.key}`" class="flex-1 text-[14.5px]" :class="ticked[d.key] ? 'text-ink-900' : 'text-ink-muted'">
            {{ t(d.title.en, d.title.es) }}
            <span v-if="!ticked[d.key] && unusedHint(d)" class="ml-1.5 text-[12.5px] text-ink-faint2">{{ unusedHint(d) }}</span>
            <span v-if="custom[d.key]" class="ml-1.5 text-[12.5px] text-ink-muted">{{ t('· text changed', '· texto cambiado') }}</span>
          </label>
          <button type="button" class="text-[13.5px] text-ink-500 hover:text-ink-900" data-cy="whatsapp-default-view" @click="drafting = { d, mode: 'save' }">
            {{ t('See text', 'Ver texto') }}
          </button>
        </div>
      </fieldset>
      <div class="flex flex-wrap items-center gap-5">
        <UiBtn variant="primary" :disabled="sending || !tickedList.length" data-cy="whatsapp-defaults-send-ticked" @click="sendMany(tickedList)">
          {{
            sending
              ? t('Sending…', 'Enviando…')
              : tickedList.length === 1
                ? t('Send 1 to Meta', 'Enviar 1 a Meta')
                : t(`Send ${tickedList.length} to Meta`, `Enviar las ${tickedList.length} a Meta`)
          }}
        </UiBtn>
        <button type="button" class="text-[14px] text-ink-900 hover:text-brand" data-cy="whatsapp-defaults-not-now" @click="notNow">
          {{ t('Not now', 'Ahora no') }}
        </button>
      </div>
    </template>

    <template v-else>
      <div class="flex flex-wrap items-end justify-between gap-6">
        <div class="flex max-w-[640px] flex-col gap-1.5">
          <h2 class="text-[18px] font-semibold text-ink-900">
            {{ t('The ones QuiroFlow uses', 'Las que usa QuiroFlow') }}
          </h2>
          <p class="text-[14px] leading-relaxed text-ink-500">
            {{
              t(
                'WhatsApp only lets a business start a conversation with a template Meta has approved. They are already written: check the text, change it if you like and send them. Each one is used as soon as Meta approves it.',
                'WhatsApp solo deja empezar una conversación con una plantilla aprobada por Meta. Ya las tienes redactadas: revisa el texto, cámbialo si quieres y envíalas. Cada una se usa en cuanto Meta la aprueba.',
              )
            }}
          </p>
          <p v-if="loaded" class="text-[13px] text-ink-muted" data-cy="whatsapp-defaults-count">
            <template v-if="missing.length">{{
              t(
                `${ready} of ${DEFAULT_TEMPLATES.length} ready · ${missing.length} not created, and those messages are not sent`,
                `${ready} de ${DEFAULT_TEMPLATES.length} listas · ${missing.length} sin crear, y esos mensajes no se envían`,
              )
            }}</template>
            <template v-else>{{ t(`${ready} of ${DEFAULT_TEMPLATES.length} ready`, `${ready} de ${DEFAULT_TEMPLATES.length} listas`) }}</template>
          </p>
        </div>
        <UiBtn v-if="canSend && missing.length" variant="primary" :disabled="sending" data-cy="whatsapp-defaults-send-missing" @click="sendMany(missing)">
          {{
            sending
              ? t('Sending…', 'Enviando…')
              : missing.length === 1
                ? t('Send the missing one', 'Enviar la que falta')
                : t(`Send the ${missing.length} missing`, `Enviar las ${missing.length} que faltan`)
          }}
        </UiBtn>
      </div>

      <section v-for="g in groups" :key="g.key" class="flex flex-col">
        <h3 class="pb-2 text-[13px] font-normal text-ink-muted">
          {{ t(g.label.en, g.label.es) }}
        </h3>
        <div v-for="d in g.rows" :key="d.key" class="border-t border-line-row" data-cy="whatsapp-default-row" :data-default-key="d.key" :data-state="stateOf(d)">
          <div class="grid grid-cols-1 items-center gap-x-6 gap-y-1 py-3.5 md:grid-cols-[minmax(0,1fr)_240px_170px]">
            <div class="flex min-w-0 flex-col gap-0.5">
              <span class="text-[14.5px] font-medium text-ink-900">{{ t(d.title.en, d.title.es) }}</span>
              <span class="text-[13px] leading-snug text-ink-muted">{{ t(d.when.en, d.when.es) }}</span>
            </div>
            <div class="flex min-w-0 flex-col gap-0.5">
              <span
                class="text-[13.5px]"
                :class="['missing', 'unchosen', 'rejected', 'not_at_meta'].includes(stateOf(d)) ? 'text-ink-900' : 'text-ink-500'"
                data-cy="whatsapp-default-status"
                >{{ statusText(d) }}</span
              >
              <span v-if="nameFor(d)" class="truncate text-[12.5px] tabular-nums text-ink-faint2">{{ nameFor(d) }}</span>
            </div>
            <div class="flex items-center justify-end gap-3">
              <button
                v-if="stateOf(d) === 'missing' && canSend"
                type="button"
                class="text-[13.5px] font-medium text-ink-900 hover:text-brand"
                data-cy="whatsapp-default-action"
                @click="drafting = { d, mode: 'send' }"
              >
                {{ t('Review draft', 'Revisar borrador') }}
              </button>
              <button v-else-if="stateOf(d) === 'unchosen'" type="button" class="text-[13.5px] font-medium text-ink-900 hover:text-brand" data-cy="whatsapp-default-use" @click="emit('use', d)">
                {{ t('Use this one', 'Usar esta') }}
              </button>
              <button
                v-else-if="editable(d)"
                type="button"
                class="text-[13.5px] font-medium text-ink-900 hover:text-brand"
                data-cy="whatsapp-default-action"
                @click="emit('edit', editable(d)!)"
              >
                {{ stateOf(d) === 'rejected' ? t('Review and resend', 'Revisar y reenviar') : t('Edit', 'Editar') }}
              </button>
              <button
                v-if="d.columns"
                type="button"
                class="flex h-8 w-8 items-center justify-center rounded-ctlSm text-ink-muted hover:bg-surface-subtle"
                :aria-expanded="isOpen(d)"
                :aria-label="t('Use another template', 'Usar otra plantilla')"
                :title="t('Use another template', 'Usar otra plantilla')"
                data-cy="whatsapp-use-other"
                @click="opened = { ...opened, [d.key]: !isOpen(d) }"
              >
                ···
              </button>
            </div>
          </div>
          <div v-if="isOpen(d)" class="pb-4 md:pl-0">
            <slot name="use" :template="d" />
          </div>
        </div>
      </section>
    </template>

    <p v-if="sendError" class="text-[13px] text-danger-text" data-cy="whatsapp-defaults-error">
      {{ sendError }}
    </p>
    <div v-if="results" class="flex flex-col gap-1 text-[13.5px]" aria-live="polite">
      <p v-if="sentCount" class="text-ink-700" data-cy="whatsapp-defaults-sent">
        {{
          sentCount === 1
            ? t('Sent to Meta. It is used as soon as it is approved, usually within minutes.', 'Enviada a Meta. Se usa en cuanto la aprueba, normalmente en unos minutos.')
            : t(
                `${sentCount} templates sent to Meta. Each is used as soon as it is approved, usually within minutes.`,
                `${sentCount} plantillas enviadas a Meta. Cada una se usa en cuanto la aprueba, normalmente en unos minutos.`,
              )
        }}
      </p>
      <p v-for="f in failures" :key="f.key" class="text-danger-text" data-cy="whatsapp-defaults-failed">{{ f.title }} · {{ f.language }}: {{ f.problem }}</p>
    </div>

    <SettingsWhatsAppDefaultDraft
      v-if="drafting"
      :template="drafting.d"
      :mode="drafting.mode"
      :bodies="drafting.mode === 'save' ? bodiesFor(drafting.d) : null"
      @close="drafting = null"
      @saved="savedDraft"
      @sent="sentDraft"
    />
  </section>
</template>

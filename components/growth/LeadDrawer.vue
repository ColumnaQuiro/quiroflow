<script setup lang="ts">
import type { GrowthLeadDetail, LeadTimelineKind } from '~/composables/useGrowthLeadDetail'

const props = defineProps<{ lead: GrowthLeadDetail }>()
// `move` asks the page for its stage sheet (components/growth/LeadMoveSheet.vue):
// the page has the stages and their counts, the drawer only this lead.
const emit = defineEmits<{ close: []; converted: [patientId: string]; changed: []; move: [] }>()

const t = useT()
const { showToast } = useToast()

// The estimated value, edited in place. Emptying it hands the lead back to
// the account's default (Settings → Leads) rather than setting it to zero.
const editingValue = ref(false)
const valueDraft = ref('')
const savingValue = ref(false)
function startEditValue() {
  valueDraft.value = props.lead.valueCents === null ? '' : String(props.lead.valueCents / 100)
  editingValue.value = true
}
async function saveValue() {
  const raw = valueDraft.value.trim().replace(',', '.')
  const euros = raw === '' ? null : Number(raw)
  if (euros !== null && (!Number.isFinite(euros) || euros < 0)) {
    showToast(t('Enter an amount in euros, or leave it empty.', 'Escribe un importe en euros, o déjalo vacío.'), 'error')
    return
  }
  savingValue.value = true
  try {
    await useStaffFetch(`/api/growth/leads/${props.lead.id}`, { method: 'PATCH', body: { estimatedValueCents: euros === null ? null : Math.round(euros * 100) } })
    editingValue.value = false
    emit('changed')
  } catch {
    showToast(t('Could not save the value.', 'No se ha podido guardar el valor.'), 'error')
  } finally {
    savingValue.value = false
  }
}
// The footer's quick actions. Message opens the lead's thread in the Inbox
// (?open=lead:<id>, as a push notification does); Call needs a number; Book
// needs a patient, so on a lead who is not one yet it converts first -- the
// same duplicate check as "Convert to patient" -- and then goes to the
// calendar.
const phoneHref = computed(() => (props.lead.phone ? `tel:${props.lead.phone.replace(/[^\d+]/g, '')}` : null))
const inboxHref = computed(() => ({ path: '/inbox', query: { open: `lead:${props.lead.id}` } }))
const bookHref = computed(() => (props.lead.patientId ? { path: '/calendar', query: { patient: props.lead.patientId } } : null))

// Dot colour carries what kind of thing happened, so the timeline can be
// skimmed vertically: indigo where the AI acted, green where the clinic
// calendar or the patient did, purple for the qualification decision, grey
// for anything not yet real.
const DOT: Record<LeadTimelineKind, string> = {
  form: 'bg-ink-faint3',
  conversation: 'bg-brand',
  qualification: 'bg-info-text',
  appointment: 'bg-success-text',
  reminder: 'bg-ink-faint3',
  note: 'bg-ink-faint3',
  stage_change: 'bg-ink-faint3',
}

function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  // A dialog opened from the drawer (the one after converting) is on top and
  // answers Escape itself, by calling preventDefault. Its listener was added
  // after this one, so it has not run yet: look once the event is done.
  setTimeout(() => {
    if (!e.defaultPrevented) emit('close')
  })
}
onMounted(() => document.addEventListener('keydown', onKeydown))
onUnmounted(() => document.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="fixed inset-0 z-50 flex justify-end">
    <div class="absolute inset-0 bg-scrim/20" @click="emit('close')" />

    <aside
      class="relative flex h-full w-full max-w-[720px] flex-col bg-surface shadow-drawer"
      role="dialog"
      aria-modal="true"
      :aria-label="`${t('Lead', 'Lead')} ${lead.name}`"
    >
      <header class="flex shrink-0 flex-col gap-3 border-b border-line px-5 py-4">
        <div class="flex items-start justify-between gap-3">
          <div class="flex min-w-0 items-center gap-2.5">
            <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-tintBorder bg-brand-tint text-[12px] font-normal text-brand-text">
              {{ lead.initials }}
            </span>
            <div class="flex min-w-0 flex-col">
              <span class="break-words text-[15px] font-normal tracking-tightTitle text-ink-900"><span class="pii">{{ lead.name }}</span></span>
              <span class="tabular-nums text-[11px] text-ink-faint">{{ lead.reference }} · {{ lead.createdAt }}</span>
            </div>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <UiPill v-if="lead.aiHandling" tone="brand" dot>{{ t('AI handling', 'IA gestionando') }}</UiPill>
            <button
              type="button"
              class="flex h-7 w-7 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle touch:h-10 touch:w-10"
              :aria-label="t('Close', 'Cerrar')"
              @click="emit('close')"
            >
              <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" /></svg>
            </button>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
          <!-- A button now, not a label: dragging was the only way to move a
          lead, and a finger or a keyboard cannot drag. -->
          <button
            type="button"
            class="flex h-7 items-center gap-1.5 rounded-ctl border border-line-control bg-surface px-2.5 text-[11.5px] font-normal text-ink-700 hover:border-line-controlHover touch:h-11 max-sm:w-full max-sm:px-3 max-sm:text-[13px]"
            :aria-label="t(`Stage: ${lead.stage}. Change stage`, `Etapa: ${lead.stage}. Cambiar etapa`)"
            data-test="lead-stage"
            @click="emit('move')"
          >
            <span class="max-sm:text-[11px] max-sm:font-medium max-sm:uppercase max-sm:tracking-[.07em] max-sm:text-ink-faint">{{ t('Stage', 'Etapa') }}<span class="sm:inline max-sm:hidden">:</span></span>
            <span class="max-sm:flex-1 max-sm:text-left max-sm:font-normal">{{ lead.stage }}</span>
            <svg width="10" height="10" viewBox="0 0 10 10" class="shrink-0 text-ink-faint" aria-hidden="true"><path d="M2 4l3 3 3-3" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" /></svg>
          </button>
          <div class="flex flex-col">
            <span class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">{{ t('Source', 'Origen') }}</span>
            <span class="text-[11.5px] text-ink-700">{{ lead.source }}</span>
          </div>
          <div class="flex flex-col">
            <span class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">{{ t('Estimated value', 'Valor estimado') }}</span>
            <form v-if="editingValue" class="flex items-center gap-1" data-test="lead-value-form" @submit.prevent="saveValue">
              <input
                v-model="valueDraft"
                inputmode="decimal"
                class="h-7 w-20 rounded-ctlSm touch:h-10 border border-line-control bg-surface px-1.5 tabular-nums text-[11.5px] text-ink-700"
                :placeholder="t('Default', 'Por defecto')"
                :aria-label="t('Estimated value in euros', 'Valor estimado en euros')"
                data-test="lead-value-input"
                @keydown.escape.stop="editingValue = false"
              />
              <span class="text-[11.5px] text-ink-muted">{{ currencySymbol() }}</span>
              <button type="submit" class="text-[11px] font-normal text-brand-text hover:underline" :disabled="savingValue" data-test="lead-value-save">{{ t('Save', 'Guardar') }}</button>
            </form>
            <button
              v-else
              type="button"
              class="text-left tabular-nums text-[11.5px] text-ink-700 hover:text-brand-text hover:underline"
              :title="t('Change the estimated value', 'Cambiar el valor estimado')"
              data-test="lead-value"
              @click="startEditValue"
            >
              {{ lead.value }}<span v-if="lead.valueIsDefault" class="ml-1 font-sans text-[11px] text-ink-faint">{{ t('(default)', '(por defecto)') }}</span>
            </button>
          </div>
          <div class="flex flex-col">
            <span class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">{{ t('Owner', 'Responsable') }}</span>
            <span class="text-[11.5px] text-ink-700">{{ lead.owner }}</span>
          </div>
        </div>
      </header>

      <!-- One scrolling column below lg, with the contact rail under the
      timeline. The rail used to be hidden there outright, so on the front
      desk's iPad and on a phone the lead's phone number and email were
      nowhere in the drawer. -->
      <div class="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        <div class="px-5 py-4 lg:flex-1 lg:overflow-y-auto">
          <div class="mb-3 flex items-baseline justify-between">
            <h3 class="text-[12.5px] font-semibold tracking-tightTitle text-ink-900">{{ t('Timeline', 'Cronología') }}</h3>
            <span class="text-[11px] text-ink-faint">{{ t('Newest last', 'Lo más reciente al final') }}</span>
          </div>

          <ol class="flex flex-col gap-2.5">
            <li v-for="(entry, i) in lead.timeline" :key="entry.id" class="flex gap-2.5">
              <!-- Dot plus the rail beneath it. The last entry gets no rail,
              so the line stops at the timeline instead of trailing off. -->
              <div class="flex shrink-0 flex-col items-center pt-1">
                <span class="h-[7px] w-[7px] rounded-full" :class="DOT[entry.kind]" />
                <span v-if="i < lead.timeline.length - 1" class="mt-1 w-px flex-1 bg-line" />
              </div>

              <div class="flex min-w-0 flex-1 flex-col gap-1.5 pb-1.5">
                <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <span class="text-[12px] font-normal text-ink-900" :class="entry.kind === 'stage_change' ? 'text-ink-muted' : ''">{{ entry.title }}</span>
                  <span class="text-[11px] text-ink-faint">{{ entry.time }}</span>
                </div>

                <div v-if="entry.kind === 'conversation' && entry.body?.messages" class="flex flex-col gap-1.5">
                  <p
                    v-for="(msg, m) in entry.body.messages"
                    :key="m"
                    class="max-w-[82%] rounded-card px-2.5 py-2 text-[12px] leading-[1.45] text-ink-700"
                    :class="msg.from === 'ai'
                      ? 'self-start rounded-bl-[4px] border border-brand-tintBorder bg-brand-tint'
                      : 'self-end rounded-br-[4px] border border-line bg-surface-subtle'"
                  >{{ msg.text }}</p>
                </div>

                <template v-else-if="entry.kind === 'qualification'">
                  <UiPill v-if="entry.body?.verdict" tone="info" class="self-start">{{ entry.body.verdict }}</UiPill>
                  <p class="text-[11.5px] leading-[1.5] text-ink-muted">{{ entry.detail }}</p>
                </template>

                <div
                  v-else-if="entry.kind === 'appointment' && entry.body?.slot"
                  class="flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-success-border bg-success-bg px-2.5 py-2"
                >
                  <div class="flex min-w-0 flex-col">
                    <span class="text-[11.5px] font-normal text-success-text">{{ entry.body.slot }}</span>
                    <span class="text-[11px] text-ink-muted">{{ entry.body.slotDetail }}</span>
                  </div>
                  <NuxtLink to="/calendar" class="shrink-0 whitespace-nowrap text-[11px] font-normal text-success-text hover:underline">
                    {{ t('Open in calendar', 'Abrir en el calendario') }} →
                  </NuxtLink>
                </div>

                <p v-else class="text-[11.5px] leading-[1.5] text-ink-muted">{{ entry.detail }}</p>
              </div>
            </li>
          </ol>
        </div>

        <div class="flex shrink-0 flex-col gap-4 border-t border-line px-5 py-4 lg:w-[232px] lg:overflow-y-auto lg:border-l lg:border-t-0 lg:px-4">
          <section class="flex flex-col gap-1.5">
            <h3 class="text-[11px] font-semibold uppercase tracking-[.07em] text-ink-faint">{{ t('Contact', 'Contacto') }}</h3>
            <span v-for="line in lead.contact" :key="line" class="break-words text-[11.5px] text-ink-700">{{ line }}</span>
          </section>

          <section v-if="lead.attribution.length" class="flex flex-col gap-1.5 border-t border-line-divider pt-3.5">
            <h3 class="text-[11px] font-semibold uppercase tracking-[.07em] text-ink-faint">{{ t('Attribution', 'Atribución') }}</h3>
            <div v-for="row in lead.attribution" :key="row.label" class="flex flex-col">
              <span class="text-[11px] text-ink-faint">{{ row.label }}</span>
              <span class="text-[11.5px] text-ink-700">{{ row.value }}</span>
            </div>
          </section>

          <!-- Hidden until there is consent to show. WhatsApp opt-in and
          data-processing status are real obligations, and inventing a line
          that says "accepted" when nothing recorded it would be the worst
          possible placeholder on this particular rail. -->
          <section v-if="lead.consent?.length" class="flex flex-col gap-1.5 border-t border-line-divider pt-3.5">
            <h3 class="text-[11px] font-semibold uppercase tracking-[.07em] text-ink-faint">{{ t('Consent', 'Consentimiento') }}</h3>
            <span v-for="line in lead.consent" :key="line" class="text-[11.5px] text-ink-700">{{ line }}</span>
          </section>
        </div>
      </div>

      <!-- One row on a phone: Message, Call and Book as icons, the primary
      action taking the rest. It wrapped into two rows there, under a
      timeline that had already lost the room. -->
      <footer class="flex shrink-0 flex-wrap items-center gap-2 border-t border-line bg-surface-subtle px-5 py-3 max-sm:flex-nowrap max-sm:px-4 max-sm:pb-[max(env(safe-area-inset-bottom),0.75rem)]">
        <NuxtLink :to="inboxHref" class="flex h-9 touch:h-11 items-center rounded-ctl border border-line-control bg-surface px-3.5 text-[12.5px] font-normal text-ink-700 hover:bg-surface-subtle max-sm:w-11 max-sm:shrink-0 max-sm:justify-center max-sm:px-0" data-test="lead-message">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" class="sm:hidden" aria-hidden="true"><path d="M4 5h16v11H9l-4 3.5V16H4z" /></svg>
          <span class="max-sm:sr-only">{{ t('Message', 'Mensaje') }}</span>
        </NuxtLink>
        <a v-if="phoneHref" :href="phoneHref" class="flex h-9 touch:h-11 items-center rounded-ctl border border-line-control bg-surface px-3.5 text-[12.5px] font-normal text-ink-700 hover:bg-surface-subtle max-sm:w-11 max-sm:shrink-0 max-sm:justify-center max-sm:px-0" data-test="lead-call">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" class="sm:hidden" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z" /></svg>
          <span class="max-sm:sr-only">{{ t('Call', 'Llamar') }}</span>
        </a>
        <NuxtLink v-if="bookHref" :to="bookHref" class="flex h-9 touch:h-11 items-center rounded-ctl border border-line-control bg-surface px-3.5 text-[12.5px] font-normal text-ink-700 hover:bg-surface-subtle max-sm:w-11 max-sm:shrink-0 max-sm:justify-center max-sm:px-0" data-test="lead-book">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" class="sm:hidden" aria-hidden="true"><path d="M6 5h12a2.5 2.5 0 0 1 2.5 2.5v10.5a2.5 2.5 0 0 1-2.5 2.5H6a2.5 2.5 0 0 1-2.5-2.5V7.5A2.5 2.5 0 0 1 6 5zM3.5 10h17M8 3v4M16 3v4M12 13v5M9.5 15.5h5" /></svg>
          <span class="max-sm:sr-only">{{ t('Book appointment', 'Reservar cita') }}</span>
        </NuxtLink>
        <GrowthConvertLeadButton
          v-else
          :lead-id="lead.id"
          :lead-name="lead.name"
          then="book"
          class="flex h-9 touch:h-11 items-center rounded-ctl border border-line-control bg-surface px-3.5 text-[12.5px] font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-60 max-sm:w-11 max-sm:shrink-0 max-sm:justify-center max-sm:px-0"
          data-test="lead-book"
          @converted="(id: string) => emit('converted', id)"
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" class="sm:hidden" aria-hidden="true"><path d="M6 5h12a2.5 2.5 0 0 1 2.5 2.5v10.5a2.5 2.5 0 0 1-2.5 2.5H6a2.5 2.5 0 0 1-2.5-2.5V7.5A2.5 2.5 0 0 1 6 5zM3.5 10h17M8 3v4M16 3v4M12 13v5M9.5 15.5h5" /></svg>
          <span class="max-sm:sr-only">{{ t('Book appointment', 'Reservar cita') }}</span>
        </GrowthConvertLeadButton>

        <!-- The terminal action, and the only one styled as primary: this is
        the bridge out of Growth and into the practice itself. -->
        <div class="ml-auto flex flex-col items-end gap-1 max-sm:ml-0 max-sm:min-w-0 max-sm:flex-1 max-sm:items-stretch">
          <GrowthConvertLeadButton
            v-if="!lead.patientId"
            v-slot="{ converting }"
            :lead-id="lead.id"
            :lead-name="lead.name"
            class="flex h-9 touch:h-11 items-center gap-1.5 rounded-ctl bg-brand px-4 text-[12.5px] font-normal text-brand-on hover:bg-brand-hover disabled:opacity-60 max-sm:justify-center max-sm:px-3 max-sm:text-[13.5px]"
            data-test="convert-lead"
            @converted="(id: string) => emit('converted', id)"
          >
            {{ converting ? t('Converting…', 'Convirtiendo…') : t('Convert to patient', 'Convertir en paciente') }}
            <span v-if="!converting" aria-hidden="true">→</span>
          </GrowthConvertLeadButton>
          <NuxtLink
            v-else
            :to="`/patients/${lead.patientId}`"
            class="flex h-9 touch:h-11 items-center gap-1.5 rounded-ctl border border-success-border bg-success-bg px-4 text-[12.5px] font-normal text-success-text max-sm:justify-center max-sm:px-3"
            data-test="open-patient"
          >{{ t('Open patient record', 'Abrir ficha del paciente') }} →</NuxtLink>
          <!-- Says what it actually does. It used to promise it kept the
          appointment too, which leads have no link to yet -- a sentence that
          would have been false the first time anyone relied on it. -->
          <span class="text-[11px] text-ink-faint max-sm:hidden">
            {{ lead.patientId
              ? t('Already a patient', 'Ya es paciente')
              : t('Creates the patient record and keeps the attribution', 'Crea la ficha del paciente y conserva la atribución') }}
          </span>
        </div>
      </footer>
    </aside>
  </div>
</template>

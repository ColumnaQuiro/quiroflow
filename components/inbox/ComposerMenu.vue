<script setup lang="ts">
import { formatMoney } from '../../utils/money'

// The message box's +: files, where the clinic is, the saved replies, the
// booking and payment links, and asking the receptionist for a draft. Nothing
// here sends: a file is seen first (InboxFileStage) and everything else is put
// in the box.
const props = defineProps<{
  disabled?: boolean
  accountId: string
  patientId: string | null
  /** Files go out on WhatsApp and in the app; the other channels take text alone. */
  media: boolean
  canPay: boolean
  canDraft: boolean
  drafting: boolean
}>()
const emit = defineEmits<{ pick: [accept: string]; insert: [text: string]; saved: []; draft: [] }>()
const t = useT()
const root = ref<HTMLElement | null>(null)
const open = ref(false)
useDismissOnOutside(root, open)
const view = ref<'main' | 'pay' | 'places'>('main')
const problem = ref('')
const { slug, bookingText, loadSlug, invoices, loadInvoices, paying, payText, error } = useInboxLinks({
  accountId: () => props.accountId,
  patientId: () => props.patientId,
  baseUrl: () => window.location.origin,
  payLink: (id) => useStaffFetch<{ url: string; remainingCents: number }>(`/api/invoices/${id}/pay-link`, { method: 'POST' }),
})
const { places, loadPlaces, placeText } = useInboxPlaces(() => props.accountId)
watch(open, (now) => {
  view.value = 'main'
  problem.value = ''
  error.value = ''
  if (now) void loadSlug()
})
function done(run: () => void) {
  open.value = false
  run()
}
const insert = (text: string | null) => text && done(() => emit('insert', text))
async function location() {
  problem.value = (await loadPlaces()) ?? ''
  if (places.value.length === 1) insert(placeText(places.value[0]!))
  else if (places.value.length) view.value = 'places'
}
function pay() {
  view.value = 'pay'
  void loadInvoices()
}

interface Item { key: string; cy: string; label: string; icon: string; hint?: string; disabled?: boolean; run: () => void }
const items = computed<Item[]>(() => [
  ...(props.media
    ? [
        { key: 'media', cy: 'composer-menu-media', label: t('Photos and videos', 'Fotos y vídeos'), icon: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM21 16l-5-5-9 9M8.5 9.5h.01', run: () => done(() => emit('pick', 'image/*,video/*')) },
        { key: 'file', cy: 'composer-menu-file', label: t('Document or audio', 'Documento o audio'), icon: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5', run: () => done(() => emit('pick', 'audio/*,.pdf,.doc,.docx')) },
      ]
    : []),
  { key: 'location', cy: 'composer-menu-location', label: t('Where the clinic is', 'Ubicación de la clínica'), icon: 'M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21zM14.5 9.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z', run: location },
  { key: 'saved', cy: 'composer-menu-saved', label: t('Saved replies', 'Respuestas guardadas'), icon: 'M17.6 3.3c1.1.1 1.9 1.1 1.9 2.2V21L12 17.3 4.5 21V5.5c0-1.1.8-2.1 1.9-2.2a48.5 48.5 0 0 1 11.2 0z', hint: '/', run: () => done(() => emit('saved')) },
  { key: 'booking', cy: 'thread-action-booking-link', label: t('Booking link', 'Enlace de reserva'), icon: 'M4 6h16v14H4zM4 10h16M8 3.5V7M16 3.5V7M9 15l2 2 4-4', disabled: !slug.value, run: () => insert(bookingText()) },
  ...(props.patientId && props.canPay ? [{ key: 'pay', cy: 'thread-action-pay-link', label: t('Payment link', 'Enlace de pago'), icon: 'M3 6h18v12H3zM3 10h18M7 14.5h4', run: pay }] : []),
  ...(props.canDraft ? [{ key: 'draft', cy: 'composer-menu-draft', label: props.drafting ? t('Drafting…', 'Redactando…') : t('Draft with the AI', 'Redactar con la IA'), icon: 'M12 3l2 6.5L20.5 12 14 14l-2 7-2-7-6.5-2L10 9.5z', disabled: props.drafting, run: () => done(() => emit('draft')) }] : []),
])
const row = 'flex h-10 w-full items-center gap-3 rounded-lg px-2.5 text-left text-[13.5px] text-ink-900 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle disabled:opacity-50 touch:h-11'
</script>

<template>
  <div ref="root" class="relative shrink-0">
    <button
      type="button"
      class="flex h-[38px] w-[38px] items-center justify-center rounded-full text-ink-600 outline-none hover:bg-surface-subtle focus-visible:shadow-focus disabled:opacity-50 touch:h-11 touch:w-11"
      :class="open && 'bg-chip-bg'"
      :disabled="disabled"
      :aria-label="t('Add to the message', 'Añadir al mensaje')"
      :title="t('Add to the message', 'Añadir al mensaje')"
      aria-haspopup="menu"
      :aria-expanded="open"
      data-cy="composer-attach"
      @click="open = !open"
    >
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" class="transition-transform duration-150 motion-reduce:transition-none" :class="open && 'rotate-45'" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
    </button>
    <div v-if="open" role="menu" :aria-label="t('Add to the message', 'Añadir al mensaje')" class="absolute bottom-[calc(100%+10px)] left-0 z-30 max-h-[min(70dvh,460px)] w-[268px] overflow-y-auto rounded-[12px] border border-line bg-surface p-1.5 shadow-popover" data-cy="composer-menu">
      <template v-if="view === 'main'">
        <button v-for="i in items" :key="i.key" type="button" role="menuitem" :class="row" :disabled="i.disabled" :title="i.key === 'booking' && slug === '' ? t('Online booking has no address yet (Settings).', 'La reserva online aún no tiene dirección (Ajustes).') : undefined" :data-cy="i.cy" @click="i.run()">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-600" aria-hidden="true"><path :d="i.icon" /></svg>
          <span class="flex-1">{{ i.label }}</span>
          <span v-if="i.hint" class="text-[12.5px] text-ink-muted touch:hidden">{{ i.hint }}</span>
        </button>
        <p v-if="problem" class="px-2.5 py-1.5 text-[12.5px] text-ink-500" role="status">{{ problem }}</p>
      </template>
      <template v-else>
        <UiBtn variant="ghost" size="sm" class="mb-1" @click="view = 'main'">‹ {{ view === 'pay' ? t('Which invoice?', '¿Qué factura?') : t('Which location?', '¿Qué clínica?') }}</UiBtn>
        <template v-if="view === 'places'">
          <button v-for="p in places" :key="p.id" type="button" role="menuitem" :class="[row, '!h-auto py-2']" @click="insert(placeText(p))">
            <span class="min-w-0"><span class="block">{{ p.name }}</span><span class="block truncate text-[12.5px] text-ink-muted">{{ p.address }}</span></span>
          </button>
        </template>
        <template v-else>
          <p v-if="invoices === null" class="px-2.5 py-2 text-[13px] text-ink-muted">{{ t('Loading…', 'Cargando…') }}</p>
          <p v-else-if="invoices.length === 0" class="px-2.5 py-2 text-[13px] text-ink-muted" data-cy="thread-action-no-invoices">{{ t('Nothing unpaid.', 'No tiene nada pendiente.') }}</p>
          <button v-for="inv in invoices ?? []" :key="inv.id" type="button" role="menuitem" :class="row" :disabled="!!paying" data-cy="thread-action-invoice" @click="payText(inv).then(insert)">
            <span class="flex-1">{{ inv.invoice_number }}</span>
            <span class="tabular-nums text-ink-muted">{{ paying === inv.id ? '…' : formatMoney(inv.total_cents) }}</span>
          </button>
          <p v-if="error" class="px-2.5 py-1.5 text-[12.5px] text-danger-text" data-cy="thread-action-error">{{ error }}</p>
        </template>
      </template>
    </div>
  </div>
</template>

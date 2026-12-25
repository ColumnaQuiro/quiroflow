<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { directionsUrl } from '../../utils/clinicLinks'

// What the message box's + holds, in the keyboard's place and exactly as tall
// (useComposerDock), as in WhatsApp: photos, camera, a document, where the
// clinic is, the saved replies and the two links. Nothing here sends: a file
// goes to its preview, and everything else is put in the message box.
const props = defineProps<{
  accountId: string
  patientId: string | null
  baseUrl: string
  /** Files go out on WhatsApp alone; the other channels take text. */
  media: boolean
  canPay: boolean
  /** The receptionist can be asked for a reply here. */
  canDraft: boolean
  drafting: boolean
  payLink: (invoiceId: string) => Promise<{ url: string; remainingCents: number }>
}>()
const emit = defineEmits<{ pick: [accept: string]; camera: []; insert: [text: string]; draft: [] }>()
const t = useT()
const supabase = useSupabaseClient()
const view = ref<'grid' | 'saved' | 'pay' | 'places'>('grid')
const { slug, bookingText, loadSlug, invoices, loadInvoices, paying, payText, error } = useInboxLinks({
  accountId: () => props.accountId,
  patientId: () => props.patientId,
  baseUrl: () => props.baseUrl,
  payLink: (id) => props.payLink(id),
})
const problem = ref('')
onMounted(loadSlug)

// Where the clinic is: its name, its address and the map, as text. With more
// than one location the person says which.
interface Place { id: string; name: string; address: string | null }
const places = ref<Place[]>([])
async function location() {
  problem.value = ''
  const { data } = await supabase.from('clinics').select('id, name, address').eq('account_id', props.accountId).is('archived_at', null).order('name')
  places.value = ((data ?? []) as Place[]).filter((p) => p.address?.trim())
  if (places.value.length === 0) problem.value = data ? t('The clinic has no address yet (Settings on the web).', 'La clínica aún no tiene dirección (Ajustes, en la web).') : t('Could not read the address. Try again.', 'No se ha podido leer la dirección. Inténtalo de nuevo.')
  else if (places.value.length === 1) insertPlace(places.value[0]!)
  else view.value = 'places'
}
function insertPlace(p: Place) {
  // Google's link opens on any phone; Apple's only on an iPhone, and there is
  // no telling which one they have.
  emit('insert', `${p.name}\n${p.address!.trim()}\n${directionsUrl({ name: p.name, address: p.address, phone: null }, 'android')}`)
}
async function booking() {
  problem.value = ''
  await loadSlug()
  const text = bookingText()
  if (text) emit('insert', text)
  else problem.value = t('Online booking has no address yet (Settings).', 'La reserva online aún no tiene dirección (Ajustes).')
}
function pay() {
  view.value = 'pay'
  void loadInvoices()
}
async function payFor(inv: { id: string; invoice_number: string; total_cents: number }) {
  const text = await payText(inv)
  if (text) emit('insert', text)
}

const tiles = computed(() => [
  ...(props.media
    ? [
        { key: 'media', label: t('Photos', 'Fotos'), icon: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM21 16l-5-5-9 9M8.5 9.5h.01', run: () => emit('pick', 'image/*,video/*') },
        { key: 'camera', label: t('Camera', 'Cámara'), icon: 'M3 8.5A2 2 0 0 1 5 6.5h1.8l1.2-2h8l1.2 2H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM15.6 13a3.6 3.6 0 1 1-7.2 0 3.6 3.6 0 0 1 7.2 0z', run: () => emit('camera') },
        { key: 'file', label: t('Document', 'Documento'), icon: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5', run: () => emit('pick', 'audio/*,.pdf,.doc,.docx') },
      ]
    : []),
  { key: 'location', label: t('Location', 'Ubicación'), icon: 'M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21zM14.5 9.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z', run: location },
  { key: 'saved', label: t('Saved replies', 'Respuestas guardadas'), icon: 'M17.6 3.3c1.1.1 1.9 1.1 1.9 2.2V21L12 17.3 4.5 21V5.5c0-1.1.8-2.1 1.9-2.2a48.5 48.5 0 0 1 11.2 0z', run: () => (view.value = 'saved') },
  { key: 'booking', label: t('Booking link', 'Enlace de reserva'), icon: 'M4 6h16v14H4zM4 10h16M8 3.5V7M16 3.5V7M9 15l2 2 4-4', run: booking },
  ...(props.patientId && props.canPay ? [{ key: 'pay', label: t('Payment link', 'Enlace de pago'), icon: 'M3 6h18v12H3zM3 10h18M7 14.5h4', run: pay }] : []),
  ...(props.canDraft ? [{ key: 'draft', label: props.drafting ? t('Drafting…', 'Redactando…') : t('Ask for a draft', 'Pedir borrador'), icon: 'M12 3l2 6.5L20.5 12 14 14l-2 7-2-7-6.5-2L10 9.5z', run: () => emit('draft') }] : []),
])
const title = computed(() => (view.value === 'saved' ? t('Saved replies', 'Respuestas guardadas') : view.value === 'pay' ? t('Which invoice?', '¿Qué factura?') : t('Which location?', '¿Qué clínica?')))
const row = 'flex min-h-[52px] w-full items-center gap-3 border-t border-line-row px-4 py-2 text-left text-[14.5px] text-ink-900 active:bg-surface-subtle disabled:opacity-50'
</script>

<template>
  <div class="h-full overflow-y-auto border-t border-line-row bg-surface" style="padding-bottom: env(safe-area-inset-bottom)" data-cy="inbox-attach-panel">
    <template v-if="view === 'grid'">
      <div class="mx-auto grid max-w-[440px] grid-cols-4 gap-x-1 gap-y-[18px] px-3 pt-[22px]">
        <button
          v-for="x in tiles"
          :key="x.key"
          type="button"
          class="group flex flex-col items-center gap-[7px] text-center text-[12.5px] leading-4 text-ink-700 disabled:opacity-50"
          :disabled="(x.key === 'draft' && drafting) || (x.key === 'booking' && slug === '')"
          :data-cy="`inbox-attach-${x.key}`"
          @click="x.run()"
        >
          <span class="flex h-[58px] w-[58px] items-center justify-center rounded-[18px] border border-line group-active:bg-surface-subtle">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="x.icon" /></svg>
          </span>
          {{ x.label }}
        </button>
      </div>
      <p v-if="problem" class="px-4 pb-3 pt-4 text-center text-[13px] text-ink-500" role="status">{{ problem }}</p>
    </template>
    <template v-else>
      <button type="button" class="flex h-[46px] items-center gap-2 px-3.5 text-[14px] font-medium text-ink-700" data-cy="inbox-attach-back" @click="view = 'grid'">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
        {{ title }}
      </button>
      <InboxSavedRepliesList v-if="view === 'saved'" size="lg" @pick="(body: string) => emit('insert', body)" />
      <template v-else-if="view === 'places'">
        <button v-for="p in places" :key="p.id" type="button" :class="row" @click="insertPlace(p)">
          <span class="min-w-0"><span class="block">{{ p.name }}</span><span class="block truncate text-[13px] text-ink-500">{{ p.address }}</span></span>
        </button>
      </template>
      <template v-else>
        <p v-if="invoices === null" class="px-4 py-2 text-[13px] text-ink-500">{{ t('Loading…', 'Cargando…') }}</p>
        <p v-else-if="invoices.length === 0" class="px-4 py-2 text-[13px] text-ink-500">{{ t('Nothing unpaid.', 'No tiene nada pendiente.') }}</p>
        <button v-for="inv in invoices ?? []" :key="inv.id" type="button" :class="row" :disabled="!!paying" @click="payFor(inv)">
          <span class="flex-1">{{ inv.invoice_number }}</span>
          <span class="tabular-nums text-ink-500">{{ paying === inv.id ? '…' : formatMoney(inv.total_cents) }}</span>
        </button>
        <p v-if="error" class="px-4 py-2 text-[13px] text-danger-text">{{ error }}</p>
      </template>
    </template>
  </div>
</template>

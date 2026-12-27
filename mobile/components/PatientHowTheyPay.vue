<script setup lang="ts">
import { Share } from '@capacitor/share'
import type { PatientBilling } from '../../types/patientBilling'

// How the patient pays, in Pagos: the saved card, the direct debit and the
// payment reminders, as the web's Billing tab has them.
//
// The web can also type a card at the desk, in Stripe's own fields. The app
// never does: the card is always typed on Stripe's page
// (/api/stripe/create-card-link, a hosted Checkout), opened in the system
// browser on this phone or sent to the patient.
const props = defineProps<{ billing: PatientBilling; patientId: string; contactBlocked?: boolean }>()
const emit = defineEmits<{ directDebitChanged: [] }>()

const t = useT()
const { showToast } = useToast()
const {
  can,
  loadAll,
  hasCard,
  cardLabel,
  cardExpiry,
  removeCard,
  removingCard,
  createCardLink,
  mandates,
  usableMandate,
  mandateLabel,
  canSendDirectDebitLink,
  pendingDdLink,
} = props.billing

// Every Stripe route asks for billing_config (server/api/stripe/*).
const canManageCard = computed(() => can('billing_config'))
const cardMenu = computed(() => [
  { label: t('Replace card', 'Sustituir tarjeta'), action: openCardSheet, cy: 'card-replace' },
  { label: t('Remove card', 'Eliminar tarjeta'), action: removeCard, danger: true, disabled: removingCard.value, cy: 'card-remove' },
])

// The link first, then what to do with it: copying or sharing only works
// while the tap that asked for it is being handled, not after a request.
const cardSheet = ref(false)
const cardLink = ref('')
const cardError = ref('')
async function openCardSheet() {
  cardSheet.value = true
  cardLink.value = ''
  cardError.value = ''
  try {
    cardLink.value = await createCardLink()
  } catch (err: any) {
    cardError.value = err?.data?.statusMessage ?? t('The card link could not be created. Try again.', 'No se pudo crear el enlace de tarjeta. Inténtalo de nuevo.')
  }
}
function closeCardSheet() {
  cardSheet.value = false
  loadAll()
}
const openHere = () => openWhenReady(async () => cardLink.value)
async function copyLink() {
  if (await copyText(cardLink.value)) showToast(t('Card link copied. Send it to the patient.', 'Enlace de tarjeta copiado. Envíaselo al paciente.'))
  else showToast(t('Could not copy the link.', 'No se ha podido copiar el enlace.'), 'error')
}
async function shareLink() {
  try {
    await Share.share({ title: t('Add your card', 'Añade tu tarjeta'), url: cardLink.value })
  } catch {
    // Closed without choosing, or a browser with nothing to share with: the
    // other two ways are on the same sheet.
  }
}
// Back from the browser with the card just typed: show it.
function onVisible() {
  if (document.visibilityState === 'visible' && cardSheet.value && cardLink.value) loadAll()
}
onMounted(() => document.addEventListener('visibilitychange', onVisible))
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisible))
</script>

<template>
  <section class="rounded-card border border-line bg-surface px-3.5 py-3" data-cy="patient-how-they-pay">
    <header class="flex items-start gap-2">
      <div class="min-w-0 flex-1">
        <h2 class="pb-1.5 text-[13px] font-normal text-ink-muted">{{ t('How they pay', 'Cómo paga') }}</h2>
        <p class="text-[14px] leading-normal tabular-nums text-ink-900" data-cy="patient-card">{{ cardLabel ?? (hasCard ? t('Card on file', 'Tarjeta registrada') : t('No card on file', 'Sin tarjeta')) }}</p>
        <p v-if="cardExpiry" class="text-[12.5px] leading-normal tabular-nums text-ink-muted">{{ t('Expires', 'Caduca') }} {{ cardExpiry }}</p>
      </div>
      <UiMenu v-if="hasCard && canManageCard" class="-mr-2" :name="t('Card', 'Tarjeta')" :items="cardMenu" cy="card-menu" />
    </header>
    <AppButton v-if="!hasCard && canManageCard" class="mt-2 w-full" data-cy="card-add" @click="openCardSheet">{{ t('Add card', 'Añadir tarjeta') }}</AppButton>

    <div v-if="mandates.length" class="mt-3 border-t border-line-divider pt-3" data-cy="patient-direct-debit">
      <p class="text-[14px] leading-normal text-ink-900">{{ t('Direct debit', 'Domiciliación') }}: <span class="tabular-nums">{{ mandateLabel }}</span></p>
      <p v-if="(usableMandate ?? mandates[0])?.reference" class="text-[12.5px] leading-normal text-ink-muted">{{ t('Mandate reference', 'Referencia de la orden') }}: <span class="tabular-nums">{{ (usableMandate ?? mandates[0])!.reference }}</span></p>
      <p v-if="!usableMandate" class="text-[12.5px] leading-normal text-ink-muted">{{ t('No longer active: the patient would have to sign a new one.', 'Ya no está activa: el paciente tendría que firmar una nueva.') }}</p>
    </div>
    <PatientsDirectDebitLink v-if="canSendDirectDebitLink" :patient-id="patientId" :has-mandates="mandates.length > 0" :pending-since="pendingDdLink?.created_at ?? null" :contact-blocked="contactBlocked" @created="emit('directDebitChanged')" />
    <PatientsInvoiceReminders :patient-id="patientId" :can-edit="can('patients_edit')" />

    <Teleport to="body">
      <AppSheet v-if="cardSheet" :label="t('Add card', 'Añadir tarjeta')" cy="card-link-sheet" @close="closeCardSheet">
        <p class="text-[17px] font-semibold text-ink-900">{{ hasCard ? t('Replace card', 'Sustituir tarjeta') : t('Add card', 'Añadir tarjeta') }}</p>
        <p class="-mt-2 text-[13.5px] leading-snug text-ink-muted">{{ t("The card is typed on Stripe's secure page, never in this app. Open it here, or send the patient the link.", 'La tarjeta se escribe en la página segura de Stripe, nunca en esta app. Ábrela aquí o envía el enlace al paciente.') }}</p>
        <UiSkeleton v-if="!cardLink && !cardError" class="h-11 rounded-ctl" />
        <template v-else-if="cardError">
          <p role="alert" class="text-[13.5px] text-danger-text">{{ cardError }}</p>
          <AppButton @click="openCardSheet">{{ t('Try again', 'Reintentar') }}</AppButton>
        </template>
        <template v-else>
          <AppButton variant="primary" data-cy="card-link-open" @click="openHere">{{ t('Open in the browser', 'Abrir en el navegador') }}</AppButton>
          <AppButton data-cy="card-link-share" @click="shareLink">{{ t('Share the link', 'Compartir el enlace') }}</AppButton>
          <AppButton data-cy="card-link-copy" @click="copyLink">{{ t('Copy the link', 'Copiar el enlace') }}</AppButton>
        </template>
        <AppButton variant="quiet" @click="closeCardSheet">{{ t('Close', 'Cerrar') }}</AppButton>
      </AppSheet>
    </Teleport>
  </section>
</template>

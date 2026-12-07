<script setup lang="ts">
// "Sin procesar", processed from the list (design E2): the button on a row --
// "Con bono", "Cobrar 45 €" -- charges the visit the way its checkout would
// with nothing changed, which also marks that the patient came. Mounted only
// once the button is pressed, so the list costs no reads of its own.
//
// It is the checkout sheet's own charging (useVisitCheckout), with the choice
// it opens on: the one bono they hold, else the visit's price by the clinic's
// default method. Where that is not one obvious answer -- two bonos to choose
// between, nothing to charge, a role that cannot take money -- it charges
// nothing and asks for the sheet instead. Credit on account is one of those:
// the sheet spends it first and charges only the rest, and the row's button
// says the whole price, so the desk sees the split before anything is taken.
import type { CheckoutVisit } from '../composables/useVisitCheckout'

const props = defineProps<{ appointmentId: string; appointment: CheckoutVisit }>()
const emit = defineEmits<{
  /** Charged; or `error` says why not. */
  done: [result: { ok: boolean; error: string | null }]
  /** No one obvious way to charge it: open the checkout sheet. */
  needsSheet: []
}>()

const co = useVisitCheckout({ appointmentId: props.appointmentId, appointment: () => props.appointment })
onMounted(async () => {
  await co.openBilling()
  const spendsCredit = co.checkoutChoice.value === 'money' && co.creditCents.value > 0
  if (!co.checkoutOffered.value || !co.canProcess.value || co.checkoutChoice.value === 'sell' || spendsCredit) {
    emit('needsSheet')
    return
  }
  const ok = await co.processCheckout()
  emit('done', { ok, error: ok ? null : co.error.value || null })
})
</script>

<template>
  <span class="sr-only" role="status">…</span>
</template>

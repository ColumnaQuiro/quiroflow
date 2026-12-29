<script setup lang="ts">
// "Send payment link" beside Take payment, and its dialog. Only with
// something owed that Stripe can take (its minimum is 50 cents), in a clinic
// that takes cards.
import type { OwedReceiptLine } from '~/utils/owing'

const props = defineProps<{ receipts: OwedReceiptLine[]; formatDate: (at: string) => string }>()
/** What was done, in words, for the caller's toast. */
const emit = defineEmits<{ done: [message: string] }>()
const t = useT()
const store = useAccountStore()
const supabase = useSupabaseClient()

const open = ref(false)
const takesCards = ref(false)
const payable = computed(() => props.receipts.filter((r) => r.leftCents >= 50))
onMounted(async () => {
  const { data } = await supabase.from('accounts').select('stripe_publishable_key').eq('id', store.accountId!).maybeSingle()
  takesCards.value = !!data?.stripe_publishable_key
})
function done(message: string) {
  open.value = false
  emit('done', message)
}
</script>

<template>
  <UiBtn v-if="takesCards && payable.length" variant="secondary" size="sm" data-cy="payment-link-open" @click="open = true">
    {{ t('Send payment link', 'Enviar enlace de pago') }}
  </UiBtn>
  <PatientsPaymentLinkDialog
    v-if="open"
    :receipts="payable"
    :format-date="props.formatDate"
    @close="open = false"
    @sent="done(t('Payment link sent by WhatsApp', 'Enlace de pago enviado por WhatsApp'))"
    @copied="done(t('Payment link copied', 'Enlace de pago copiado'))"
  />
</template>

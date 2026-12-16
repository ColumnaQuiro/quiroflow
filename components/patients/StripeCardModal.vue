<script setup lang="ts">
import { loadStripe, type Stripe, type StripeElements, type StripePaymentElement } from '@stripe/stripe-js'

const props = defineProps<{ patientId: string }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const t = useT()


const loading = ref(true)
const submitting = ref(false)
const error = ref('')
const mountEl = ref<HTMLElement | null>(null)

let stripe: Stripe | null = null
let elements: StripeElements | null = null
let paymentElement: StripePaymentElement | null = null

onMounted(async () => {
  try {
    const { clientSecret, publishableKey, connectAccountId } = await $fetch<{
      clientSecret: string
      publishableKey: string
      connectAccountId: string | null
    }>('/api/stripe/setup-intent', { method: 'POST', body: { patientId: props.patientId } })
    stripe = await loadStripe(publishableKey, connectAccountId ? { stripeAccount: connectAccountId } : undefined)
    if (!stripe || !mountEl.value) throw new Error('Stripe failed to load')
    elements = stripe.elements({ clientSecret })
    paymentElement = elements.create('payment')
    paymentElement.mount(mountEl.value)
  } catch (err: any) {
    error.value = err?.data?.statusMessage ?? err?.message ?? t('Could not start card setup', 'No se pudo iniciar la configuración de la tarjeta')
  } finally {
    loading.value = false
  }
})

async function submit() {
  if (!stripe || !elements) return
  error.value = ''
  submitting.value = true
  const { error: confirmError, setupIntent } = await stripe.confirmSetup({ elements, redirect: 'if_required' })
  if (confirmError) {
    error.value = confirmError.message ?? t('Card could not be saved', 'No se pudo guardar la tarjeta')
    submitting.value = false
    return
  }
  const paymentMethodId = typeof setupIntent?.payment_method === 'string' ? setupIntent.payment_method : setupIntent?.payment_method?.id
  if (!paymentMethodId) {
    error.value = t('Card could not be saved', 'No se pudo guardar la tarjeta')
    submitting.value = false
    return
  }
  await useStaffFetch('/api/stripe/save-payment-method', { method: 'POST', body: { patientId: props.patientId, paymentMethodId } })
  submitting.value = false
  emit('saved')
}
</script>

<template>
  <UiModal :title="t('Add card', 'Añadir tarjeta')" size="sm" :busy="submitting" @close="emit('close')">
    <UiSkeleton v-if="loading" class="mt-2 h-9 w-full rounded-ctl" />
    <form v-show="!loading" @submit.prevent="submit">
      <div ref="mountEl"></div>
      <p v-if="error" class="mt-3 text-[13px] text-danger-text">{{ error }}</p>
      <div class="mt-5 flex justify-end gap-2">
        <UiBtn :disabled="submitting" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <UiBtn type="submit" variant="primary" :disabled="submitting">
          {{ submitting ? t('Saving…', 'Guardando…') : t('Save card', 'Guardar tarjeta') }}
        </UiBtn>
      </div>
    </form>
  </UiModal>
</template>

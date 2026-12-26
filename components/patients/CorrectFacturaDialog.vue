<script setup lang="ts">
import { correctionErrorText } from '../../utils/corrections'

// «Corregir factura» (canvas «Corregir cobros y facturas», row 3): the name,
// NIF, address or concept went out wrong. An issued factura is not edited, so
// correct_factura_data() issues a rectificativa with these details that
// replaces it (por sustitución). The amount and the payment do not change.
const props = defineProps<{
  factura: { id: string; number: string }
  /** What the document says now. */
  initial: { name: string; nif: string; address: string; concept: string }
}>()
const emit = defineEmits<{ done: [number: string]; close: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const name = ref(props.initial.name)
const nif = ref(props.initial.nif)
const address = ref(props.initial.address)
const concept = ref(props.initial.concept)
const busy = ref(false)
const error = ref('')

const changed = computed(() => name.value.trim() !== props.initial.name || nif.value.trim() !== props.initial.nif || address.value.trim() !== props.initial.address || concept.value.trim() !== props.initial.concept)
const valid = computed(() => changed.value && !!name.value.trim() && !!concept.value.trim())

async function save() {
  if (!valid.value || busy.value) return
  busy.value = true
  error.value = ''
  const { data, error: e } = await supabase.rpc('correct_factura_data', {
    p_factura_id: props.factura.id,
    p_name: name.value,
    p_nif: nif.value,
    p_address: address.value,
    p_concept: concept.value,
  })
  busy.value = false
  if (e) {
    error.value = correctionErrorText(e, t)
    return
  }
  emit('done', data ?? '')
}
</script>

<template>
  <UiModal :title="t(`Correct ${factura.number}`, `Corregir ${factura.number}`)" size="sm" cy="correct-factura-dialog" :busy="busy" keep-on-backdrop @close="emit('close')">
    <div class="flex flex-col gap-3">
      <UiField :label="t('Name or company name', 'Nombre o razón social')"><UiInput v-model="name" type="text" data-cy="correct-factura-name" data-autofocus autocomplete="off" /></UiField>
      <UiField :label="t('NIF', 'NIF')"><UiInput v-model="nif" type="text" data-cy="correct-factura-nif" autocomplete="off" /></UiField>
      <UiField :label="t('Address', 'Dirección')"><UiInput v-model="address" type="text" data-cy="correct-factura-address" autocomplete="off" /></UiField>
      <UiField :label="t('Concept', 'Concepto')"><UiInput v-model="concept" type="text" data-cy="correct-factura-concept" autocomplete="off" /></UiField>
      <p class="border-t border-line-divider pt-3 text-[12.5px] leading-normal text-ink-muted">
        {{ t(`A rectifying factura goes out with these details and replaces ${factura.number}. The amount and the payment do not change.`, `Sale una rectificativa con estos datos, que sustituye a la ${factura.number}. El importe y el pago no cambian.`) }}
      </p>
      <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
    </div>
    <template #footer>
      <UiBtn :disabled="busy" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" data-cy="correct-factura-confirm" :loading="busy" :disabled="!valid" @click="save">{{ t('Issue rectifying factura', 'Emitir rectificativa') }}</UiBtn>
    </template>
  </UiModal>
</template>

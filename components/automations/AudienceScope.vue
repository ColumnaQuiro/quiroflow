<script setup lang="ts">
import { HINT } from '~/utils/automationUi'
import type { SegmentPreview } from '~/composables/useSegmentPreview'

// "Everyone" or "Only some", above how a group send narrows who it reaches.
// The number beside "Everyone" is who the message gets to, on the channels
// this automation sends by; without a message step yet, who enters.

const props = defineProps<{
  everyone: boolean
  isMarketing: boolean
  steps: readonly { action_type: string }[]
  preview: SegmentPreview | null
}>()
const emit = defineEmits<{ 'update:everyone': [value: boolean] }>()
const t = useT()

const byEmail = computed(() => props.steps.some((s) => s.action_type === 'email'))
const byWhatsApp = computed(() => props.steps.some((s) => s.action_type === 'whatsapp_template'))
const reached = computed(() => {
  const p = props.preview
  if (!p) return null
  if (byEmail.value && byWhatsApp.value) return p.reach.any
  return byEmail.value ? p.reach.email : byWhatsApp.value ? p.reach.whatsapp : p.count
})
const countText = computed(() => {
  const p = props.preview
  if (!props.everyone || !p || reached.value === null) return ''
  if (byEmail.value && byWhatsApp.value) return t(`${p.reach.email} by email · ${p.reach.whatsapp} by WhatsApp`, `${p.reach.email} por email · ${p.reach.whatsapp} por WhatsApp`)
  return reached.value === 1 ? t('1 patient', '1 paciente') : t(`${reached.value} patients`, `${reached.value} pacientes`)
})
const notReached = computed(() => (props.everyone && props.preview && reached.value !== null ? props.preview.count - reached.value : 0))
</script>

<template>
  <div class="flex flex-col gap-1.5" role="radiogroup" :aria-label="t('Who', 'Quiénes')">
    <div class="flex items-center gap-1 rounded-ctl border pr-3 text-[13px] text-ink-700" :class="everyone ? 'border-brand-tintBorder bg-brand-tint' : 'border-line bg-surface'">
      <label class="flex cursor-pointer items-center gap-2.5 py-2 pl-3 touch:min-h-11">
        <input type="radio" name="segment-scope" class="h-4 w-4 accent-brand" :checked="everyone" data-test="segment-everyone" @change="emit('update:everyone', true)" />
        {{ t('Everyone', 'Todos') }}
      </label>
      <UiHelpIcon
        data-test="segment-everyone-help"
        :text="isMarketing
          ? t('Every active patient who accepts marketing by the channel you use (email or WhatsApp). The rest cannot be sent it.', 'Todos los pacientes activos que aceptan publicidad por el canal que uses (email o WhatsApp). A los demás no se les puede enviar.')
          : t('Every active patient, whether or not they accept marketing. Only for service notices.', 'Todos los pacientes activos, acepten publicidad o no. Solo para avisos de servicio.')"
      />
      <span v-if="countText" class="ml-auto tabular-nums text-[12.5px] text-ink-muted" data-test="segment-everyone-count">{{ countText }}</span>
    </div>
    <p v-if="notReached > 0" :class="HINT" data-test="segment-not-reached">
      {{ t(`${notReached} of them will not get the message: no contact details for it, or they did not accept marketing that way.`, `A ${notReached} no les llegará el mensaje: no tienen ese dato de contacto o no aceptan publicidad por ahí.`) }}
    </p>
    <label class="flex cursor-pointer items-center gap-2.5 rounded-ctl border px-3 py-2 text-[13px] text-ink-700 touch:min-h-11" :class="everyone ? 'border-line bg-surface' : 'border-brand-tintBorder bg-brand-tint'">
      <input type="radio" name="segment-scope" class="h-4 w-4 accent-brand" :checked="!everyone" data-test="segment-some" @change="emit('update:everyone', false)" />
      {{ t('Only some', 'Solo algunos') }}
    </label>
  </div>
</template>

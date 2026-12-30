<script setup lang="ts">
// What each {{n}} of an appointment template carries, chosen beside the
// template in Settings > WhatsApp, with the message as a patient would read
// it underneath. That preview is the point: a clinic whose template says
// "your appointment with {{2}}" sees "with 10 March 2026" here, before a
// patient does (utils/whatsappTemplateBody.ts).
import { APPOINTMENT_BODY_FIELDS, appointmentBodyField, appointmentBodyVariables, bodySlotCount, fillBody, type AppointmentBodyField } from '~/utils/whatsappTemplateBody'
import { templateDateParts } from '~/utils/templateDate'
import { slotOrder } from '~/utils/whatsappTemplateSlots'

const props = defineProps<{
  name: string
  language: string
  bodyText: string
  /** What the clinic chose per blank, indexed n-1 by the original numbers; a gap is the old order. */
  modelValue: (string | null)[]
  /** Which original blank each {{n}} is, when some were taken out. */
  slots?: number[]
}>()
const emit = defineEmits<{ 'update:modelValue': [value: (string | null)[]] }>()
const t = useT()

const order = computed(() => slotOrder(bodySlotCount(props.bodyText), props.slots))
// Built here: written literally in the template, Vue reads its braces as its own.
const slotLabel = (i: number) => `{{${i}}}`

// Once one blank is chosen, every blank is kept as it shows on screen, so
// what is stored is exactly what the clinic saw -- not a gap that means
// "the old order" and would follow that order if it ever changed.
function choose(index: number, field: string) {
  const next: (string | null)[] = Array.from({ length: Math.max(...order.value) }, (_, i) => appointmentBodyField(i, props.modelValue))
  next[index] = field
  emit('update:modelValue', next)
}

// Sample values in the template's own language, as the send writes them.
const spanish = computed(() => props.language.toLowerCase().startsWith('es'))
const sample = computed<Record<AppointmentBodyField, string>>(() => {
  const { date, weekdayDate, time } = templateDateParts('2026-03-10T09:30:00Z', props.language, 'Europe/Madrid', screenRegion())
  return {
    first_name: 'Ana',
    last_name: 'López',
    date,
    weekday_date: weekdayDate,
    time,
    appointment_type: spanish.value ? 'Ajuste' : 'Adjustment',
    practitioner: 'Dr. Martín',
    clinic_name: spanish.value ? 'Tu clínica' : 'Your clinic',
    clinic_address: 'Calle Mayor 1',
    clinic_phone: '600 000 000',
    video_link: 'https://app.quiroflow.com/v/ejemplo',
  }
})
const preview = computed(() => fillBody(props.bodyText, appointmentBodyVariables(props.bodyText, sample.value, props.modelValue, props.slots)))

</script>

<template>
  <div v-if="order.length" class="flex flex-col gap-2 rounded-ctl bg-surface-subtle px-3 py-2.5" data-cy="whatsapp-template-fields" :data-template-fields="`${name}.${language}`">
    <span class="text-[12.5px] font-normal text-ink-700">
      {{ t(`What fills each blank · ${name} (${language})`, `Qué va en cada hueco · ${name} (${language})`) }}
    </span>
    <div class="flex flex-wrap gap-x-4 gap-y-2">
      <label v-for="(original, i) in order" :key="i" class="flex items-center gap-1.5 text-[13px] text-ink-700">
        <span class="tabular-nums text-ink-500">{{ slotLabel(i + 1) }}</span>
        <UiSelect
          :model-value="appointmentBodyField(original - 1, modelValue)"
          size="sm" class="min-w-0"
          :data-slot="i + 1"
          data-cy="whatsapp-template-field"
          @update:model-value="choose(original - 1, String($event))"
        >
          <option v-for="f in APPOINTMENT_BODY_FIELDS" :key="f.key" :value="f.key">{{ t(f.label.en, f.label.es) }}</option>
        </UiSelect>
      </label>
    </div>
    <p class="text-[12.5px] leading-snug text-ink-600" data-cy="whatsapp-template-fields-preview">
      <span class="font-normal text-ink-700">{{ t('A patient reads:', 'El paciente lee:') }}</span> “{{ preview }}”
    </p>
  </div>
</template>

<script setup lang="ts">
import { offeredAtClinic, toggledClinics } from '~/utils/typeClinics'

// At which of the account's clinics something applies: one switch each, all
// on to start with. The value is a list of clinic ids, empty for every
// clinic, so one opened later is included unless a clinic was switched off.
// Nothing at all for an account with one clinic.
const props = withDefaults(
  defineProps<{
    modelValue: string[]
    clinics: { id: string; name: string }[]
    title: string
    description?: string
    disabled?: boolean
  }>(),
  { description: '', disabled: false },
)
const emit = defineEmits<{ 'update:modelValue': [string[]] }>()
const t = useT()

const isOn = (id: string) => offeredAtClinic(props.modelValue, id)
// None would be stored as [], which means every clinic: the last one stays on.
const onlyOne = computed(() => props.clinics.filter((c) => isOn(c.id)).length === 1)

function set(id: string, on: boolean) {
  emit('update:modelValue', toggledClinics(props.modelValue, props.clinics.map((c) => c.id), id, on))
}
</script>

<template>
  <div v-if="clinics.length > 1" role="group" :aria-label="title" class="flex flex-col gap-1">
    <span class="text-[14.5px] text-ink-900">{{ title }}</span>
    <span v-if="description" class="text-[13px] leading-snug text-ink-500">{{ description }}</span>
    <label v-for="clinic in clinics" :key="clinic.id" class="flex min-h-[40px] touch:min-h-[44px] items-center justify-between gap-3 text-[14px]" :class="isOn(clinic.id) ? 'text-ink-900' : 'text-ink-500'">
      <span class="truncate">{{ clinic.name }}</span>
      <UiSwitch
        tone="ink"
        data-cy="clinic-switch"
        :data-clinic-id="clinic.id"
        :aria-label="clinic.name"
        :title="isOn(clinic.id) && onlyOne ? t('At least one clinic has to stay on', 'Al menos una clínica tiene que quedar activa') : undefined"
        :model-value="isOn(clinic.id)"
        :disabled="disabled || (isOn(clinic.id) && onlyOne)"
        @update:model-value="set(clinic.id, $event)"
      />
    </label>
  </div>
</template>

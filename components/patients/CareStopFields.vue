<script setup lang="ts">
import type { CareStopReason } from '~/composables/useCareStopReasons'

// Reason + optional note, for recording why a patient stopped care: in the
// Recalls dismiss dialog (where it is optional) and in CareStopDialog.
defineProps<{ reasons: CareStopReason[]; optional?: boolean }>()
const reasonId = defineModel<string>('reasonId', { required: true })
const note = defineModel<string>('note', { required: true })
const t = useT()
</script>

<template>
  <div class="flex flex-col gap-2.5" data-cy="care-stop-fields">
    <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
      {{ optional ? t('Why they stopped (optional)', 'Por qué lo deja (opcional)') : t('Why they stopped', 'Por qué lo deja') }}
      <UiSelect v-model="reasonId" class="w-full" data-cy="care-stop-reason">
        <option value="">{{ optional ? t('Not known / not said', 'No se sabe / no lo ha dicho') : t('Choose a reason…', 'Elige un motivo…') }}</option>
        <option v-for="r in reasons" :key="r.id" :value="r.id">{{ r.name }}</option>
      </UiSelect>
    </label>
    <label v-if="reasonId" class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
      {{ t('Note (optional)', 'Nota (opcional)') }}
      <UiTextarea
        v-model="note"
        rows="2"
        maxlength="500"
        :placeholder="t('In their words, if it helps', 'En sus palabras, si ayuda')"
        class="w-full"
        data-cy="care-stop-note"
      />
    </label>
    <p v-if="!reasons.length" class="text-[12.5px] text-ink-muted">{{ t('No reasons set up yet: Settings › Recalls.', 'Aún no hay motivos: Ajustes › Recordatorios.') }}</p>
  </div>
</template>

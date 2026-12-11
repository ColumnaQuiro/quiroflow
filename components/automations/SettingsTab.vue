<script setup lang="ts">
// Settings of one automation: when people leave early, when messages may go
// out, whether it reaches people who did not accept marketing, test mode, and
// the one-off actions -- send a test to me, launch it for one patient,
// duplicate, pause, delete. Everything but the buttons is part of the draft
// and saved with it. When people leave and when it may send are also step 2
// of the builder (AutomationsQuietHours, AutomationsExitOn are the same
// controls there).

defineProps<{ duplicating?: boolean }>()
const emit = defineEmits<{ sendTest: []; launch: []; toggleEnabled: []; remove: []; duplicate: [] }>()
const b = useBuilder()
const t = useT()
const rule = computed(() => b.draft.value.rule)
const CARD = 'flex scroll-mt-4 flex-col rounded-card border border-line bg-surface px-6 pb-3 pt-5 shadow-card'
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto p-4 pb-32 sm:p-6 sm:pb-32" data-test="settings">
    <div class="mx-auto flex max-w-[720px] flex-col gap-5">
      <section id="salida" aria-labelledby="h-salida" :class="CARD">
        <h2 id="h-salida" class="text-[16px] font-semibold tracking-tightTitle text-ink-900">{{ t('Leave before the end', 'Salir antes de terminar') }}</h2>
        <p class="mb-2 mt-0.5 text-[13px] text-ink-500">{{ t('The person leaves the automation as soon as any of these happens, whatever step they are on.', 'La persona deja la automatización en cuanto pase algo de esto, esté en el paso que esté.') }}</p>
        <AutomationsExitOn class="border-t border-line-row" />
      </section>

      <section id="horario" aria-labelledby="h-horario" :class="CARD">
        <h2 id="h-horario" class="text-[16px] font-semibold tracking-tightTitle text-ink-900">{{ t('When it sends', 'Cuándo se envía') }}</h2>
        <p class="mb-2 mt-0.5 text-[13px] text-ink-500">{{ t('Messages never go out at night.', 'Los mensajes nunca salen de noche.') }}</p>
        <AutomationsQuietHours class="border-t border-line-row" />
      </section>

      <section id="marketing" aria-labelledby="h-marketing" :class="CARD">
        <h2 id="h-marketing" class="text-[16px] font-semibold tracking-tightTitle text-ink-900">{{ t('Communication preferences', 'Preferencias de comunicación') }}</h2>
        <p class="mb-3 mt-0.5 text-[13px] text-ink-500">{{ t('Decides who receives the messages. Also on the first step of the flow, beside who it reaches.', 'Afecta a quién recibe los mensajes. También está en el primer paso del flujo, junto a quién lo recibe.') }}</p>
        <AutomationsServiceSwitch divided class="pb-3" />
      </section>

      <section id="prueba" aria-labelledby="h-prueba" :class="CARD">
        <h2 id="h-prueba" class="text-[16px] font-semibold tracking-tightTitle text-ink-900">{{ t('Test mode', 'Modo prueba') }}</h2>
        <p class="mb-2 mt-0.5 text-[13px] text-ink-500">{{ t('To try it with real patients without sending them anything.', 'Para probarla con pacientes reales sin enviarles nada.') }}</p>
        <SettingsSwitchRow
          :model-value="rule.dry_run"
          :title="t('Record without sending', 'Registrar sin enviar')"
          :description="t('It runs for real -- picks the right people, fills in the template, follows every step -- but records what it would have sent instead of sending it. The messages appear in History and in the Inbox marked as not sent, and webhooks are not called.', 'Se ejecuta de verdad -- elige a las personas, rellena la plantilla, sigue cada paso -- pero registra lo que habría enviado en lugar de enviarlo. Los mensajes aparecen en Historial y en la Bandeja marcados como no enviados, y los webhooks no se llaman.')"
          data-test="dry-run-toggle"
          @update:model-value="b.updateRule({ dry_run: $event })"
        />
        <div class="flex flex-wrap gap-2 border-t border-line-row py-3">
          <UiBtn data-test="settings-send-test" @click="emit('sendTest')">{{ t('Send a test to me', 'Enviar prueba a mí') }}</UiBtn>
          <UiBtn :disabled="!b.ruleId.value || b.isLead.value || !b.draft.value.enabled" data-test="settings-launch" @click="emit('launch')">{{ t('Launch for one patient…', 'Lanzar para un paciente…') }}</UiBtn>
        </div>
        <p v-if="b.ruleId.value && !b.isLead.value && !b.draft.value.enabled" class="pb-3 text-[12.5px] text-ink-muted" data-test="settings-launch-paused">
          {{ t('It is paused, so nobody can enter it. Switch it on to launch it for a patient.', 'Está en pausa, así que no puede entrar nadie. Actívala para lanzarla para un paciente.') }}
        </p>
      </section>

      <section v-if="b.ruleId.value" id="copia" aria-labelledby="h-copia" :class="CARD">
        <h2 id="h-copia" class="text-[16px] font-semibold tracking-tightTitle text-ink-900">{{ t('Make a copy', 'Hacer una copia') }}</h2>
        <p class="mb-3 mt-0.5 text-[13px] text-ink-500">{{ t('A new automation with the same trigger, conditions, settings and steps, paused. Nobody inside this one moves to the copy, and its history stays here.', 'Una automatización nueva con el mismo disparador, condiciones, ajustes y pasos, en pausa. Nadie de los que están dentro pasa a la copia, y su historial se queda aquí.') }}</p>
        <div class="flex flex-wrap gap-2 pb-3">
          <UiBtn :disabled="duplicating" :aria-busy="duplicating || undefined" data-test="settings-duplicate" @click="emit('duplicate')">{{ t('Duplicate', 'Duplicar') }}</UiBtn>
        </div>
      </section>

      <section v-if="b.ruleId.value" id="peligro" aria-labelledby="h-peligro" :class="CARD">
        <h2 id="h-peligro" class="text-[16px] font-semibold tracking-tightTitle text-ink-900">{{ t('Pause or delete', 'Pausar o eliminar') }}</h2>
        <p class="mb-3 mt-0.5 text-[13px] text-ink-500">{{ t('Paused: nobody new enters, and people already inside wait at their current step until you resume it.', 'En pausa: no entra nadie nuevo y quienes ya están dentro esperan en su paso actual hasta que la reanudes.') }}</p>
        <div class="flex flex-wrap gap-2 pb-3">
          <UiBtn data-test="settings-toggle-enabled" @click="emit('toggleEnabled')">{{ b.draft.value.enabled ? t('Pause', 'Pausar') : t('Switch on', 'Activar') }}</UiBtn>
          <button type="button" class="h-9 rounded-ctl border border-danger-border bg-surface px-3.5 text-[13px] font-normal text-danger-text hover:bg-danger-bg touch:h-11" data-test="settings-delete" @click="emit('remove')">
            {{ t('Delete automation', 'Eliminar automatización') }}
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
// Settings of one automation, «lujo y simplicidad»: plain sections divided by
// hairlines -- when people leave early, when messages may go out, who it
// reaches, test mode. Everything here is part of the draft and saved with it.
// The one-off actions (send a test, launch for a patient, duplicate, pause,
// delete) are in the header: «Enviar prueba» and «···».
// When people leave and when it may send are the same controls the trigger
// panel shows (AutomationsQuietHours, AutomationsExitOn).

const b = useBuilder()
const t = useT()
const rule = computed(() => b.draft.value.rule)
const SECTION = 'flex scroll-mt-4 flex-col border-b border-line-row py-7 last:border-b-0'
const H2 = 'text-[16px] font-semibold tracking-tightTitle text-ink-900'
const SUB = 'mt-0.5 text-[13px] text-ink-muted'
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto bg-surface px-4 pb-32 sm:px-6" data-test="settings">
    <div class="mx-auto flex max-w-[640px] flex-col">
      <section id="salida" aria-labelledby="h-salida" :class="SECTION">
        <h2 id="h-salida" :class="H2">{{ t('Leaves before the end if…', 'Sale antes de terminar si…') }}</h2>
        <p :class="SUB">{{ t('Whatever step they are on.', 'Esté en el paso que esté.') }}</p>
        <AutomationsExitOn class="mt-2" />
      </section>

      <section id="horario" aria-labelledby="h-horario" :class="SECTION">
        <h2 id="h-horario" :class="H2">{{ t('When messages go out', 'Cuándo salen los mensajes') }}</h2>
        <p :class="SUB">{{ t('Never at night. Anything outside these hours waits for the next opening.', 'Nunca de noche. Lo que caiga fuera de este horario espera al siguiente hueco.') }}</p>
        <AutomationsQuietHours class="mt-2" />
      </section>

      <section id="marketing" aria-labelledby="h-marketing" :class="SECTION">
        <h2 id="h-marketing" :class="H2">{{ t('Communication preferences', 'Preferencias de comunicación') }}</h2>
        <p :class="SUB">{{ t('Decides who receives the messages.', 'Afecta a quién recibe los mensajes.') }}</p>
        <AutomationsServiceSwitch divided class="mt-2" />
      </section>

      <section id="prueba" aria-labelledby="h-prueba" :class="SECTION">
        <h2 id="h-prueba" :class="H2">{{ t('Test mode', 'Modo prueba') }}</h2>
        <SettingsSwitchRow
          class="mt-1"
          :model-value="rule.dry_run"
          :title="t('Record without sending', 'Registrar sin enviar')"
          :description="t('It runs for real, but records what it would have sent instead of sending it. You will see it in History.', 'Funciona de verdad, pero apunta lo que habría enviado en vez de enviarlo. Lo verás en Historial.')"
          data-test="dry-run-toggle"
          @update:model-value="b.updateRule({ dry_run: $event })"
        />
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { SERVICE_REASONS, say } from '~/utils/automationCatalog'
import { HINT, SECTION } from '~/utils/automationUi'

// "Send it also to whoever does not accept marketing": the other side of
// `is_marketing`, said as what it does. Off, a message only reaches the
// patients who accepted commercial messages on that channel. On, it reaches
// everyone who matches -- which is only lawful for a service message, so
// switching it on asks which kind of service message it is (service_reason,
// audited with the rule).
//
// On the entry node's panel, beside who it reaches, because it changes that
// number; and in Settings.

const props = withDefaults(defineProps<{ divided?: boolean }>(), { divided: false })
const b = useBuilder()
const t = useT()
const rule = computed(() => b.draft.value.rule)
const on = computed(() => !rule.value.is_marketing)
const birthday = computed(() => rule.value.trigger.subject === 'patient' && rule.value.trigger.moment === 'birthday')

function set(value: boolean) {
  b.updateRule(value ? { is_marketing: false, service_reason: null } : { is_marketing: true, service_reason: null })
}
</script>

<template>
  <div class="flex flex-col gap-2.5" data-test="service-switch">
    <span v-if="!props.divided" :class="SECTION">{{ t('Communication preferences', 'Preferencias de comunicación') }}</span>
    <div class="rounded-card border border-line bg-surface px-3.5" :class="on ? 'pb-3' : ''">
      <SettingsSwitchRow
        :model-value="on"
        :divided="false"
        :title="t('Send it also to whoever does not accept marketing', 'Enviar también a quien no acepta mensajes comerciales')"
        :description="on
          ? t('On: everyone who matches receives it, whether or not they accepted commercial messages.', 'Activado: lo reciben todos los que cumplen las condiciones, lo hayan aceptado o no.')
          : t('Off: each channel only reaches the patients who accepted commercial messages on it. Turn it on only for service notices: a closure, a change of hours, something about their appointment.', 'Apagado: cada canal solo llega a quien aceptó mensajes comerciales por él. Actívalo solo para avisos de servicio: un cierre, un cambio de horario, algo sobre su cita.') + (birthday && on ? ' ' + t('Birthday messages are usually marketing.', 'Las felicitaciones de cumpleaños suelen ser comerciales.') : '')"
        data-test="service-toggle"
        @update:model-value="set"
      />
      <template v-if="on">
        <p class="mb-2.5 rounded-ctl border border-warning-border bg-warning-bg px-3 py-2 text-[12.5px] leading-snug text-warning-text" role="note">
          <strong>{{ t('Only for service notices.', 'Solo para avisos de servicio.') }}</strong>
          {{ t('An offer or a promotion sent to someone who did not accept commercial messages breaks the LSSI (art. 21) and the GDPR.', 'Una oferta o una promoción enviada a quien no aceptó mensajes comerciales incumple la LSSI (art. 21) y el RGPD.') }}
        </p>
        <fieldset class="flex flex-col gap-1.5">
          <legend class="mb-1 text-[12.5px] font-semibold text-ink-700">{{ t('Why is it a service notice?', '¿Por qué es un aviso de servicio?') }}</legend>
          <label
            v-for="r in SERVICE_REASONS"
            :key="r.value"
            class="flex cursor-pointer items-center gap-2.5 rounded-ctl border px-3 py-2 text-[13px] text-ink-700 touch:min-h-11"
            :class="rule.service_reason === r.value ? 'border-brand-tintBorder bg-brand-tint' : 'border-line bg-surface'"
          >
            <input type="radio" name="service-reason" class="h-4 w-4 accent-brand" :checked="rule.service_reason === r.value" :data-test="`service-reason-${r.value}`" @change="b.updateRule({ service_reason: r.value })" />
            {{ say(t, r.label) }}
          </label>
        </fieldset>
        <p v-if="!rule.service_reason" class="mt-1.5 text-[12px] font-semibold text-warning-text" data-test="service-reason-missing">{{ t('Choose why, so the activity log says it.', 'Elige el motivo, para que conste en el registro de actividad.') }}</p>
        <p v-else :class="[HINT, 'mt-1.5']">{{ t('It is kept in the activity log with your name.', 'Queda anotado en el registro de actividad con tu nombre.') }}</p>
      </template>
    </div>
  </div>
</template>

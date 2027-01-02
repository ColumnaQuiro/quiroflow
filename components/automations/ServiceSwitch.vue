<script setup lang="ts">
import { SERVICE_REASONS, say } from '~/utils/automationCatalog'
import { CHECK, CHECK_ROW, HINT, SECTION } from '~/utils/automationUi'

// "Send it also to whoever does not accept them": the other side of
// `is_marketing`, said as what it does. Off, a message only reaches the
// patients who accepted commercial messages on that channel. On, it reaches
// everyone who matches -- which is only lawful for a service message, so
// switching it on asks which kind of service message it is (service_reason,
// audited with the rule).
//
// A birthday greeting is commercial, so there the same choice is asked the
// other way round and ticked from the start: the law is only mentioned to
// whoever takes the tick off (the owner's comment, 2 Jan 2027).
//
// On the trigger's panel, beside who it reaches, because it changes that
// number; and in Settings, under a title of its own (`bare`).

const props = withDefaults(defineProps<{ bare?: boolean }>(), { bare: false })
const b = useBuilder()
const t = useT()
const rule = computed(() => b.draft.value.rule)
const on = computed(() => !rule.value.is_marketing)
const birthday = computed(() => rule.value.trigger.subject === 'patient' && rule.value.trigger.moment === 'birthday')
const what = computed(() =>
  t(
    'Offers, news, greetings or campaigns to win people back. Not messages about their appointment, a change of hours or a closure: those reach everyone.',
    'Ofertas, novedades, felicitaciones o campañas para volver. No lo son los avisos sobre su cita, un cambio de horario o un cierre: esos llegan a todos.',
  ),
)

function set(value: boolean) {
  b.updateRule(value ? { is_marketing: false, service_reason: null } : { is_marketing: true, service_reason: null })
}
</script>

<template>
  <div class="flex flex-col gap-2" data-test="service-switch">
    <span v-if="!birthday && !props.bare" :class="[SECTION, 'flex items-center gap-1']">
      {{ t('Commercial messages', 'Mensajes comerciales') }}
      <UiInfoTip :text="what" />
    </span>
    <div class="flex items-start gap-1">
      <label :class="CHECK_ROW">
        <input type="checkbox" :class="CHECK" :checked="birthday ? !on : on" data-test="service-toggle" @change="set(birthday ? !($event.target as HTMLInputElement).checked : ($event.target as HTMLInputElement).checked)" />
        <span>{{ birthday ? t('Only if they accept commercial messages', 'Solo si acepta mensajes comerciales') : t('Send it also to whoever does not accept them', 'Enviar también a quien no los acepta') }}</span>
      </label>
      <UiInfoTip v-if="birthday || props.bare" :text="what" />
    </div>
    <div v-if="on" class="flex flex-col gap-2.5 pl-7">
      <p :class="HINT" role="note">{{ t('Only for service notices, never for offers: the LSSI (art. 21) and the GDPR require it.', 'Solo para avisos de servicio, nunca para ofertas: lo exigen la LSSI (art. 21) y el RGPD.') }}</p>
      <UiSelect
        class="w-full min-w-0"
        :model-value="rule.service_reason ?? ''"
        :aria-label="t('Why is it a service notice?', '¿Por qué es un aviso de servicio?')"
        :invalid="!rule.service_reason"
        data-test="service-reason"
        @update:model-value="b.updateRule({ service_reason: (String($event) || null) as typeof rule.service_reason })"
      >
        <option value="" disabled>{{ t('Choose the reason', 'Elige el motivo') }}</option>
        <option v-for="r in SERVICE_REASONS" :key="r.value" :value="r.value">{{ t('Reason', 'Motivo') }}: {{ say(t, r.label).toLowerCase() }}</option>
      </UiSelect>
    </div>
  </div>
</template>

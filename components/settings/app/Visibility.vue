<script setup lang="ts">
import type { PatientAppFeature } from '~/utils/patientAppFeatures'
import { PATIENT_APP_FEATURE_KEYS } from '~/utils/patientAppFeatures'

// Settings › App de pacientes › Visibilidad: what the app offers a patient who
// already has a record with the clinic and has signed in.
//
// Four switches are older columns and keep them: booking, cancelling and
// moving (patient_app_*_enabled, refused by the database when off), paying
// (stripe_app_payments_enabled, Settings › Pagos's own switch, under
// billing_config) and recommending (referral_program_enabled, the same switch
// as Reserva online's referral programme). Everything else is one key in
// accounts.patient_app_features, where a missing key is on
// (utils/patientAppFeatures.ts). Those are what the app SHOWS; the data behind
// each part is still guarded by RLS.
const props = defineProps<{ account: Record<string, unknown>; save: (update: Record<string, unknown>) => Promise<boolean> }>()
const t = useT()
const { can } = usePermission()
const { row, labelCol, h1, group, inputClass } = useSettingsAppStyles()

// --- the older columns --------------------------------------------------------
const col = (key: string) => props.account[key] === true
function setColumn(key: string, on: boolean) {
  void props.save({ [key]: on })
}

const NOTICE_OPTIONS = [0, 2, 4, 12, 24, 48, 72]
const noticeHours = computed(() => Number(props.account.patient_app_change_notice_hours ?? 24))
const noticeOptions = computed(() => [...new Set([...NOTICE_OPTIONS, noticeHours.value])].sort((a, b) => a - b))
function noticeLabel(h: number) {
  if (h === 0) return t('No notice', 'Sin antelación')
  if (h % 24 === 0) return h === 24 ? t('24 hours before', '24 horas antes') : t(`${h / 24} days before`, `${h / 24} días antes`)
  return t(`${h} hours before`, `${h} horas antes`)
}

const paymentsConnected = computed(() => !!props.account.stripe_connect_account_id)
const canPayments = computed(() => can('billing_config'))

// --- the map -------------------------------------------------------------------
// The stored map itself, not readPatientAppFeatures: what is under Cuidarme
// keeps its own value while Cuidarme is off, so turning it back on restores
// what was there.
const stored = computed<Record<string, unknown>>(() => {
  const raw = props.account.patient_app_features
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
})
const on = (key: PatientAppFeature) => stored.value[key] !== false
function setFeature(key: PatientAppFeature, value: boolean) {
  // Only the keys this release knows, and only `false` written: a key left
  // out is on, so a clinic that turns everything back on stores {}.
  const next: Record<string, boolean> = {}
  for (const k of PATIENT_APP_FEATURE_KEYS) {
    const v = k === key ? value : on(k)
    if (!v) next[k] = false
  }
  void props.save({ patient_app_features: next })
}

interface Row { key: PatientAppFeature; label: string; tip?: string; sub?: boolean }
const careRows = computed<Row[]>(() => [
  { key: 'exercises', label: t('Home exercises', 'Ejercicios en casa'), tip: t('The ones you send from their record, with their video and «Done today».', 'Los que le mandas desde su ficha, con su vídeo y «Hecho hoy».'), sub: true },
  { key: 'exercise_reminder', label: t('Exercise reminder', 'Recordatorio de los ejercicios'), tip: t('One notification a day; each patient chooses the time in their app.', 'Una notificación al día; cada paciente elige la hora en su app.'), sub: true },
  { key: 'own_habits', label: t('Their own habits', 'Sus propios hábitos'), tip: t('«My habits»: reminders the patient sets up, like walking or drinking water.', '«Mis hábitos»: recordatorios que se pone el paciente, como caminar o beber agua.'), sub: true },
  { key: 'clinic_tips', label: t("The clinic's habits and tips", 'Hábitos y consejos de la clínica'), tip: t('The Learn articles and videos you publish for your patients.', 'Los artículos y vídeos de Aprender que publicas para tus pacientes.'), sub: true },
  { key: 'streak', label: t('Streak and achievements', 'Racha y logros'), tip: t('«Your consistency»: days in a row and achievements. Never compared with other patients.', '«Tu constancia»: los días seguidos y los logros. Nunca se compara con otros pacientes.'), sub: true },
])
</script>

<template>
  <div class="flex max-w-[820px] flex-col gap-6" data-cy="app-visibility">
    <h2 :class="h1">
      {{ t('Visibility', 'Visibilidad') }}
      <SettingsInfoTip :text="t('For patients who already have a record with you and have signed in to the app.', 'Para pacientes que ya tienen ficha contigo y han entrado en la app.')" />
    </h2>

    <!-- Citas -->
    <section aria-labelledby="h-vis-visits">
      <h3 id="h-vis-visits" :class="group">{{ t('Visits', 'Citas') }}</h3>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('Book a new visit', 'Pedir una cita nueva') }} <SettingsInfoTip :text="t('Only the clinics, visit types and practitioners booked online are offered.', 'Solo se ofrecen las clínicas, tipos de cita y profesionales que se reservan online.')" /></span></div>
        <SettingsToggle tone="ink" :model-value="col('patient_app_booking_enabled')" :aria-label="t('Book a new visit', 'Pedir una cita nueva')" data-cy="app-booking" @update:model-value="setColumn('patient_app_booking_enabled', $event)" />
      </div>
      <div :class="row">
        <div :class="labelCol">{{ t('Cancel a visit', 'Cancelar una cita') }}</div>
        <SettingsToggle tone="ink" :model-value="col('patient_app_cancel_enabled')" :aria-label="t('Cancel a visit', 'Cancelar una cita')" data-cy="app-cancel" @update:model-value="setColumn('patient_app_cancel_enabled', $event)" />
      </div>
      <div :class="row">
        <div :class="labelCol">{{ t('Move a visit to another time', 'Cambiar la hora de una cita') }}</div>
        <SettingsToggle tone="ink" :model-value="col('patient_app_reschedule_enabled')" :aria-label="t('Move a visit to another time', 'Cambiar la hora de una cita')" data-cy="app-reschedule" @update:model-value="setColumn('patient_app_reschedule_enabled', $event)" />
      </div>
      <div v-if="col('patient_app_cancel_enabled') || col('patient_app_reschedule_enabled')" :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1"><label for="app-notice">{{ t('Notice to cancel or move', 'Antelación para cancelar o cambiar') }}</label> <SettingsInfoTip :text="t('Inside this window the app asks the patient to call you, and moves no visit into it.', 'Dentro de este margen la app le pide al paciente que te llame, y no mueve ninguna cita a ese hueco.')" /></span></div>
        <select
          id="app-notice"
          :value="String(noticeHours)"
          :class="[inputClass, 'w-[180px]']"
          data-cy="app-notice-hours"
          @change="save({ patient_app_change_notice_hours: Number(($event.target as HTMLSelectElement).value) })"
        >
          <option v-for="h in noticeOptions" :key="h" :value="String(h)">{{ noticeLabel(h) }}</option>
        </select>
      </div>
      <div :class="row">
        <div :class="labelCol">{{ t('See their cancelled and missed visits', 'Ver sus citas canceladas y las que perdió') }}</div>
        <SettingsToggle tone="ink" :model-value="on('past_cancelled')" :aria-label="t('See their cancelled and missed visits', 'Ver sus citas canceladas y las que perdió')" data-cy="app-feature-past_cancelled" @update:model-value="setFeature('past_cancelled', $event)" />
      </div>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('Say they have arrived («I\'m here»)', 'Avisar de que ha llegado («Ya estoy aquí»)') }} <SettingsInfoTip :text="t('Shows from 90 minutes before the visit until it ends.', 'Sale desde 90 minutos antes de la cita hasta que termina.')" /></span></div>
        <SettingsToggle tone="ink" :model-value="on('check_in')" :aria-label="t('Say they have arrived', 'Avisar de que ha llegado')" data-cy="app-feature-check_in" @update:model-value="setFeature('check_in', $event)" />
      </div>
    </section>

    <!-- Su ficha y pagos -->
    <section aria-labelledby="h-vis-money">
      <h3 id="h-vis-money" :class="group">{{ t('Their record and payments', 'Su ficha y pagos') }}</h3>
      <div :class="row">
        <div :class="labelCol">{{ t('See their packages and what they owe', 'Ver sus bonos y lo que tiene pendiente') }}</div>
        <SettingsToggle tone="ink" :model-value="on('bonos')" :aria-label="t('See their packages and what they owe', 'Ver sus bonos y lo que tiene pendiente')" data-cy="app-feature-bonos" @update:model-value="setFeature('bonos', $event)" />
      </div>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('Carry their package in Apple Wallet or Google Wallet', 'Llevar su bono en Apple Wallet o Google Wallet') }} <SettingsInfoTip :text="t('The pass shows the sessions they have left and updates itself.', 'El pase muestra las sesiones que le quedan y se actualiza solo.')" /></span></div>
        <SettingsToggle tone="ink" :model-value="on('wallet') && on('bonos')" :disabled="!on('bonos')" :aria-label="t('Carry their package in Wallet', 'Llevar su bono en Wallet')" data-cy="app-feature-wallet" @update:model-value="setFeature('wallet', $event)" />
      </div>
      <div :class="row">
        <div :class="labelCol">
          <span class="flex items-center gap-1">{{ t('Pay from the app', 'Pagar desde la app') }} <SettingsInfoTip :text="t('Needs card payments connected in Settings › Payments.', 'Necesita los pagos con tarjeta conectados en Ajustes › Pagos.')" /></span>
          <NuxtLink v-if="!paymentsConnected" to="/settings/payments" class="w-fit text-[13px] text-ink-500 underline underline-offset-[3px] hover:text-ink-900" data-cy="app-payments-connect">{{ t('Connect card payments', 'Conectar los pagos con tarjeta') }}</NuxtLink>
        </div>
        <SettingsToggle
          tone="ink"
          :model-value="col('stripe_app_payments_enabled')"
          :disabled="!paymentsConnected || !canPayments"
          :title="!canPayments ? t('Needs the permission to manage payments.', 'Necesita el permiso de gestionar los pagos.') : undefined"
          :aria-label="t('Pay from the app', 'Pagar desde la app')"
          data-cy="app-payments"
          @update:model-value="setColumn('stripe_app_payments_enabled', $event)"
        />
      </div>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('Recommend the clinic', 'Recomendar la clínica') }} <SettingsInfoTip :text="t('Their referral link. The same switch as the referral programme in Online Booking.', 'Su enlace de recomendación. Es el mismo interruptor que el programa de recomendación de Reserva online.')" /></span></div>
        <SettingsToggle tone="ink" :model-value="col('referral_program_enabled')" :aria-label="t('Recommend the clinic', 'Recomendar la clínica')" data-cy="app-referrals" @update:model-value="setColumn('referral_program_enabled', $event)" />
      </div>
    </section>

    <!-- Cuidarme -->
    <section aria-labelledby="h-vis-care">
      <h3 id="h-vis-care" :class="group">{{ t('Self-care', 'Cuidarme') }}</h3>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('«Self-care» tab', 'Pestaña «Cuidarme»') }} <SettingsInfoTip :text="t('What the patient does at home: today, their streak and what you sent them. Off, neither the tab nor anything below shows.', 'Lo que el paciente hace en casa: lo de hoy, su racha y lo que le has mandado. Apagada, no sale la pestaña ni nada de lo de abajo.')" /></span></div>
        <SettingsToggle tone="ink" :model-value="on('care')" :aria-label="t('Self-care tab', 'Pestaña Cuidarme')" data-cy="app-feature-care" @update:model-value="setFeature('care', $event)" />
      </div>
      <div v-for="r in careRows" :key="r.key" :class="row">
        <div :class="[labelCol, 'pl-5', on('care') ? '' : 'text-ink-faint']"><span class="flex items-center gap-1">{{ r.label }} <SettingsInfoTip v-if="r.tip" :text="r.tip" /></span></div>
        <SettingsToggle tone="ink" :model-value="on('care') && on(r.key)" :disabled="!on('care')" :aria-label="r.label" :data-cy="`app-feature-${r.key}`" @update:model-value="setFeature(r.key, $event)" />
      </div>
    </section>

    <!-- Su progreso -->
    <section aria-labelledby="h-vis-progress">
      <h3 id="h-vis-progress" :class="group">{{ t('Their progress', 'Su progreso') }}</h3>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('See their care plan', 'Ver su plan de cuidado') }} <SettingsInfoTip :text="t('How many visits they have left and how often, as you set it on their record.', 'Cuántas visitas le quedan y cada cuánto, como lo pones en su ficha.')" /></span></div>
        <SettingsToggle tone="ink" :model-value="on('care_plan')" :aria-label="t('See their care plan', 'Ver su plan de cuidado')" data-cy="app-feature-care_plan" @update:model-value="setFeature('care_plan', $event)" />
      </div>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('See their posture', 'Ver su postura') }} <SettingsInfoTip :text="t('Only the posture assessments you share with them.', 'Solo las valoraciones de postura que compartes con él.')" /></span></div>
        <SettingsToggle tone="ink" :model-value="on('posture')" :aria-label="t('See their posture', 'Ver su postura')" data-cy="app-feature-posture" @update:model-value="setFeature('posture', $event)" />
      </div>
    </section>

    <!-- Documentos -->
    <section aria-labelledby="h-vis-docs">
      <h3 id="h-vis-docs" :class="group">{{ t('Documents', 'Documentos') }}</h3>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('See their documents', 'Ver sus documentos') }} <SettingsInfoTip :text="t('Only the ones you mark as visible to the patient on their record.', 'Solo los que marcas como visibles para el paciente en su ficha.')" /></span></div>
        <SettingsToggle tone="ink" :model-value="on('documents')" :aria-label="t('See their documents', 'Ver sus documentos')" data-cy="app-feature-documents" @update:model-value="setFeature('documents', $event)" />
      </div>
    </section>

    <!-- Familia -->
    <section aria-labelledby="h-vis-family">
      <h3 id="h-vis-family" :class="group">{{ t('Family', 'Familia') }}</h3>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('Manage their family', 'Llevar la cuenta de su familia') }} <SettingsInfoTip :text="t('Book and see the visits of the family members you link on their record (Family › «Access in the app»). Under-16s are linked to their parent on their own.', 'Pedir y ver citas de los familiares que enlazas en su ficha (Familia › «Acceso en la app»). Los menores de 16 se enlazan solos a su padre o madre.')" /></span></div>
        <SettingsToggle tone="ink" :model-value="on('family')" :aria-label="t('Manage their family', 'Llevar la cuenta de su familia')" data-cy="app-feature-family" @update:model-value="setFeature('family', $event)" />
      </div>
    </section>

    <!-- Contacto -->
    <section aria-labelledby="h-vis-contact">
      <h3 id="h-vis-contact" :class="group">{{ t('Contact', 'Contacto') }}</h3>
      <div :class="row">
        <div :class="labelCol">{{ t('Write to you by message', 'Escribirte por mensajes') }}</div>
        <SettingsToggle tone="ink" :model-value="on('messages')" :aria-label="t('Write to you by message', 'Escribirte por mensajes')" data-cy="app-feature-messages" @update:model-value="setFeature('messages', $event)" />
      </div>
    </section>
  </div>
</template>

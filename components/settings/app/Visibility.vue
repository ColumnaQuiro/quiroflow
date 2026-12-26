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
const { row, labelCol, hint, h1, group } = useSettingsAppStyles()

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

// How many times they may change a visit before the clinic takes over
// (accounts.patient_app_max_changes). Null is a clinic that has not chosen:
// the app sets no limit and the receptionist keeps its own, two. Offered only
// while it is so, since it is not a choice to come back to.
const maxChanges = computed(() => (typeof props.account.patient_app_max_changes === 'number' ? props.account.patient_app_max_changes : null))
const changeOptions = computed(() => [...new Set([0, 1, 2, 3, 5, ...(maxChanges.value === null ? [] : [maxChanges.value])])].sort((a, b) => a - b))
function changesLabel(n: number) {
  if (n === 0) return t('No limit', 'Sin límite')
  return n === 1 ? t('1 time', '1 vez') : t(`${n} times`, `${n} veces`)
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
      <UiInfoTip :text="t('For patients who already have a record with you and have signed in to the app.', 'Para pacientes que ya tienen ficha contigo y han entrado en la app.')" />
    </h2>

    <!-- Citas -->
    <section aria-labelledby="h-vis-visits">
      <h3 id="h-vis-visits" :class="group">{{ t('Visits', 'Citas') }}</h3>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('Book a new visit', 'Pedir una cita nueva') }} <UiInfoTip :text="t('Only the clinics, visit types and practitioners booked online are offered.', 'Solo se ofrecen las clínicas, tipos de cita y profesionales que se reservan online.')" /></span></div>
        <UiSwitch tone="ink" :model-value="col('patient_app_booking_enabled')" :aria-label="t('Book a new visit', 'Pedir una cita nueva')" data-cy="app-booking" @update:model-value="setColumn('patient_app_booking_enabled', $event)" />
      </div>
      <div :class="row">
        <div :class="labelCol">{{ t('Cancel a visit', 'Cancelar una cita') }}</div>
        <UiSwitch tone="ink" :model-value="col('patient_app_cancel_enabled')" :aria-label="t('Cancel a visit', 'Cancelar una cita')" data-cy="app-cancel" @update:model-value="setColumn('patient_app_cancel_enabled', $event)" />
      </div>
      <div :class="row">
        <div :class="labelCol">{{ t('Move a visit to another time', 'Cambiar la hora de una cita') }}</div>
        <UiSwitch tone="ink" :model-value="col('patient_app_reschedule_enabled')" :aria-label="t('Move a visit to another time', 'Cambiar la hora de una cita')" data-cy="app-reschedule" @update:model-value="setColumn('patient_app_reschedule_enabled', $event)" />
      </div>
      <div v-if="col('patient_app_cancel_enabled') || col('patient_app_reschedule_enabled')" :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1"><label for="app-notice">{{ t('Notice to cancel or move', 'Antelación para cancelar o cambiar') }}</label> <UiInfoTip :text="t('Inside this window the app asks the patient to call you, and moves no visit into it.', 'Dentro de este margen la app le pide al paciente que te llame, y no mueve ninguna cita a ese hueco.')" /></span></div>
        <UiSelect
          id="app-notice"
          :model-value="String(noticeHours)"
          class="w-[180px]"
          data-cy="app-notice-hours"
          @update:model-value="save({ patient_app_change_notice_hours: Number(String($event)) })"
        >
          <option v-for="h in noticeOptions" :key="h" :value="String(h)">{{ noticeLabel(h) }}</option>
        </UiSelect>
      </div>
      <!-- Asked whatever the switches above say: it holds for WhatsApp and the booking page too. -->
      <div :class="row">
        <div :class="labelCol">
          <span class="flex items-center gap-1"><label for="app-max-changes">{{ t('How many times they can change', 'Cuántas veces puede cambiar') }}</label> <UiInfoTip :text="t('In the app, on the booking page and with the WhatsApp receptionist. Several changes on one day count as one, and only the last 60 days count. Changes your team makes do not count.', 'En la app, en la reserva online y con la recepcionista de WhatsApp. Varios cambios el mismo día cuentan como uno, y solo cuentan los últimos 60 días. Los cambios que hace tu equipo no cuentan.')" /></span>
          <span :class="hint">{{ t('At the limit they are asked to write to you. The count goes back to zero when they come to a visit.', 'Al llegar al límite se le pide que os escriba. El contador vuelve a cero cuando viene a una cita.') }}</span>
        </div>
        <UiSelect
          id="app-max-changes"
          :model-value="maxChanges === null ? '' : String(maxChanges)"
          class="w-[180px]"
          data-cy="app-max-changes"
          @update:model-value="String($event) !== '' && save({ patient_app_max_changes: Number(String($event)) })"
        >
          <option v-if="maxChanges === null" value="">{{ t('Only on WhatsApp: 2', 'Solo en WhatsApp: 2') }}</option>
          <option v-for="n in changeOptions" :key="n" :value="String(n)">{{ changesLabel(n) }}</option>
        </UiSelect>
      </div>
      <div v-if="maxChanges" :class="row">
        <div :class="labelCol">
          {{ t('Cancelling counts too', 'Cancelar también cuenta') }}
          <span :class="hint">{{ t('So the limit is not avoided by cancelling and booking again.', 'Así no se salta el límite cancelando y pidiendo otra cita.') }}</span>
        </div>
        <UiSwitch tone="ink" :model-value="col('patient_app_cancel_counts_as_change')" :aria-label="t('Cancelling counts too', 'Cancelar también cuenta')" data-cy="app-cancel-counts" @update:model-value="setColumn('patient_app_cancel_counts_as_change', $event)" />
      </div>
      <div :class="row">
        <div :class="labelCol">{{ t('See their cancelled and missed visits', 'Ver sus citas canceladas y las que perdió') }}</div>
        <UiSwitch tone="ink" :model-value="on('past_cancelled')" :aria-label="t('See their cancelled and missed visits', 'Ver sus citas canceladas y las que perdió')" data-cy="app-feature-past_cancelled" @update:model-value="setFeature('past_cancelled', $event)" />
      </div>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('Say they have arrived («I\'m here»)', 'Avisar de que ha llegado («Ya estoy aquí»)') }} <UiInfoTip :text="t('Shows from 90 minutes before the visit until it ends.', 'Sale desde 90 minutos antes de la cita hasta que termina.')" /></span></div>
        <UiSwitch tone="ink" :model-value="on('check_in')" :aria-label="t('Say they have arrived', 'Avisar de que ha llegado')" data-cy="app-feature-check_in" @update:model-value="setFeature('check_in', $event)" />
      </div>
    </section>

    <!-- Su ficha y pagos -->
    <section aria-labelledby="h-vis-money">
      <h3 id="h-vis-money" :class="group">{{ t('Their record and payments', 'Su ficha y pagos') }}</h3>
      <div :class="row">
        <div :class="labelCol">{{ t('See their packages and what they owe', 'Ver sus bonos y lo que tiene pendiente') }}</div>
        <UiSwitch tone="ink" :model-value="on('bonos')" :aria-label="t('See their packages and what they owe', 'Ver sus bonos y lo que tiene pendiente')" data-cy="app-feature-bonos" @update:model-value="setFeature('bonos', $event)" />
      </div>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('Carry their package in Apple Wallet or Google Wallet', 'Llevar su bono en Apple Wallet o Google Wallet') }} <UiInfoTip :text="t('The pass shows the sessions they have left and updates itself.', 'El pase muestra las sesiones que le quedan y se actualiza solo.')" /></span></div>
        <UiSwitch tone="ink" :model-value="on('wallet') && on('bonos')" :disabled="!on('bonos')" :aria-label="t('Carry their package in Wallet', 'Llevar su bono en Wallet')" data-cy="app-feature-wallet" @update:model-value="setFeature('wallet', $event)" />
      </div>
      <div :class="row">
        <div :class="labelCol">
          <span class="flex items-center gap-1">{{ t('Pay from the app', 'Pagar desde la app') }} <UiInfoTip :text="t('Needs card payments connected in Settings › Payments.', 'Necesita los pagos con tarjeta conectados en Ajustes › Pagos.')" /></span>
          <NuxtLink v-if="!paymentsConnected" to="/settings/payments" class="w-fit text-[13px] text-ink-500 underline underline-offset-[3px] hover:text-ink-900" data-cy="app-payments-connect">{{ t('Connect card payments', 'Conectar los pagos con tarjeta') }}</NuxtLink>
        </div>
        <UiSwitch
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
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('Recommend the clinic', 'Recomendar la clínica') }} <UiInfoTip :text="t('Their referral link. The same switch as the referral programme in Online Booking.', 'Su enlace de recomendación. Es el mismo interruptor que el programa de recomendación de Reserva online.')" /></span></div>
        <UiSwitch tone="ink" :model-value="col('referral_program_enabled')" :aria-label="t('Recommend the clinic', 'Recomendar la clínica')" data-cy="app-referrals" @update:model-value="setColumn('referral_program_enabled', $event)" />
      </div>
    </section>

    <!-- Cuidarme -->
    <section aria-labelledby="h-vis-care">
      <h3 id="h-vis-care" :class="group">{{ t('Self-care', 'Cuidarme') }}</h3>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('«Self-care» tab', 'Pestaña «Cuidarme»') }} <UiInfoTip :text="t('What the patient does at home: today, their streak and what you sent them. Off, neither the tab nor anything below shows.', 'Lo que el paciente hace en casa: lo de hoy, su racha y lo que le has mandado. Apagada, no sale la pestaña ni nada de lo de abajo.')" /></span></div>
        <UiSwitch tone="ink" :model-value="on('care')" :aria-label="t('Self-care tab', 'Pestaña Cuidarme')" data-cy="app-feature-care" @update:model-value="setFeature('care', $event)" />
      </div>
      <div v-for="r in careRows" :key="r.key" :class="row">
        <div :class="[labelCol, 'pl-5', on('care') ? '' : 'text-ink-faint']"><span class="flex items-center gap-1">{{ r.label }} <UiInfoTip v-if="r.tip" :text="r.tip" /></span></div>
        <UiSwitch tone="ink" :model-value="on('care') && on(r.key)" :disabled="!on('care')" :aria-label="r.label" :data-cy="`app-feature-${r.key}`" @update:model-value="setFeature(r.key, $event)" />
      </div>
    </section>

    <!-- Su progreso -->
    <section aria-labelledby="h-vis-progress">
      <h3 id="h-vis-progress" :class="group">{{ t('Their progress', 'Su progreso') }}</h3>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('See their care plan', 'Ver su plan de cuidado') }} <UiInfoTip :text="t('How many visits they have left and how often, as you set it on their record.', 'Cuántas visitas le quedan y cada cuánto, como lo pones en su ficha.')" /></span></div>
        <UiSwitch tone="ink" :model-value="on('care_plan')" :aria-label="t('See their care plan', 'Ver su plan de cuidado')" data-cy="app-feature-care_plan" @update:model-value="setFeature('care_plan', $event)" />
      </div>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('See their posture', 'Ver su postura') }} <UiInfoTip :text="t('Only the posture assessments you share with them.', 'Solo las valoraciones de postura que compartes con él.')" /></span></div>
        <UiSwitch tone="ink" :model-value="on('posture')" :aria-label="t('See their posture', 'Ver su postura')" data-cy="app-feature-posture" @update:model-value="setFeature('posture', $event)" />
      </div>
    </section>

    <!-- Documentos -->
    <section aria-labelledby="h-vis-docs">
      <h3 id="h-vis-docs" :class="group">{{ t('Documents', 'Documentos') }}</h3>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('See their documents', 'Ver sus documentos') }} <UiInfoTip :text="t('Only the ones you mark as visible to the patient on their record.', 'Solo los que marcas como visibles para el paciente en su ficha.')" /></span></div>
        <UiSwitch tone="ink" :model-value="on('documents')" :aria-label="t('See their documents', 'Ver sus documentos')" data-cy="app-feature-documents" @update:model-value="setFeature('documents', $event)" />
      </div>
    </section>

    <!-- Familia -->
    <section aria-labelledby="h-vis-family">
      <h3 id="h-vis-family" :class="group">{{ t('Family', 'Familia') }}</h3>
      <div :class="row">
        <div :class="labelCol"><span class="flex items-center gap-1">{{ t('Manage their family', 'Llevar la cuenta de su familia') }} <UiInfoTip :text="t('Book and see the visits of the family members you link on their record (Family › «Access in the app»). Under-16s are linked to their parent on their own.', 'Pedir y ver citas de los familiares que enlazas en su ficha (Familia › «Acceso en la app»). Los menores de 16 se enlazan solos a su padre o madre.')" /></span></div>
        <UiSwitch tone="ink" :model-value="on('family')" :aria-label="t('Manage their family', 'Llevar la cuenta de su familia')" data-cy="app-feature-family" @update:model-value="setFeature('family', $event)" />
      </div>
    </section>

    <!-- Contacto -->
    <section aria-labelledby="h-vis-contact">
      <h3 id="h-vis-contact" :class="group">{{ t('Contact', 'Contacto') }}</h3>
      <div :class="row">
        <div :class="labelCol">{{ t('Write to you by message', 'Escribirte por mensajes') }}</div>
        <UiSwitch tone="ink" :model-value="on('messages')" :aria-label="t('Write to you by message', 'Escribirte por mensajes')" data-cy="app-feature-messages" @update:model-value="setFeature('messages', $event)" />
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { carePlanCadenceLabel } from '../../utils/carePlanCadence'
import { maintenancePreset } from '../../utils/planRenewal'
import { formatEur } from '../../utils/billing'

// "Revisión": the patient's care plan is ending (utils/planRenewal.ts), so
// the visit carries the review -- in one place, how it went (pain at the start
// and now, visits attended and missed, the report) and what comes next: keep
// coming, or discharge. On the staff app's visit screen; renders nothing when
// the plan is not ending. What each choice does -- maintenance prefilled, the
// membership, the bono, the habits pack, Recalls on discharge -- is
// usePlanRenewal's, which the visit's window (CalendarCheckoutDialog, "Qué
// sigue") shares.
//
// Shared by web and app, so the account and the permissions come in as props.
const props = defineProps<{ patientId: string; accountId: string; teamMemberId: string | null; editable: boolean; canSellBono: boolean; reportTo?: string | null }>()
const emit = defineEmits<{ renewed: [] }>()
const t = useT()

const r = usePlanRenewal({
  patientId: () => props.patientId,
  accountId: () => props.accountId,
  teamMemberId: () => props.teamMemberId,
  editable: () => props.editable,
  canSellBono: () => props.canSellBono,
})
const {
  plan,
  done,
  missed,
  pain,
  packages,
  config,
  membership,
  activeMembershipId,
  habitArticles,
  kind,
  shape,
  name,
  startOn,
  packageId,
  installments,
  withMembership,
  withHabits,
  packageOptions,
  busy,
  error,
  finished,
  loaded,
  due,
  remaining,
  choose,
  previous,
  onPrevious,
  onMaintenance,
  usePrevious,
  useMaintenance,
  describeDischarge,
  membershipPeriod,
  offerMembership,
  membershipChosen,
  offerHabits,
  newHabits,
} = r
watch(() => props.patientId, () => r.load(), { immediate: true })

async function renew(withBono: boolean) {
  if (await r.renew(withBono)) emit('renewed')
}
const field = 'h-9 rounded-ctl border border-line-control bg-surface px-2.5 text-[13px] text-ink-900'
</script>

<template>
  <section v-if="loaded && plan && (due || finished)" class="rounded-card border border-warning-border bg-warning-bg2 p-4" data-cy="plan-renewal">
    <div class="flex flex-wrap items-center gap-2">
      <span class="inline-flex h-6 items-center rounded-pill bg-warning-bg px-2.5 text-[12px] font-normal text-warning-text">{{ t('Review', 'Revisión') }}</span>
      <h2 class="text-[14.5px] font-semibold text-ink-900">
        {{ remaining === 0 ? t(`${plan.name} is complete: what comes next?`, `${plan.name} ha terminado: ¿qué sigue?`) : t(`${plan.name} ends in ${remaining} ${remaining === 1 ? 'visit' : 'visits'}: what comes next?`, `${plan.name} termina en ${remaining} ${remaining === 1 ? 'visita' : 'visitas'}: ¿qué sigue?`) }}
      </h2>
    </div>

    <p v-if="finished" class="mt-3 text-[13.5px] font-normal text-success-text" role="status" data-cy="plan-renewal-done">{{ finished }}</p>
    <template v-else>
      <div class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div class="rounded-ctl border border-line bg-surface p-2.5"><p class="text-[11px] font-medium uppercase tracking-[.04em] text-ink-muted">{{ t('Pain', 'Dolor') }}</p><p class="mt-0.5 tabular-nums text-[18px] font-semibold text-ink-900" data-cy="plan-renewal-pain">{{ pain.first !== null && pain.latest !== null ? `${pain.first} → ${pain.latest}` : '—' }}</p></div>
        <div class="rounded-ctl border border-line bg-surface p-2.5"><p class="text-[11px] font-medium uppercase tracking-[.04em] text-ink-muted">{{ t('Visits', 'Visitas') }}</p><p class="mt-0.5 tabular-nums text-[18px] font-semibold text-ink-900" data-cy="plan-renewal-visits">{{ done }}/{{ plan.total_visits ?? '∞' }}</p></div>
        <div class="rounded-ctl border border-line bg-surface p-2.5"><p class="text-[11px] font-medium uppercase tracking-[.04em] text-ink-muted">{{ t('Missed', 'Perdidas') }}</p><p class="mt-0.5 tabular-nums text-[18px] font-semibold text-ink-900">{{ missed }}</p></div>
        <div class="flex items-center rounded-ctl border border-line bg-surface p-2.5">
          <NuxtLink v-if="reportTo" :to="reportTo" class="text-[12.5px] font-normal text-brand-text" data-cy="plan-renewal-report">{{ t('Progress report', 'Informe de revisión') }} →</NuxtLink>
        </div>
      </div>

      <template v-if="editable">
        <p class="mt-4 text-[11px] font-medium uppercase tracking-[.04em] text-ink-muted">{{ t('Next', 'Propuesta') }}</p>
        <div class="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_200px]" role="radiogroup" :aria-label="t('What comes next', 'Qué sigue')">
          <div class="flex flex-col gap-2.5 rounded-ctl border bg-surface p-3" :class="kind === 'continue' ? 'border-brand ring-2 ring-brand/20' : 'border-line-control'">
            <button type="button" role="radio" :aria-checked="kind === 'continue'" class="flex flex-col items-start gap-0.5 text-left" data-cy="plan-renewal-continue" @click="choose('continue')">
              <span class="text-[13.5px] font-normal text-ink-900">{{ t('Keep coming', 'Seguir viniendo') }}</span>
              <span v-if="kind !== 'continue'" class="text-[12px] text-ink-muted">{{ carePlanCadenceLabel(maintenancePreset(config), t) }} · {{ config.total_visits === null ? t('no end', 'sin fin') : t(`${config.total_visits} visits`, `${config.total_visits} visitas`) }}</span>
            </button>
            <template v-if="kind === 'continue'">
              <AppointmentsPlanShapeFields v-model="shape" cy-prefix="plan-renewal" />
              <p class="text-[12px] text-ink-muted" data-cy="plan-renewal-previous">
                <template v-if="onMaintenance && !onPrevious && previous">
                  {{ t("Filled in with the clinic's maintenance. Until now:", 'Rellenado con el mantenimiento de la clínica. Hasta ahora venía') }} {{ carePlanCadenceLabel(previous, t) }}:
                  <button type="button" class="font-normal text-brand-text hover:underline" data-cy="plan-renewal-use-previous" @click="usePrevious">{{ t('go back to that', 'volver a eso') }}</button>
                </template>
                <template v-else-if="!onMaintenance">
                  <button type="button" class="font-normal text-brand-text hover:underline" data-cy="plan-renewal-use-maintenance" @click="useMaintenance">{{ t("Use the clinic's maintenance", 'Usar el mantenimiento de la clínica') }}</button>
                  · {{ carePlanCadenceLabel(maintenancePreset(config), t) }}
                </template>
              </p>
            </template>
          </div>
          <button
            type="button"
            role="radio"
            :aria-checked="kind === 'discharge'"
            class="flex flex-col items-start gap-0.5 rounded-ctl border bg-surface p-3 text-left"
            :class="kind === 'discharge' ? 'border-brand ring-2 ring-brand/20' : 'border-line-control'"
            data-cy="plan-renewal-discharge"
            @click="choose('discharge')"
          >
            <span class="text-[13.5px] font-normal text-ink-900">{{ t('Discharge', 'Alta') }}</span>
            <span class="text-[12px] text-ink-muted">{{ describeDischarge }}</span>
          </button>
        </div>

        <label v-if="offerMembership && membership" class="mt-2 flex items-start gap-2.5 rounded-ctl border border-line bg-surface p-3 text-[13.5px] text-ink-900">
          <input v-model="withMembership" type="checkbox" class="mt-0.5 h-4 w-4 accent-brand" data-cy="plan-renewal-membership" />
          <span>
            <strong>{{ membership.name }}</strong> · {{ formatEur(membership.price_cents) }}{{ membershipPeriod }}
            <span class="block text-[12px] text-ink-muted">{{ activeMembershipId ? t('They already have it: the plan is paid by it.', 'Ya la tiene: el plan se paga con ella.') : t("The clinic's membership. Collected as usual, in Money.", 'La membresía de la clínica. Se cobra como siempre, en Dinero.') }}</span>
          </span>
        </label>

        <div v-if="offerHabits" class="mt-2 rounded-ctl border border-brand/40 bg-brand-tint p-3" data-cy="plan-renewal-habits">
          <label v-if="newHabits.length" class="flex items-start gap-2.5 text-[13.5px] text-ink-900">
            <input v-model="withHabits" type="checkbox" class="mt-0.5 h-4 w-4 accent-brand" data-cy="plan-renewal-habits-send" />
            <span>
              <strong>{{ t('Send the habits pack', 'Enviar el paquete de hábitos') }}</strong> · {{ t(`${newHabits.length} ${newHabits.length === 1 ? 'reading' : 'readings'}`, `${newHabits.length} ${newHabits.length === 1 ? 'lectura' : 'lecturas'}`) }}
              <span class="block text-[12px] text-ink-muted">{{ t('To their app, with a notification; without the app, by email or as a link.', 'A su app, con un aviso; sin app, por email o con un enlace.') }}</span>
            </span>
          </label>
          <p v-else class="text-[13px] text-ink-muted">{{ t('They already have every reading in the habits pack.', 'Ya tiene todas las lecturas del paquete de hábitos.') }}</p>
          <ul class="ml-[26px] mt-2 flex flex-col gap-1 text-[12.5px] text-ink-700">
            <li v-for="a in habitArticles" :key="a.id" :class="a.had ? 'text-ink-muted' : ''" data-cy="plan-renewal-habit">
              {{ a.title }}<span class="text-ink-muted"> · {{ a.had ? t('already has it, not sent again', 'ya la tiene, no se repite') : a.video_url ? t('video', 'vídeo') : t('reading', 'lectura') }}</span>
            </li>
          </ul>
        </div>

        <div v-if="kind === 'continue'" class="mt-3 flex flex-wrap items-end gap-3">
          <label class="flex flex-col gap-1 text-[12px] text-ink-muted">{{ t('Plan name', 'Nombre del plan') }}<input v-model="name" :class="field" class="w-52" data-cy="plan-renewal-name" /></label>
          <label class="flex flex-col gap-1 text-[12px] text-ink-muted">{{ t('Starts', 'Empieza') }}<input v-model="startOn" type="date" :class="field" data-cy="plan-renewal-start" /></label>
          <label v-if="canSellBono && packages.length && !membershipChosen" class="flex flex-col gap-1 text-[12px] text-ink-muted">{{ t('Bono', 'Bono') }}
            <select v-model="packageId" :class="field" class="w-56" data-cy="plan-renewal-bono">
              <option value="">{{ t('None', 'Ninguno') }}</option>
              <option v-for="p in packages" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
          </label>
          <label v-if="canSellBono && packageId && !membershipChosen && packageOptions.length" class="flex flex-col gap-1 text-[12px] text-ink-muted">{{ t('Paid', 'Forma de pago') }}
            <select v-model.number="installments" :class="field" class="w-56" data-cy="plan-renewal-bono-installments">
              <option :value="1">{{ t(`At once · ${formatEur(packages.find((x) => x.id === packageId)?.price_cents ?? 0)}`, `En un pago · ${formatEur(packages.find((x) => x.id === packageId)?.price_cents ?? 0)}`) }}</option>
              <option v-for="o in packageOptions" :key="o.installments" :value="o.installments">{{ t(`${o.installments} plazos of ${formatEur(o.installmentCents)}`, `${o.installments} plazos de ${formatEur(o.installmentCents)}`) }}</option>
            </select>
          </label>
        </div>

        <p v-if="error" role="alert" class="mt-2 text-[12.5px] text-danger-text">{{ error }}</p>
        <div class="mt-3 flex flex-wrap justify-end gap-2">
          <template v-if="kind === 'discharge'">
            <UiBtn variant="primary" size="sm" :disabled="busy" data-cy="plan-renewal-confirm-discharge" @click="renew(false)">{{ t('Discharge', 'Dar el alta') }}</UiBtn>
          </template>
          <template v-else>
            <UiBtn :variant="canSellBono && packageId && !membershipChosen ? 'secondary' : 'primary'" size="sm" :disabled="busy" data-cy="plan-renewal-create" @click="renew(false)">{{ canSellBono && packageId && !membershipChosen ? t('Just create the plan', 'Solo crear el plan') : t('Create the plan', 'Crear el plan') }}</UiBtn>
            <UiBtn v-if="canSellBono && packageId && !membershipChosen" variant="primary" size="sm" :disabled="busy" data-cy="plan-renewal-create-bono" @click="renew(true)">{{ t('Create plan and add the bono', 'Crear plan y añadir bono') }}</UiBtn>
          </template>
        </div>
        <p v-if="kind === 'continue' && packageId && !membershipChosen" class="mt-1.5 text-right text-[12px] text-ink-muted">{{ t('The bono is owed in full; the desk takes the money in Money, with its factura.', 'El bono queda pendiente; recepción lo cobra en Dinero, con su factura.') }}</p>
      </template>
    </template>
  </section>
</template>

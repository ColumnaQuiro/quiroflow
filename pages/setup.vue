<script setup lang="ts">
import type { SetupGroup, SetupStep } from '~/composables/useSetupChecklist'

// Puesta en marcha: the whole list of what a new clinic sets up, for its
// owner. The dashboard's «Para empezar» gets a clinic to its first booked
// visit; this is the rest of what it takes to stop thinking about the
// software -- the migration, WhatsApp (without which no reminder goes out),
// the team, invoicing, the plan. See useSetupChecklist for how each step is
// read.
//
// «Lujo y simplicidad» (canvas XAQ97N63…, 12 Dec 2026): white, hairlines,
// ink. A done step is a filled ink circle and a struck-through grey title;
// an open one a hairline circle with its number. Only the step to do now
// carries a button in the brand colour; every other action is a text link.

const t = useT()
const store = useAccountStore()
const checklist = useSetupChecklist()
const { loaded, failed, steps, settledCount, total, complete, currentKey, hoursReview } = checklist

onMounted(() => checklist.load())

const groups = computed(() => {
  const labels: Record<SetupGroup, string> = {
    clinic: t('The clinic', 'La clínica'),
    patients: t('Patients', 'Pacientes'),
    messages: t('Messages and bookings', 'Mensajes y reservas'),
    billing: t('Charges and invoices', 'Cobros y facturas'),
    account: t('Your account', 'Tu cuenta'),
    last: t('And finally', 'Y por último'),
  }
  const order: SetupGroup[] = ['clinic', 'patients', 'messages', 'billing', 'account', 'last']
  return order
    .map((g) => ({ key: g, label: labels[g], steps: steps.value.filter((s) => s.group === g) }))
    .filter((g) => g.steps.length > 0)
})

const number = (s: SetupStep) => steps.value.indexOf(s) + 1
const percent = computed(() => (total.value ? Math.round((settledCount.value / total.value) * 100) : 0))

function state(s: SetupStep): 'done' | 'skipped' | 'open' {
  if (s.done) return 'done'
  if (checklist.isSkipped(s)) return 'skipped'
  return 'open'
}

const textLink = 'whitespace-nowrap text-[14px] underline decoration-line-controlHover underline-offset-[3px] hover:decoration-current'
</script>

<template>
  <div class="flex h-full flex-col">
    <div class="flex-1 overflow-y-auto bg-surface px-4 pb-14 pt-6 sm:px-10 sm:pt-7" data-cy="setup" :data-ready="loaded ? 'true' : undefined">
      <div class="max-w-[880px]">
        <p class="text-[14px] text-ink-muted">
          <NuxtLink to="/dashboard" class="underline decoration-line-controlHover underline-offset-[3px] hover:text-ink-900">{{ t('Dashboard', 'Panel') }}</NuxtLink>
          <span class="px-1" aria-hidden="true">›</span>
          {{ t('Getting set up', 'Puesta en marcha') }}
        </p>
        <div class="mt-3.5 flex items-baseline justify-between gap-3">
          <h1 class="text-[24px] font-semibold tracking-[-0.02em] text-ink-900">{{ t('Getting set up', 'Puesta en marcha') }}</h1>
          <p v-if="store.isOwner && loaded && !failed" class="shrink-0 text-[14px] tabular-nums text-ink-muted" data-cy="setup-count">
            {{ t(`${settledCount} of ${total} done`, `${settledCount} de ${total} hechos`) }}
          </p>
        </div>

        <template v-if="!store.isOwner">
          <UiEmptyState class="mt-8" :title="t('Only the owner sets up the clinic', 'Solo el propietario configura la clínica')" />
        </template>

        <template v-else-if="!loaded">
          <UiSkeleton class="mt-4 h-[2px] w-full" />
          <UiSkeleton class="mt-8 h-[320px] w-full" />
        </template>

        <p v-else-if="failed" class="mt-6 text-[14px] text-ink-muted" data-cy="setup-failed">
          {{ t('The list could not be loaded. Reload the page to try again.', 'No se ha podido cargar la lista. Recarga la página para intentarlo de nuevo.') }}
        </p>

        <template v-else>
          <div
            class="mt-3.5 h-[2px] overflow-hidden rounded-[1px] bg-line-row"
            role="progressbar"
            :aria-valuenow="settledCount"
            aria-valuemin="0"
            :aria-valuemax="total"
            :aria-label="t('Setup progress', 'Progreso de la puesta en marcha')"
          >
            <div class="h-full rounded-[1px] bg-ink-900 transition-[width]" :style="{ width: `${percent}%` }" />
          </div>
          <p class="mt-3 text-[14px] leading-[1.5] text-ink-muted">
            {{
              complete
                ? t('Your clinic is ready. Everything here ticks itself off, and stays that way.', 'Tu clínica está lista. Todo lo de aquí se marca solo, y así se queda.')
                : t(
                    'What QuiroFlow needs to run on its own. Each step ticks itself off as soon as you do it, from here or from anywhere.',
                    'Lo que necesita QuiroFlow para funcionar solo. Cada paso se marca en cuanto lo haces, desde aquí o desde donde sea.',
                  )
            }}
          </p>

          <section v-for="group in groups" :key="group.key" class="mt-8" :aria-labelledby="`setup-group-${group.key}`">
            <h2 :id="`setup-group-${group.key}`" class="text-[15px] font-semibold text-ink-900">{{ group.label }}</h2>
            <ul class="mt-1.5 border-b border-line-row">
              <li
                v-for="step in group.steps"
                :key="step.key"
                class="flex min-h-[56px] flex-wrap items-center gap-x-3.5 gap-y-2 border-t border-line-row py-3 sm:flex-nowrap"
                :data-cy="`setup-${step.key}`"
                :data-state="state(step)"
                :aria-current="step.key === currentKey ? 'step' : undefined"
              >
                <!-- Done: a filled ink circle with a check. Open or skipped: a
                     hairline circle with the step's number, in ink for the
                     one to do now. -->
                <span v-if="state(step) === 'done'" class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink-900 text-surface">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                  <span class="sr-only">{{ t('Done', 'Hecho') }}</span>
                </span>
                <span
                  v-else
                  class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-[1.5px] text-[12.5px] tabular-nums"
                  :class="step.key === currentKey ? 'border-ink-900 font-semibold text-ink-900' : 'border-line-control text-ink-muted'"
                >
                  <span aria-hidden="true">{{ number(step) }}</span>
                  <span class="sr-only">{{ state(step) === 'skipped' ? t('Skipped', 'Saltado') : t('To do', 'Pendiente') }}</span>
                </span>

                <span class="min-w-0 flex-1">
                  <span
                    class="block text-[14.5px]"
                    :class="
                      state(step) === 'done'
                        ? 'text-ink-muted line-through decoration-line-controlHover'
                        : state(step) === 'skipped'
                          ? 'text-ink-muted'
                          : step.key === currentKey
                            ? 'font-medium text-ink-900'
                            : 'text-ink-900'
                    "
                  >
                    {{ step.title }}<span v-if="step.optional && state(step) === 'open'" class="pl-2 font-normal text-ink-muted2">{{ t('Optional', 'Opcional') }}</span>
                  </span>
                  <span v-if="state(step) === 'open'" class="mt-0.5 block text-[13px] leading-[1.5] text-ink-muted">{{ step.body }}</span>
                  <span v-else-if="state(step) === 'done' && step.doneBody" class="mt-0.5 block text-[13px] leading-[1.5] text-ink-muted">{{ step.doneBody }}</span>
                  <span v-else-if="state(step) === 'skipped'" class="mt-0.5 block text-[13px] leading-[1.5] text-ink-muted">
                    {{ t('Not now. It stays here for when you need it.', 'Ahora no. Sigue aquí para cuando lo necesites.') }}
                  </span>
                </span>

                <span
                  v-if="state(step) !== 'done' || step.doneAction"
                  class="flex w-full flex-wrap items-center gap-x-4 gap-y-1.5 pl-[38px] sm:w-auto sm:shrink-0 sm:flex-nowrap sm:pl-0"
                >
                  <template v-if="state(step) === 'open'">
                    <NuxtLink v-if="step.alternative" :to="step.alternative.to" :class="textLink" class="text-ink-muted">{{ step.alternative.label }}</NuxtLink>
                    <button
                      v-if="step.key === 'hours' && hoursReview"
                      type="button"
                      :class="textLink"
                      class="text-ink-muted"
                      data-cy="setup-hours-confirm"
                      @click="checklist.confirmHours()"
                    >
                      {{ t('That’s fine', 'Está bien así') }}
                    </button>
                    <button
                      v-if="step.skippable"
                      type="button"
                      :class="textLink"
                      class="text-ink-muted"
                      :data-cy="`setup-${step.key}-skip`"
                      @click="checklist.skip(step.key)"
                    >
                      {{ t('Not now', 'Ahora no') }}
                    </button>
                    <NuxtLink
                      v-if="step.action && step.key === currentKey"
                      :to="step.action.to"
                      class="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-ctl bg-brand px-3.5 text-[14px] font-medium text-brand-on hover:bg-brand-hover touch:h-11"
                    >
                      {{ step.action.label }}
                    </NuxtLink>
                    <NuxtLink v-else-if="step.action" :to="step.action.to" :class="textLink" class="text-ink-900">{{ step.action.label }}</NuxtLink>
                  </template>
                  <button
                    v-else-if="state(step) === 'skipped'"
                    type="button"
                    :class="textLink"
                    class="text-ink-muted"
                    :data-cy="`setup-${step.key}-unskip`"
                    @click="checklist.unskip(step.key)"
                  >
                    {{ t('Undo', 'Deshacer') }}
                  </button>
                  <NuxtLink v-else-if="step.doneAction" :to="step.doneAction.to" :class="textLink" class="text-ink-900">{{ step.doneAction.label }}</NuxtLink>
                </span>
              </li>
            </ul>
          </section>
        </template>
      </div>
    </div>
  </div>
</template>

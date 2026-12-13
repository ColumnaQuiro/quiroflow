<script setup lang="ts">
// «Para empezar»: the way from "account created" to "first visit booked",
// shown on the dashboard to the owner who just signed up, with one line under
// it pointing at the whole of Puesta en marcha (/setup).
//
// Four rows, each read from the clinic's own data through useSetupChecklist
// (one setup_checklist() request, shared with /setup), so doing a step any
// other way -- the Settings menu, an import -- ticks it just the same:
//
//   1. the clinic, its hours and its team: what onboarding already did, done
//      once the hours step and the team step of /setup are done or skipped;
//   2. what you offer (or an import, which brings it);
//   3. WhatsApp, without which no confirmation or reminder goes out;
//   4. the first visit.
//
// The row to do now is the first one still open: its circle and title in ink
// and its action the screen's one brand button. «Lujo y simplicidad» (canvas
// XAQ97N63…, 12 Dec 2026): white, hairlines, no badges.
//
// Once all four are done the card goes, and only the Puesta en marcha line
// stays while anything there is still open. An established clinic, which
// booked its first visit long ago, never sees the card at all: it appears
// only while there is no visit yet, or in a browser that already saw it open.
// «Ocultar» hides both the card and the line.

const store = useAccountStore()
const t = useT()
const checklist = useSetupChecklist()
const { loaded, failed, facts, steps, settledCount, total, complete: setupComplete, hoursDone, hoursReview } = checklist

const ready = ref(false)
const dismissed = ref(false)
const lineHidden = ref(false)
const sawOpen = ref(false)
// What onboarding's Import step answered: a source key, 'none', or nothing.
const importChoice = ref<string | null>(null)

// localStorage can throw (private windows, blocked site data). Losing it only
// means the card comes back, so failures are swallowed rather than surfaced.
const storageKey = (what: string) => `first-steps-${what}:${store.accountId}`
const lineKey = () => `setup-progress-hidden:${store.accountId}`
function read(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function write(key: string) {
  try {
    localStorage.setItem(key, '1')
  } catch {
    // ignore
  }
}

onMounted(async () => {
  dismissed.value = read(storageKey('dismissed')) === '1'
  sawOpen.value = read(storageKey('seen')) === '1'
  lineHidden.value = read(lineKey()) === '1'
  importChoice.value = read(storageKey('import'))
  // Nothing left to show: not worth the request.
  if (dismissed.value && lineHidden.value) {
    ready.value = true
    return
  }
  await checklist.load()
  ready.value = true
  // A list that is complete stays complete: stop asking on every visit.
  if (!failed.value && setupComplete.value) hideLine()
})

interface Row {
  key: 'clinic' | 'type' | 'whatsapp' | 'visit'
  done: boolean
  title: string
  body: string
  action?: { label: string; to: string }
  /** Quieter links shown before the action. */
  links: { label: string; to?: string; onClick?: () => void; cy: string }[]
}

const teamSettled = computed(() => {
  const team = steps.value.find((s) => s.key === 'team')
  return !!team && checklist.isSettled(team)
})

// Row 1 stands for two steps of /setup and offers whichever is still open:
// the hours first (to set, or to review when onboarding filled them in), then
// the team.
const clinicRow = computed<Row>(() => {
  const base = {
    key: 'clinic' as const,
    done: hoursDone.value && teamSettled.value,
    title: t('Your clinic, its hours and your team', 'Tu clínica, su horario y tu equipo'),
  }
  if (base.done) return { ...base, body: t('Done when you signed up.', 'Hecho al darte de alta.'), links: [] }
  if (!hoursDone.value) {
    const hours = steps.value.find((s) => s.key === 'hours')!
    return {
      ...base,
      body: hours.body,
      action: hours.action,
      links: hoursReview.value ? [{ label: t('That’s fine', 'Está bien así'), onClick: checklist.confirmHours, cy: 'first-steps-clinic-confirm' }] : [],
    }
  }
  const team = steps.value.find((s) => s.key === 'team')!
  return {
    ...base,
    body: team.body,
    action: team.action,
    links: [{ label: t('Not now', 'Ahora no'), onClick: () => checklist.skip('team'), cy: 'first-steps-clinic-skip' }],
  }
})

const rows = computed<Row[]>(() => [
  clinicRow.value,
  {
    key: 'type',
    done: facts.services,
    title: t('Add what you offer', 'Añade lo que ofreces'),
    body: t(
      'Each type of visit with its length and price. The calendar and online booking need it.',
      'Cada tipo de visita con su duración y su precio. La agenda y la reserva online lo necesitan.',
    ),
    action: { label: t('Add a type', 'Añadir tipo'), to: '/settings/appointment-types?new=1' },
    links: [
      {
        label: t('Import from other software', 'Importar de otro programa'),
        // The source onboarding's Import step named, if any; the import page
        // ignores one it does not know.
        to: `/settings/import${importChoice.value && importChoice.value !== 'none' ? `?source=${encodeURIComponent(importChoice.value)}` : ''}`,
        cy: 'first-steps-type-import',
      },
    ],
  },
  {
    key: 'whatsapp',
    done: facts.whatsapp,
    title: t('Connect WhatsApp', 'Conecta WhatsApp'),
    body: t('Without it, no confirmation or reminder goes out.', 'Sin él no sale ninguna confirmación ni ningún recordatorio.'),
    action: { label: t('Connect', 'Conectar'), to: '/settings/integrations' },
    links: [],
  },
  {
    key: 'visit',
    done: facts.firstVisit,
    title: t('Book your first visit', 'Reserva tu primera visita'),
    body: t('Pick a slot in the calendar; the reminder goes out on its own.', 'Elige un hueco en la agenda; el recordatorio sale solo.'),
    action: {
      label: t('Open the calendar', 'Abrir la agenda'),
      to: facts.latestPatientId ? `/calendar?patient=${facts.latestPatientId}` : '/calendar',
    },
    links: [],
  },
])

const doneRows = computed(() => rows.value.filter((r) => r.done).length)
const complete = computed(() => doneRows.value === rows.value.length)
const currentKey = computed(() => rows.value.find((r) => !r.done)?.key ?? null)

const cardVisible = computed(
  () => store.isOwner && loaded.value && !failed.value && !dismissed.value && !complete.value && (sawOpen.value || !facts.firstVisit),
)
const lineVisible = computed(() => store.isOwner && loaded.value && !failed.value && !cardVisible.value && !lineHidden.value && !setupComplete.value)

watch(cardVisible, (open) => {
  if (open && !sawOpen.value) {
    sawOpen.value = true
    write(storageKey('seen'))
  }
})

function hideLine() {
  lineHidden.value = true
  write(lineKey())
}
function dismiss() {
  dismissed.value = true
  write(storageKey('dismissed'))
  hideLine()
}

const textLink = 'whitespace-nowrap text-[14px] underline decoration-line-controlHover underline-offset-[3px] hover:decoration-current'
</script>

<template>
  <!-- data-ready lets a spec tell "checked and hidden" from "not checked yet". -->
  <div data-cy="first-steps-root" :data-ready="ready ? 'true' : undefined">
    <section v-if="cardVisible" class="mb-3 max-w-[880px]" data-cy="first-steps" aria-labelledby="first-steps-heading">
      <div class="flex items-baseline justify-between gap-3">
        <h2 id="first-steps-heading" class="text-[16px] font-semibold text-ink-900">
          {{ t('Getting started', 'Para empezar') }}
          <span class="pl-1.5 font-normal tabular-nums text-ink-muted">{{ t(`${doneRows} of 4`, `${doneRows} de 4`) }}</span>
        </h2>
        <button type="button" class="h-[30px] shrink-0 text-[13.5px] text-ink-muted hover:text-ink-900 touch:h-10" data-cy="first-steps-dismiss" @click="dismiss">
          {{ t('Hide', 'Ocultar') }}
        </button>
      </div>

      <ol class="mt-2 border-b border-line-row">
        <li
          v-for="(row, i) in rows"
          :key="row.key"
          class="flex min-h-[56px] flex-wrap items-center gap-x-3.5 gap-y-2 border-t border-line-row py-3 sm:flex-nowrap"
          :data-cy="`first-steps-${row.key}`"
          :data-done="row.done ? 'true' : 'false'"
          :aria-current="row.key === currentKey ? 'step' : undefined"
        >
          <span v-if="row.done" class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink-900 text-surface">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            <span class="sr-only">{{ t('Done', 'Hecho') }}</span>
          </span>
          <span
            v-else
            class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-[1.5px] text-[12.5px] tabular-nums"
            :class="row.key === currentKey ? 'border-ink-900 font-semibold text-ink-900' : 'border-line-control text-ink-muted'"
          >
            <span aria-hidden="true">{{ i + 1 }}</span>
            <span class="sr-only">{{ t('To do', 'Pendiente') }}</span>
          </span>

          <span class="min-w-0 flex-1">
            <span
              class="block text-[14.5px]"
              :class="row.done ? 'text-ink-muted line-through decoration-line-controlHover' : row.key === currentKey ? 'font-medium text-ink-900' : 'text-ink-900'"
            >
              {{ row.title }}
            </span>
            <span v-if="!row.done || row.key === 'clinic'" class="mt-0.5 block text-[13px] leading-[1.5] text-ink-muted">{{ row.body }}</span>
          </span>

          <span v-if="!row.done" class="flex w-full flex-wrap items-center gap-x-4 gap-y-1.5 pl-[38px] sm:w-auto sm:shrink-0 sm:flex-nowrap sm:pl-0">
            <template v-for="link in row.links" :key="link.cy">
              <NuxtLink v-if="link.to" :to="link.to" :class="textLink" class="text-ink-muted" :data-cy="link.cy">{{ link.label }}</NuxtLink>
              <button v-else type="button" :class="textLink" class="text-ink-muted" :data-cy="link.cy" @click="link.onClick?.()">{{ link.label }}</button>
            </template>
            <template v-if="row.action">
              <NuxtLink
                v-if="row.key === currentKey"
                :to="row.action.to"
                class="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-ctl bg-brand px-3.5 text-[14px] font-medium text-brand-on hover:bg-brand-hover touch:h-11"
              >
                {{ row.action.label }}
              </NuxtLink>
              <NuxtLink v-else :to="row.action.to" :class="textLink" class="text-ink-900">{{ row.action.label }}</NuxtLink>
            </template>
          </span>
        </li>
      </ol>

      <p class="mt-3 text-[13px] leading-[1.5] text-ink-muted" data-cy="setup-progress">
        {{ t(`Getting set up: ${settledCount} of ${total}`, `Puesta en marcha: ${settledCount} de ${total}`) }}
        <span class="px-1" aria-hidden="true">·</span>
        <NuxtLink to="/setup" class="text-ink-900 underline decoration-line-controlHover underline-offset-[3px] hover:decoration-current" data-cy="setup-progress-open">
          {{ t('See all the steps', 'Ver todos los pasos') }}
        </NuxtLink>
      </p>
    </section>

    <!-- The four are done (or the card was never for this clinic): what is
         left of Puesta en marcha, in one line. -->
    <p v-else-if="lineVisible" class="mb-3 flex max-w-[880px] flex-wrap items-baseline gap-x-1 text-[13px] leading-[1.5] text-ink-muted" data-cy="setup-progress">
      <span>{{ t(`Getting set up: ${settledCount} of ${total}`, `Puesta en marcha: ${settledCount} de ${total}`) }}</span>
      <span class="px-1" aria-hidden="true">·</span>
      <NuxtLink to="/setup" class="text-ink-900 underline decoration-line-controlHover underline-offset-[3px] hover:decoration-current" data-cy="setup-progress-open">
        {{ t('See all the steps', 'Ver todos los pasos') }}
      </NuxtLink>
      <button type="button" class="ml-3 text-[13px] text-ink-muted hover:text-ink-900 touch:h-10" data-cy="setup-progress-hide" @click="hideLine">
        {{ t('Hide', 'Ocultar') }}
      </button>
    </p>
  </div>
</template>

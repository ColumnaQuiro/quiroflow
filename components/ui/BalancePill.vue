<script setup lang="ts">
import { formatMoney } from '~/utils/money'
// The one prominent figure shown near a patient's name, for the front desk:
// what this patient can draw on right now.
//
// It has been several things. It began as the balance, became credit only,
// then credit plus the euro value of unused bono sessions, then the balance
// again after the re-migration -- on the reasoning that prepaid bono money
// sits in the balance and each visit draws it down, so one number said it all.
//
// That reasoning does not survive contact with the data. The balance is
// arithmetic over every charge and payment a patient has ever had, so it
// carries three years of imported PracticeHub history with it, and for 139 of
// the 217 patients showing a positive one it disagrees with what they can
// actually use -- one patient read "281.00 credit" beside an Available of
// 120. Worse, it said "credit", which is the one thing this figure is not:
// bono money is already committed to the sessions it bought, and the loose
// credit a patient can direct at an invoice is its own ledger.
//
// So the pill now shows availableCents, the same number the Billing tab calls
// Available: loose account credit plus what the unused bono sessions are
// worth, net of anything still owed on those bonos. That is the question the
// front desk is asking when they glance at it -- "has this person got anything
// left, or do I need to charge them?".
//
// Net, because gross was a second way of being wrong: a patient who had put
// 150 EUR down on a 528 EUR bono and used one session read "484 available"
// while the Debtors report, on the same day, listed him as owing 378. Netting
// the debt off leaves 106 -- which is what he has paid beyond what he has been
// invoiced, so the pill and the balance finally describe the same patient.
//
// Owing money is not the absence of available money: a patient can hold four
// unused sessions and still owe for a visit taken outside the bono. This pill
// used to check Available first and show only that, so a patient owing 88
// beside 360 of bono value read "360,00 € available" in green, with the debt
// nowhere near their name. Both show now, the debt first: it is the one the
// desk has to act on. Never netted into one figure -- bono value cannot pay
// for a visit outside the bono, so "272 available" would be a third wrong
// answer.
const props = defineProps<{
  /** Loose credit + unused bono value less bono debt -- what they can spend. */
  availableCents: number
  /**
   * What is actually unpaid -- their own invoices, less anything allocated to
   * them (utils/owing.ts). This used to be the balance, negated: paid minus
   * invoiced over the patient's whole history. That is a different question,
   * and it answered this one wrongly wherever the money sat on another row --
   * a child on a parent's bono read "174,00 EUR due" for visits the parent had
   * paid for and the settlement had marked paid.
   */
  outstandingCents: number
  /**
   * Live bonos someone else bought and shared with this patient (a family
   * bono, package_purchase_shares). availableCents leaves them out on
   * purpose -- the money is the owner's, and counting it here would show the
   * same euros on two people -- which left the person they were shared WITH
   * looking like someone to charge, until the front desk opened Money. So
   * they get a pill of their own, after the red and the green, in the violet
   * the billing screens already give a shared bono. It counts SESSIONS, never
   * euros: "can this visit go on the bono?" is the question, and the euros are
   * not theirs. Never netted into the other two figures.
   */
  sharedBonos?: { id: string; package_name: string; sessions_total: number; sessions_used: number; ownerName?: string }[]
  /** Where the detail links to (Money); without it, as in the patient portal, there is no link. */
  patientId?: string
  /**
   * Words on one line instead of pills -- the patient record's column, which
   * has no pills. Same figures, same order, same shared-bono detail.
   */
  plain?: boolean
}>()

const t = useT()

const shared = computed(() =>
  (props.sharedBonos ?? [])
    .map((b) => ({ ...b, left: Math.max(0, b.sessions_total - b.sessions_used) }))
    .filter((b) => b.left > 0),
)
// One: how many sessions are left on it. Several: only how many bonos -- their
// sessions are not added up, because a bono of ajustes and one of massages do
// not make one number. The detail separates them.
const sharedLabel = computed(() => {
  const list = shared.value
  if (list.length > 1) return t(`${list.length} shared bonos`, `${list.length} bonos compartidos`)
  const left = list[0]?.left ?? 0
  return left === 1 ? t('Shared bono · 1 left', 'Bono compartido · queda 1') : t(`Shared bono · ${left} left`, `Bono compartido · quedan ${left}`)
})

const show = computed(() => props.availableCents > 0 || props.outstandingCents > 0 || shared.value.length > 0)

const open = ref(false)
const root = ref<HTMLElement | null>(null)
useDismissOnOutside(root, open)
</script>

<template>
  <span v-if="show" ref="root" :class="plain ? 'relative inline-flex flex-wrap items-baseline gap-x-1.5 tabular-nums' : 'relative inline-flex flex-wrap items-center gap-1.5'" data-cy="balance-pill">
    <template v-if="plain">
      <span v-if="outstandingCents > 0" class="text-danger-text">{{ formatMoney(outstandingCents) }} {{ t('due', 'pendiente') }}</span>
      <span v-if="outstandingCents > 0 && availableCents > 0" class="text-ink-faint" aria-hidden="true">·</span>
      <span v-if="availableCents > 0" class="text-ink-900">{{ formatMoney(availableCents) }} {{ t('available', 'disponible') }}</span>
      <span v-if="shared.length > 0 && (outstandingCents > 0 || availableCents > 0)" class="text-ink-faint" aria-hidden="true">·</span>
    </template>
    <template v-else>
      <UiPill v-if="outstandingCents > 0" tone="danger">{{ formatMoney(outstandingCents) }} {{ t('due', 'pendiente') }}</UiPill>
      <UiPill v-if="availableCents > 0" tone="success">{{ formatMoney(availableCents) }} {{ t('available', 'disponible') }}</UiPill>
    </template>
    <button
      v-if="shared.length > 0"
      type="button"
      :class="plain ? 'text-ink-muted2 underline decoration-line-divider underline-offset-2 outline-none hover:text-ink-900 focus-visible:shadow-focus' : 'inline-flex items-center rounded-pill bg-info-bg px-2 py-0.5 text-[11px] font-normal tabular-nums text-info-text outline-none hover:underline focus-visible:shadow-focus'"
      :aria-expanded="open"
      aria-haspopup="dialog"
      data-cy="shared-bono-pill"
      @click.stop="open = !open"
    >
      {{ sharedLabel }}
    </button>
    <div
      v-if="open"
      role="dialog"
      :aria-label="t('Shared bonos', 'Bonos compartidos')"
      class="absolute left-0 top-full z-30 mt-1.5 w-[300px] max-w-[calc(100vw-2rem)] rounded-card border border-line bg-surface p-3.5 text-left shadow-popover"
      data-cy="shared-bono-popover"
    >
      <p class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">{{ t('Shared with this patient', 'Compartido con este paciente') }}</p>
      <ul class="mt-2 flex flex-col gap-3">
        <li v-for="b in shared" :key="b.id" data-cy="shared-bono-row">
          <div class="flex items-baseline justify-between gap-2">
            <span class="min-w-0 truncate text-[13px] font-semibold text-ink-900">{{ b.package_name }}</span>
            <span class="shrink-0 tabular-nums text-[12px] text-info-text">{{ t(`${b.left} of ${b.sessions_total} left`, `quedan ${b.left} de ${b.sessions_total}`) }}</span>
          </div>
          <p v-if="b.ownerName" class="mt-0.5 text-[12px] text-ink-muted">{{ t(`Shared by ${b.ownerName}`, `Compartido por ${b.ownerName}`) }}</p>
          <div class="mt-2 h-[3px] overflow-hidden rounded-full bg-chip-bg2" aria-hidden="true">
            <div class="h-full rounded-full bg-info-accent" :style="{ width: `${b.sessions_total ? Math.round((b.left / b.sessions_total) * 100) : 0}%` }" />
          </div>
        </li>
      </ul>
      <NuxtLink
        v-if="patientId"
        :to="`/patients/${patientId}?tab=money`"
        class="mt-3 inline-block text-[12.5px] text-brand-text outline-none hover:underline focus-visible:shadow-focus"
        @click="open = false"
      >
        {{ t('See in Money', 'Ver en Dinero') }}
      </NuxtLink>
    </div>
  </span>
</template>

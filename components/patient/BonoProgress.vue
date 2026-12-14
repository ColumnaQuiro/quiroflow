<script setup lang="ts">
// Relative, not ~: the mobile app renders this too, and there ~ is mobile/.
import { bonoExpiryLine, bonoLocalToday } from '../../utils/bonoExpiry'

// A bono, as the patient thinks of it: how many sessions are left.
//
// The old portal rendered this as one line of grey text among others
// ("Bono 12 — quedan 3 de 12 sesiones"), which is the single thing most
// patients open the portal to check. A bar makes "nearly out" visible
// without reading, and the count stays for the exact answer.
const props = defineProps<{
  name: string
  sessionsTotal: number
  sessionsUsed: number
  /** Set when the bono belongs to someone else who shares it. */
  sharedBy?: string
  /** The patient's own bono, to offer it for Apple or Google Wallet. */
  walletId?: string
  /** package_purchases.expires_at: the first day it can no longer be used. */
  expiresAt?: string | null
}>()

const t = useT()
const { preference: lang } = useLang()
const left = computed(() => Math.max(0, props.sessionsTotal - props.sessionsUsed))
const pct = computed(() => (props.sessionsTotal > 0 ? Math.round((left.value / props.sessionsTotal) * 100) : 0))
// The web Billing tab's words for its date: «caduca el 14 dic 2027», amber in
// its last 30 days; once it has come, «Caducado el 3 dic 2026 · 4 sin usar»,
// and the whole bono greys out and is no longer offered for the Wallet.
const expiry = computed(() =>
  bonoExpiryLine(
    { expires_at: props.expiresAt, sessions_total: props.sessionsTotal, sessions_used: props.sessionsUsed },
    bonoLocalToday(),
    t,
    (day) => formatShortDateYear(`${day}T12:00:00`, lang.value),
  ),
)
const expired = computed(() => expiry.value?.state === 'expired')
// Amber before it runs out, so "book your next one" lands while there is
// still a session to book.
const barTone = computed(() => (expired.value || left.value === 0 ? 'bg-ink-faint' : left.value <= 2 ? 'bg-warning-accent' : 'bg-brand'))
</script>

<template>
  <div :data-cy="expired ? 'bono-expired' : undefined">
    <div class="flex items-baseline justify-between gap-3">
      <p class="min-w-0 truncate text-[13.5px] font-normal" :class="expired ? 'text-ink-muted' : 'text-ink-900'">{{ name }}</p>
      <p v-if="!expired" class="shrink-0 text-[13px] text-ink-muted">
        <span class="text-[15px] font-normal text-ink-900">{{ left }}</span>
        {{ t(`of ${sessionsTotal} left`, `de ${sessionsTotal} restantes`) }}
      </p>
    </div>
    <div class="mt-2 h-1.5 overflow-hidden rounded-pill bg-surface-subtle">
      <div class="h-full rounded-pill transition-all" :class="barTone" :style="{ width: `${pct}%` }" />
    </div>
    <p v-if="expiry" class="mt-1.5 text-[12px]" :class="expiry.state === 'soon' ? 'text-warning-text' : 'text-ink-faint'" data-cy="bono-expiry-line">{{ expiry.text }}</p>
    <p v-if="sharedBy" class="mt-1.5 text-[12px] text-ink-faint">{{ t(`Shared by ${sharedBy}`, `Compartido por ${sharedBy}`) }}</p>
    <PatientWalletButton v-if="walletId && !expired" :purchase-id="walletId" />
  </div>
</template>

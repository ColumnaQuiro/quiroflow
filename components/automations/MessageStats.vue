<script setup lang="ts">
// Last 30 days of one channel in a line of words, for the foot of a panel:
// "41 enviados · 33 leídos · 3 con fallo". A step says the essentials; the
// whole automation also says what was delivered, clicked and bounced.
// Rates are of what was DELIVERED -- an open rate diluted by messages that
// never arrived measures the address list, not the message. Test-mode rows
// are counted apart: they were recorded, not sent.

const props = defineProps<{
  channel: 'whatsapp' | 'email'
  stats: {
    sent: number
    delivered: number
    read?: number
    opened?: number
    clicked?: number
    bounced?: number
    failed: number
    recorded: number
  }
  hidden?: boolean
  /** A step's: sent, read or opened, and failures when there are any. */
  brief?: boolean
  testId?: string
}>()
const t = useT()
interface Part { key: string; text: string; sub?: string; danger?: boolean }
const parts = computed<Part[]>(() => {
  const s = props.stats
  const sub = (n: number) => (props.brief ? undefined : formatPercent(n, s.delivered) || undefined)
  const out: Part[] = [{ key: 'Sent', text: t(`${s.sent} sent`, `${s.sent} enviados`) }]
  if (!props.brief) out.push({ key: 'Delivered', text: t(`${s.delivered} delivered`, `${s.delivered} entregados`) })
  if (props.channel === 'whatsapp') {
    out.push({ key: 'Read', text: t(`${s.read ?? 0} read`, `${s.read ?? 0} leídos`), sub: sub(s.read ?? 0) })
    if (s.failed) out.push({ key: 'Failed', text: t(`${s.failed} failed`, `${s.failed} con fallo`), danger: true })
    return out
  }
  out.push({ key: 'Opened', text: t(`${s.opened ?? 0} opened`, `${s.opened ?? 0} abiertos`), sub: sub(s.opened ?? 0) })
  if (!props.brief) out.push({ key: 'Clicked', text: t(`${s.clicked ?? 0} clicked`, `${s.clicked ?? 0} con clic`), sub: sub(s.clicked ?? 0) })
  const lost = (s.bounced ?? 0) + s.failed
  if (lost) out.push({ key: 'Bounced / failed', text: t(`${lost} bounced or failed`, `${lost} rebotados o con fallo`), danger: true })
  return out
})
</script>

<template>
  <span :data-test="testId">
    <template v-if="!brief">{{ channel === 'whatsapp' ? 'WhatsApp' : 'Email' }}: </template>
    <template v-if="hidden">{{ t('needs Inbox access', 'necesita acceso a la Bandeja') }}</template>
    <template v-else>
      <template v-for="(p, i) in parts" :key="p.key"><template v-if="i"> · </template><span class="tabular-nums" :class="p.danger ? 'text-danger-text' : ''" :data-test="`${testId}-${p.key}`">{{ p.text }}<template v-if="p.sub"> ({{ p.sub }})</template></span></template>
      <span v-if="stats.recorded" class="text-warning-text"> · {{ t(`${stats.recorded} recorded in test mode, not sent.`, `${stats.recorded} registrados en modo prueba, sin enviar.`) }}</span>
    </template>
  </span>
</template>

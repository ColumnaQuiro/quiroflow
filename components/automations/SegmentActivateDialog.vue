<script setup lang="ts">
import { weekdayName } from '~/utils/automationCatalog'
import { scheduledSendLabel } from '~/utils/automationDescribe'

// Switching a segment on: how many patients match today and when they enter,
// and -- for a marketing one -- how many accepted each channel. The safe
// alternative is right there: switch it on in test mode first.

const props = defineProps<{
  filters: Record<string, any>
  /** Who the group names instead of filters, when it does: a list or segment (less excluded ones), or patients chosen one by one. */
  named?: { audience?: unknown; exclude?: unknown; patient_ids?: unknown; rules?: unknown } | null
  isMarketing: boolean
  schedule: { kind: 'once' | 'daily' | 'weekly'; weekday?: number; time?: string; starts_at?: string } | null | undefined
  /** segment.daily_limit: how many enter per clinic day, the rest the days after. */
  dailyLimit?: number | null
  ruleId: string | null
  entryMode: string
  busy?: boolean
}>()
const emit = defineEmits<{ activate: [testMode: boolean]; cancel: [] }>()
const t = useT()

// A modal dialog: focus stays inside it, Escape closes it, and focus goes
// back to whatever opened it (useFocusTrap).
const dialogPanel = ref<HTMLElement | null>(null)
useFocusTrap(dialogPanel, () => emit('cancel'))

const preview = ref<{ count: number; alreadyIn: number; whatsapp: number; email: number } | null>(null)
onMounted(async () => {
  try {
    preview.value = await useStaffFetch('/api/automations/segment-preview', {
      method: 'POST',
      // The whole of who it is aimed at: the filters alone count everyone for
      // a send aimed at a list, which is not who it goes to.
      body: {
        filters: props.filters,
        // The conditions, once the editor wrote them: they, not the filters, are who it reaches.
        rules: props.named?.rules ?? null,
        audience: props.named?.audience ?? null,
        exclude: props.named?.exclude ?? [],
        patientIds: props.named?.patient_ids ?? [],
        isMarketing: props.isMarketing,
        ruleId: props.ruleId,
        entryMode: props.entryMode,
      },
    })
  } catch {
    preview.value = null
  }
})
const count = computed(() => (preview.value ? preview.value.count - preview.value.alreadyIn : null))
// "40 per day, about 3 days": how long the cap spreads today's matches over.
const paced = computed(() => {
  const limit = Number(props.dailyLimit)
  if (!(limit >= 1) || count.value === null) return null
  return { limit, days: Math.max(1, Math.ceil(count.value / limit)) }
})
const when = computed(() => {
  const s = props.schedule
  if (s?.kind === 'once' && s.starts_at && new Date(s.starts_at).getTime() > Date.now()) return t(`on ${scheduledSendLabel(s.starts_at, t)}`, `el ${scheduledSendLabel(s.starts_at, t)}`)
  if (!s || s.kind === 'once') return t('now (within 15 minutes)', 'ahora (antes de 15 minutos)')
  if (s.kind === 'daily') return t(`at ${s.time ?? '09:00'}, and every day after that, the new ones`, `a las ${s.time ?? '09:00'}, y después cada día, los nuevos`)
  return t(`on ${weekdayName(t, s.weekday ?? 1)} at ${s.time ?? '09:00'}, and every week after that, the new ones`, `el ${weekdayName(t, s.weekday ?? 1)} a las ${s.time ?? '09:00'}, y después cada semana, los nuevos`)
})
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-end justify-center bg-scrim/40 p-4 sm:items-center" v-backdrop-close="() => emit('cancel')">
    <div ref="dialogPanel" role="dialog" aria-modal="true" aria-labelledby="seg-title" class="w-full max-w-[520px] rounded-card border border-line bg-surface shadow-popover" data-test="segment-activate">
      <div class="flex flex-col gap-3 px-6 pb-2 pt-6">
        <h2 id="seg-title" class="text-[18px] font-semibold tracking-tightTitle text-ink-900">{{ t('Switch on a group', 'Activar un segmento') }}</h2>
        <p class="text-[14px] leading-relaxed text-ink-500">
          <strong>{{ count === null ? '…' : t(`${count} patients`, `${count} pacientes`) }}</strong>
          {{ t(`match today and will enter ${when}.`, `coinciden hoy y entrarán ${when}.`) }}
        </p>
        <p v-if="paced" class="text-[14px] leading-relaxed text-ink-500" data-test="segment-activate-pace">
          {{ t(`${paced.limit} per day, the most recently seen first: about ${paced.days} day${paced.days === 1 ? '' : 's'}.`, `${paced.limit} al día, primero los vistos más recientemente: unos ${paced.days} día${paced.days === 1 ? '' : 's'}.`) }}
        </p>
        <p v-if="isMarketing && preview" class="rounded-ctl border border-line bg-surface-subtle px-3 py-2.5 text-[13px] text-ink-700">
          {{ t('It is marketing: of them,', 'Es comercial: de ellos,') }} <strong>{{ preview.whatsapp }}</strong> {{ t('accepted WhatsApp and', 'aceptaron WhatsApp y') }} <strong>{{ preview.email }}</strong> {{ t('email.', 'email.') }}
        </p>
        <p v-else class="rounded-ctl border border-line bg-surface-subtle px-3 py-2.5 text-[13px] text-ink-700" data-test="segment-activate-optout">
          {{ t('Not marketing: it goes out as part of their care, so no consent is checked. Anyone can refuse by replying: "No, gracias", BAJA or STOP marks them "do not contact" and ends their sequence; "Más adelante" parks them for two months.', 'No es comercial: va como parte de su tratamiento, así que no se comprueba consentimiento. Cualquiera puede negarse respondiendo: «No, gracias», BAJA o STOP lo marca como «no contactar» y termina su secuencia; «Más adelante» lo aparca dos meses.') }}
        </p>
      </div>
      <div class="flex flex-wrap justify-end gap-2 px-6 pb-6 pt-4">
        <button type="button" class="h-9 rounded-ctl border border-line-control bg-surface px-4 text-[14px] font-normal text-ink-700 hover:bg-surface-subtle touch:h-11" @click="emit('cancel')">{{ t('Cancel', 'Cancelar') }}</button>
        <button type="button" class="h-9 rounded-ctl border border-line-control bg-surface px-4 text-[14px] font-normal text-ink-700 hover:bg-surface-subtle touch:h-11" :disabled="busy" data-test="segment-activate-test" @click="emit('activate', true)">{{ t('Try first (test mode)', 'Probar primero (modo prueba)') }}</button>
        <button type="button" class="h-9 rounded-ctl bg-brand px-4 text-[13px] font-normal text-brand-on hover:bg-brand-hover touch:h-11" :disabled="busy" data-test="segment-activate-confirm" @click="emit('activate', false)">{{ t('Switch on', 'Activar') }}</button>
      </div>
    </div>
  </div>
</template>

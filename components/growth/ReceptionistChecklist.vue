<script setup lang="ts">
import type { ReceptionistConfig, ReceptionistType } from '~/composables/useGrowthReceptionist'

// What a clinic that has just arrived still has to do before the
// receptionist can work, in the order it should do it: types it can offer
// with their prices, what is not in the settings, try it, connect a channel,
// turn it on. Hidden once every step is done -- it is a way in, not a
// dashboard.
//
// Prices, the address and the hours come from the settings, not from the
// knowledge cards (utils/receptionistTypes.ts, utils/receptionistClinic.ts):
// this used to say "tell it the prices and opening hours", which is now how
// to give it a second copy that goes stale.
const props = defineProps<{
  config: ReceptionistConfig
  offeredTypes: ReceptionistType[]
  liveChannelCount: number
  /** Whether the owner has sent a test message this session (the Try panel). */
  tried: boolean
}>()
const emit = defineEmits<{ go: [tab: 'knowledge' | 'behaviour' | 'try'] }>()

const t = useT()

// A type it offers with no price is one it cannot quote, and one with no
// stage it cannot tell a first visit from a session by.
const unfinishedTypes = computed(() => props.offeredTypes.filter((type) => !type.stage || !type.priceCents).length)
const steps = computed(() => [
  props.offeredTypes.length === 0
    ? { key: 'types', done: false, label: t('Have at least one appointment type it may offer', 'Ten al menos un tipo de cita que pueda ofrecer'), tab: 'behaviour' as const }
    : {
        key: 'types',
        done: unfinishedTypes.value === 0,
        label: unfinishedTypes.value === 1
          ? t('Give the appointment type it offers a price and a stage', 'Ponle precio y etapa al tipo de cita que ofrece')
          : t(`Give the ${unfinishedTypes.value || ''} appointment types it offers a price and a stage`, `Ponles precio y etapa a los ${unfinishedTypes.value || ''} tipos de cita que ofrece`),
        link: '/settings/appointment-types',
      },
  { key: 'knowledge', done: props.config.knowledge.length > 0, label: t('Tell it what is not in the settings: what you treat, what the first visit includes', 'Cuéntale lo que no está en Ajustes: qué tratáis, qué incluye la primera visita'), tab: 'knowledge' as const },
  { key: 'try', done: props.tried, label: t('Try it as a patient would', 'Pruébala como lo haría un paciente'), tab: 'try' as const },
  { key: 'channel', done: props.liveChannelCount > 0, label: t('Connect a channel: WhatsApp, Instagram, Messenger or web chat', 'Conecta un canal: WhatsApp, Instagram, Messenger o el chat web'), link: '/settings/integrations' },
  { key: 'on', done: props.config.enabled, label: t('Turn it on', 'Actívala') },
])
const doneCount = computed(() => steps.value.filter((s) => s.done).length)
const complete = computed(() => doneCount.value === steps.value.length)
</script>

<template>
  <!-- One line a step: a ring while it is to do, with its way in at the end;
  ticked and grey once done. No tinted box (canvas MxDXfys64T6RGM8rmFAVMe). -->
  <section v-if="!complete" class="flex flex-col" data-test="receptionist-checklist">
    <div class="mb-1 flex items-baseline gap-2.5">
      <h2 class="text-[13px] font-semibold text-ink-900">{{ t('Getting it ready', 'Para ponerla en marcha') }}</h2>
      <span class="tabular-nums text-[12.5px] text-ink-muted">{{ doneCount }} {{ t('of', 'de') }} {{ steps.length }}</span>
    </div>
    <ul class="flex flex-col">
      <li v-for="step in steps" :key="step.key" class="flex min-h-[42px] items-center gap-2.5 border-b border-line-row py-2 text-[13px] last:border-b-0" :data-test="`checklist-${step.key}`" :data-done="step.done">
        <GrowthCheckDot :done="step.done" />
        <span class="flex-1" :class="step.done ? 'text-ink-muted' : 'text-ink-900'">{{ step.label }}</span>
        <template v-if="!step.done">
          <NuxtLink v-if="'link' in step && step.link" :to="step.link" class="shrink-0 text-ink-900 underline decoration-line-control underline-offset-[3px]">{{ t('Open', 'Abrir') }}</NuxtLink>
          <button v-else-if="'tab' in step && step.tab" type="button" class="shrink-0 text-ink-900 underline decoration-line-control underline-offset-[3px]" @click="emit('go', step.tab)">{{ t('Go', 'Ir') }}</button>
        </template>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
// "por SMS ▾", after "Enviar confirmación": the patient's own channel, changed
// right there (canvas AR23UnP2hLxo6SsSiRQQfP, option A). Null while nothing is
// known about how to reach them, and then the confirmation goes by itself as
// it always did.
import { sendBlockerText, sendChannelBy, type SendChannel } from '../../utils/sendRoutes'

const props = defineProps<{ patientId: string | null | undefined; disabled?: boolean }>()
const channel = defineModel<SendChannel | null>({ default: null })
const t = useT()

const { answer } = useSendRoutes(() => props.patientId, 'confirmation')
watch(answer, (a) => (channel.value = a?.preferred ?? null), { immediate: true })

const NONE = 'none'
const selected = computed({ get: () => channel.value ?? NONE, set: (v: string) => (channel.value = v === NONE ? null : (v as SendChannel)) })
const routes = computed(() => answer.value?.routes ?? [])
const usable = computed(() => routes.value.filter((r) => !r.blocker))
</script>

<template>
  <span v-if="usable.length" class="relative inline-flex">
    <select
      v-model="selected"
      :disabled="disabled"
      :aria-label="t('How to send the confirmation', 'Cómo enviar la confirmación')"
      class="h-7 cursor-pointer appearance-none rounded-ctl border-0 bg-transparent py-0 pl-1 pr-5 text-[inherit] text-ink-900 outline-none [field-sizing:content] hover:bg-surface-subtle focus-visible:shadow-focus disabled:cursor-default disabled:opacity-50 touch:h-11"
      data-cy="confirmation-channel"
    >
      <!-- Only when the clinic or the patient has confirmations off. -->
      <option v-if="!answer?.preferred" :value="NONE">{{ t('(choose how)', '(elige cómo)') }}</option>
      <option v-for="r in routes" :key="r.channel" :value="r.channel" :disabled="!!r.blocker">{{ sendChannelBy(r.channel, t) }}{{ r.blocker ? ` · ${sendBlockerText(r.blocker, t)}` : '' }}</option>
    </select>
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" class="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-ink-500"><path d="M2 3.5l3 3 3-3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" /></svg>
  </span>
  <span v-else-if="answer" class="text-ink-muted" data-cy="confirmation-nowhere">· {{ t('they cannot be reached', 'no hay forma de escribirle') }}</span>
</template>

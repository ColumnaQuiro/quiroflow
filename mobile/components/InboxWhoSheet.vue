<script setup lang="ts">
// Who answers this conversation: the receptionist, or one of us. Opened from
// the line under the name, which always says which of the two it is.
defineProps<{
  name: string
  /** A person has it. */
  person: boolean
  /** The colleague who took it, when it was not me. */
  colleague: string | null
  /** The receptionist is writing nowhere in the clinic right now, and why. */
  stopped: string | null
}>()
const emit = defineEmits<{ close: []; receptionist: []; me: [] }>()
const t = useT()
const option = 'flex w-full items-center gap-3.5 py-3.5 text-left text-[13.5px] leading-[19px] text-ink-500 active:bg-surface-subtle'
</script>

<template>
  <AppSheet :label="t('Who answers', 'Quién responde')" cy="inbox-who-sheet" @close="emit('close')">
    <h2 class="mt-2 px-1 text-[18px] font-semibold tracking-[-.012em] text-ink-900">{{ t(`Who answers ${name}?`, `¿Quién responde a ${name}?`) }}</h2>
    <div class="flex flex-col px-1" role="radiogroup" :aria-label="t('Who answers', 'Quién responde')">
      <button type="button" role="radio" :aria-checked="!person" :class="option" data-cy="inbox-who-receptionist" @click="person ? emit('receptionist') : emit('close')">
        <span class="flex-1">
          <span class="block text-[16px] leading-[23px] text-ink-900">{{ t('The receptionist', 'La recepcionista') }}</span>
          {{ stopped ?? t('Replies and offers times. If something needs a person, it tells you.', 'Contesta y ofrece horas. Si algo necesita a una persona, te avisa.') }}
        </span>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-900" :class="person && 'opacity-0'" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
      </button>
      <button type="button" role="radio" :aria-checked="person" :class="[option, 'border-t border-line-row']" data-cy="inbox-who-me" @click="person ? emit('close') : emit('me')">
        <span class="flex-1">
          <span class="block text-[16px] leading-[23px] text-ink-900">{{ colleague ?? t('Me', 'Yo') }}</span>
          {{ t('The receptionist writes nothing here until you hand it back.', 'La recepcionista no escribe aquí hasta que se la devuelvas.') }}
        </span>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-900" :class="!person && 'opacity-0'" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
      </button>
    </div>
    <p class="border-t border-line-row px-1 pt-3.5 text-[13px] leading-[19px] text-ink-500">{{ t('No need to come here to write: when you send a message, you become the one answering.', 'No hace falta venir aquí para escribir: al enviar un mensaje, pasas a responder tú.') }}</p>
  </AppSheet>
</template>

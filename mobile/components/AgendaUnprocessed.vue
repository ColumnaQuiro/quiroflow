<script setup lang="ts">
// "Sin procesar" (design E2): the day's unprocessed visits, highlighted on
// the timeline and processed from here -- each button charges it as its
// checkout would ("Con bono", "Cobrar 45 €"), which marks that the patient
// came. The name opens the checkout, to change anything.
defineProps<{
  rows: { id: string; time: string; name: string; sub: string; action: string }[]
  /** "hoy", or the day. */
  when: string
  canCharge: boolean
  /** The visit being charged now. */
  charging: string | null
}>()
const emit = defineEmits<{ open: [id: string]; charge: [id: string]; close: [] }>()
const t = useT()
</script>

<template>
  <div class="fixed inset-x-0 bottom-0 z-40 md:inset-x-auto md:bottom-6 md:right-6 md:w-[400px]" data-cy="agenda-unprocessed">
    <div class="rounded-t-[22px] bg-surface pb-[max(env(safe-area-inset-bottom),1rem)] pt-2 shadow-popover md:rounded-[18px]">
      <div class="mx-auto mb-1 h-1 w-[38px] rounded-full bg-line-control md:hidden" />
      <div class="flex items-center gap-2 px-4 pb-2">
        <p class="flex-1 text-[17px] font-semibold text-ink-900">{{ t(`Unprocessed · ${rows.length}`, `Sin procesar · ${rows.length}`) }}</p>
        <span class="text-[12.5px] text-ink-muted">{{ when }}</span>
        <button type="button" class="-mr-1.5 flex h-11 w-11 items-center justify-center rounded-full" :aria-label="t('Close', 'Cerrar')" data-cy="agenda-unprocessed-close" @click="emit('close')">
          <span class="flex h-9 w-9 items-center justify-center rounded-full border border-line text-ink-700"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg></span>
        </button>
      </div>
      <ul class="flex max-h-[40vh] flex-col gap-2 overflow-y-auto px-3">
        <li v-for="a in rows" :key="a.id" class="flex items-center gap-2.5 rounded-card border border-line bg-surface py-1.5 pl-3 pr-1.5" data-cy="agenda-unprocessed-row">
          <span class="w-10 shrink-0 tabular-nums text-[12.5px] text-ink-muted">{{ a.time }}</span>
          <button type="button" class="min-h-11 min-w-0 flex-1 text-left" @click="emit('open', a.id)">
            <span class="block truncate text-[14px] font-normal text-ink-900">{{ a.name }}</span>
            <span class="block truncate text-[12.5px] text-ink-muted">{{ a.sub }}</span>
          </button>
          <button v-if="canCharge" type="button" class="flex h-11 shrink-0 items-center" :disabled="!!charging" :data-cy="`agenda-unprocessed-process-${a.id}`" @click="emit('charge', a.id)">
            <span class="flex h-9 items-center rounded-ctl bg-brand px-3 text-[13px] font-normal text-brand-on" :class="charging && charging !== a.id ? 'opacity-50' : ''">{{ charging === a.id ? t('Charging…', 'Cobrando…') : a.action }}</span>
          </button>
          <NuxtLink v-else :to="`/calendar/${a.id}`" class="flex h-11 shrink-0 items-center"><span class="flex h-9 items-center rounded-ctl border border-line-control px-3 text-[13px] font-normal text-ink-900">{{ t('Open', 'Abrir') }}</span></NuxtLink>
        </li>
      </ul>
      <p class="px-4 pt-2 text-[12px] leading-snug text-ink-muted">{{ t('Each button charges the visit as its checkout would, and marks that they came. To change anything, tap the name.', 'Cada botón cobra la visita como en su salida y la marca como «vino». Para cambiar algo, toca el nombre.') }}</p>
    </div>
  </div>
</template>

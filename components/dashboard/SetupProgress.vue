<script setup lang="ts">
// One thin line on the owner's dashboard pointing at Puesta en marcha (/setup)
// while anything there is still open. Deliberately a line and not a card: a
// new clinic already has the three first steps above it.
//
// Once a browser has seen the list complete, or the owner hides this, it stops
// asking -- the read behind it (one request since setup_checklist(); it was
// nine) is not worth repeating on every visit to the dashboard of a clinic
// that has finished.

const store = useAccountStore()
const t = useT()
const checklist = useSetupChecklist()
const { loaded, failed, settledCount, total, complete } = checklist

const hidden = ref(true)
const storageKey = () => `setup-progress-hidden:${store.accountId}`

onMounted(async () => {
  try {
    if (localStorage.getItem(storageKey()) === '1') return
  } catch {
    // Storage blocked: show it, and simply do not remember a hide.
  }
  await checklist.load()
  if (complete.value) remember()
  else hidden.value = false
})

function remember() {
  hidden.value = true
  try {
    localStorage.setItem(storageKey(), '1')
  } catch {
    // ignore
  }
}
</script>

<template>
  <!-- One thin line: a short ink progress bar, the count, the way in, and a
       cross to hide it. -->
  <div v-if="store.isOwner && loaded && !failed && !hidden" class="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[13px] text-ink-500" data-cy="setup-progress">
    <span class="relative h-[3px] w-[120px] shrink-0 overflow-hidden rounded-full bg-line" aria-hidden="true">
      <span class="absolute inset-y-0 left-0 rounded-full bg-ink-900" :style="{ width: `${Math.round((settledCount / total) * 100)}%` }" />
    </span>
    <p>
      {{ t('Getting set up', 'Puesta en marcha') }} ·
      <span class="tabular-nums">{{ t(`${settledCount} of ${total} done`, `${settledCount} de ${total} hechos`) }}</span>
    </p>
    <NuxtLink to="/setup" class="text-ink-900 underline decoration-line-controlHover underline-offset-[3px] hover:decoration-ink-900" data-cy="setup-progress-open">
      {{ t('See what is left', 'Ver lo que falta') }}
    </NuxtLink>
    <button
      type="button"
      class="-ml-1.5 inline-flex h-7 w-7 items-center justify-center rounded-ctlSm text-ink-faint hover:bg-chip-bg2 hover:text-ink-900 touch:h-10 touch:w-10"
      :aria-label="t('Hide', 'Ocultar')"
      :title="t('Hide', 'Ocultar')"
      @click="remember"
    >
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" /></svg>
    </button>
  </div>
</template>

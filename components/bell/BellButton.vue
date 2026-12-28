<script setup lang="ts">
// The bell in the web's top bar: opens and closes the side panel.
const { open, counts, show, hide } = useBell()
const t = useT()
const said = computed(() => {
  const n = counts.value.todo
  if (n > 0) return `${t('Tasks and notices', 'Tareas y avisos')}: ${t(`${n} to do`, `${n} por hacer`)}`
  return counts.value.unread ? `${t('Tasks and notices', 'Tareas y avisos')}: ${t('unread notices', 'avisos sin leer')}` : t('Tasks and notices', 'Tareas y avisos')
})
</script>

<template>
  <!-- ui-primitives-ok: one of the top bar's icons, tinted while open -->
  <button
    type="button"
    data-cy="top-bar-bell"
    class="mr-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl touch:h-11 touch:w-11"
    :class="open ? 'bg-brand-tint text-brand' : 'text-ink-500 hover:bg-surface-sidebarHover'"
    :title="t('Tasks and notices', 'Tareas y avisos')"
    :aria-label="said"
    :aria-expanded="open"
    @click="open ? hide() : show()"
  >
    <BellMark :todo="counts.todo" :unread="counts.unread" />
  </button>
</template>

<script setup lang="ts">
// Beside the cash close, on the web and in the app: the visits marked "Quiere
// cambiar" (utils/changeRequest). They do not hold it, and are not forgotten.
defineProps<{ count: number }>()
const t = useT()
</script>

<template>
  <p v-if="count > 0">
    {{ count === 1 ? t('1 visit wants to move and has no new date yet (does not stop the close).', '1 cita quiere cambiar y aún no tiene nueva fecha (no impide cerrar).') : t(`${count} visits want to move and have no new date yet (do not stop the close).`, `${count} citas quieren cambiar y aún no tienen nueva fecha (no impiden cerrar).`) }}
  </p>
</template>

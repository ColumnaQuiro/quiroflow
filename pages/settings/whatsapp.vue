<script setup lang="ts">
// Settings › WhatsApp was two things, and each has moved (canvas 3, 11 Dec
// 2026): the templates into Settings › Mensajes, beside the messages they are
// sent with, and the number into Settings › Integraciones. Kept as a redirect
// for bookmarks and older links: ?open= keeps pointing at the same message,
// and the old Conexión tab lands on Integraciones.
definePageMeta({
  redirect: (to) => {
    if (to.query.tab === 'conexion') return '/settings/integrations'
    return { path: '/settings/messages', query: to.query.open ? { open: to.query.open } : {} }
  },
})
</script>

<template>
  <div />
</template>

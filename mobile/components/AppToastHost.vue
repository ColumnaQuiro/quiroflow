<script setup lang="ts">
// The shared toasts (useToast, components/ui/ToastContainer.vue) on the staff
// side of the app: one host in the layout, so a line said on one screen -- the
// visit's "<Nombre>: firmada, cobrada con bono…" -- is still read on the
// screen it goes back to. Placed under the status bar rather than at the web's
// top-right corner.
</script>

<template>
  <div class="qf-app-toasts"><UiToastContainer /></div>
</template>

<style>
.qf-app-toasts > div {
  top: max(env(safe-area-inset-top), 0.75rem) !important;
  left: 0.75rem !important;
  right: 0.75rem !important;
  width: auto !important;
  margin: 0 auto;
}
</style>

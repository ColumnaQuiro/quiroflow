<script setup lang="ts">
// Care Plan Alerts became the «Planes con retraso» tab of Recuperaciones
// (components/recalls/LatePlans.vue): the same queue of patients falling off
// their plan, beside the one for patients with no plan. Its other lists moved
// too -- re-exams booked as another type and frequency changes to the Panel,
// home exercises not done to Ejercicios. Kept as a redirect for bookmarks.
definePageMeta({ redirect: '/recalls?tab=late-plans' })
</script>

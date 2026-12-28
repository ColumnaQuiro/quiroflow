<script setup lang="ts">
// «Ver»: which of one's own patients an owner has not answered about yet.
const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { formatLongDate } = useDates()
const open = ref(false)
const rows = ref<{ patient_id: string; requested_at: string; patients: { first_name: string; last_name: string | null } | null }[]>([])
async function show() {
  const { data } = await supabase.from('patient_own_claims').select('patient_id, requested_at, patients(first_name, last_name)').eq('team_member_id', store.teamMember!.id).eq('status', 'pending').order('requested_at', { ascending: false }).limit(200)
  rows.value = (data ?? []) as unknown as typeof rows.value
  open.value = true
}
</script>

<template>
  <UiBtn variant="link" data-cy="my-month-claims" @click="show">{{ t('See', 'Ver') }}</UiBtn>
  <UiModal v-if="open" :title="t('Waiting for approval', 'Por aprobar')" size="sm" @close="open = false">
    <ul>
      <li v-for="r in rows" :key="r.patient_id" class="flex justify-between gap-4 border-b border-line-divider py-3 text-[14px] last:border-b-0">
        <NuxtLink :to="`/patients/${r.patient_id}`" class="text-ink-900 hover:underline">{{ fullNameOf(r.patients) }}</NuxtLink>
        <span class="shrink-0 text-ink-muted">{{ formatLongDate(r.requested_at) }}</span>
      </li>
    </ul>
  </UiModal>
</template>

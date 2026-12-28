<script setup lang="ts">
// Mi jornada: this person's month of clocking -- days, hours, and asking an
// owner for a correction -- and their shifts and leave (asking for days
// off), opened from the clock on My Day. The same
// component as the web's /jornada "Mine" tab (components/timeclock/MyMonth.vue);
// the team's month and the export are on the web. Below them, Mis documentos
// (components/staff/MyDocuments.vue): payslips and contract, where the push
// about a new one lands.
definePageMeta({ layout: 'practitioner' })

const user = useSupabaseUser()
watch(user, (u) => { if (!u) navigateTo('/login') }, { immediate: true })

const t = useT()
const router = useRouter()
const { context } = usePractitionerContext()
const myMonth = ref<{ load: () => Promise<void> } | null>(null)
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-surface-page" data-cy="jornada">
    <AppPageHeader :title="t('My working time', 'Mi jornada')" back @back="router.back()" />
    <div class="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
      <div class="mx-auto max-w-[560px]">
        <div v-if="context" class="flex flex-col gap-4">
          <!-- An owner decides leave requests and corrections here too: the push about one opens this screen. -->
          <TimeclockLeavePending v-if="context.isOwner" :account-id="context.accountId" />
          <TimeclockCorrectionsPending v-if="context.isOwner" :account-id="context.accountId" :time-zone="context.timeZone || DEFAULT_CLINIC_TIMEZONE" @decided="myMonth?.load()" />
          <TimeclockMyMonth ref="myMonth" :account-id="context.accountId" :team-member-id="context.teamMemberId" :time-zone="context.timeZone || DEFAULT_CLINIC_TIMEZONE" />
          <TimeclockMyLeave :account-id="context.accountId" :team-member-id="context.teamMemberId" :time-zone="context.timeZone || DEFAULT_CLINIC_TIMEZONE" />
          <!-- Mis documentos: the same component as the web's Mi jornada. -->
          <StaffMyDocuments :account-id="context.accountId" :team-member-id="context.teamMemberId" />
        </div>
      </div>
    </div>
  </div>
</template>

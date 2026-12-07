<script setup lang="ts">
// "Patients | Team" at the top of the Inbox and of Team: the two kinds of
// conversation the front desk keeps, one click apart. Someone without the
// Inbox (a practitioner, by default) has no patients side to switch to, so
// they see nothing here and reach Team from the sidebar.
//
// `tabs` is the Inbox's own: ink-underlined tabs over the list column, as
// the «lujo y simplicidad» Bandeja draws them. Team keeps the segmented one.
withDefaults(defineProps<{ current: 'patients' | 'team'; variant?: 'segmented' | 'tabs' }>(), { variant: 'segmented' })
const t = useT()
const { can } = usePermission()
const { unreadTotal } = useTeamChat()

const seg = 'flex h-8 touch:h-11 items-center gap-1.5 rounded-[7px] px-3 text-[13px] font-normal'
const tab = '-mb-px flex h-[42px] touch:h-11 items-center gap-1.5 border-b-2 px-0.5 text-[13.5px] outline-none focus-visible:shadow-focus'
</script>

<template>
  <nav v-if="can('inbox_access') && variant === 'tabs'" :aria-label="t('Conversations', 'Conversaciones')" class="flex shrink-0 gap-[22px] border-b border-line" data-cy="inbox-team-switch">
    <NuxtLink to="/inbox" :class="[tab, current === 'patients' ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent font-normal text-ink-muted hover:text-ink-900']" :aria-current="current === 'patients' ? 'page' : undefined">
      {{ t('Patients', 'Pacientes') }}
    </NuxtLink>
    <NuxtLink to="/team-chat" data-cy="switch-to-team" :class="[tab, current === 'team' ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent font-normal text-ink-muted hover:text-ink-900']" :aria-current="current === 'team' ? 'page' : undefined">
      {{ t('Team', 'Equipo') }}
      <span v-if="unreadTotal > 0 && current !== 'team'" class="tabular-nums text-[12.5px] font-semibold text-brand-text">{{ unreadTotal }}</span>
    </NuxtLink>
  </nav>
  <nav v-else-if="can('inbox_access')" :aria-label="t('Conversations', 'Conversaciones')" class="flex gap-0.5 rounded-ctl bg-chip-bg p-[3px]" data-cy="inbox-team-switch">
    <NuxtLink to="/inbox" :class="[seg, current === 'patients' ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted hover:text-ink-700']" :aria-current="current === 'patients' ? 'page' : undefined">
      {{ t('Patients', 'Pacientes') }}
    </NuxtLink>
    <NuxtLink to="/team-chat" data-cy="switch-to-team" :class="[seg, current === 'team' ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted hover:text-ink-700']" :aria-current="current === 'team' ? 'page' : undefined">
      {{ t('Team', 'Equipo') }}
      <span v-if="unreadTotal > 0 && current !== 'team'" class="rounded-pill bg-brand px-1.5 py-px tabular-nums text-[11px] font-normal text-brand-on">{{ unreadTotal }}</span>
    </NuxtLink>
  </nav>
</template>

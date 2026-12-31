<script setup lang="ts">
// The same three things in the same corner of every tab (29 Dec 2026, canvas
// B): privacy, tasks and notices, and the person's photo. They used to be on
// Mi día alone, and that corner was something else on each of the others.
// Everything else that is the person's or the clinic's is behind the photo.
const t = useT()
const supabase = useSupabaseClient()
const { context } = usePractitionerContext()
const { privacy, togglePrivacy } = usePrivacyMode()
const { counts } = useBell()
const { unread: helpUnread } = useHelp()
const { accountOpen } = useStaffQuick()
const { others } = useSavedLogins()

const bellLabel = computed(() => (counts.value.todo ? `${t('Tasks and notices', 'Tareas y avisos')}: ${t(`${counts.value.todo} to do`, `${counts.value.todo} por hacer`)}` : t('Tasks and notices', 'Tareas y avisos')))
const initials = computed(() => nameInitials(context.value?.fullName ?? '?') || '?')
const photoUrl = computed(() => (context.value?.photoStoragePath ? supabase.storage.from('team-member-photos').getPublicUrl(context.value.photoStoragePath).data.publicUrl : null))
// Another login kept on this phone peeks out from behind the photo.
const behind = computed(() => {
  const next = others.value[0]
  return next ? { initials: nameInitials(next.name || next.email), photo: next.photo ? supabase.storage.from('team-member-photos').getPublicUrl(next.photo).data.publicUrl : null, dim: !next.tokens } : null
})
const icon = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-700 active:bg-surface-subtle'
</script>

<template>
  <div class="flex shrink-0 items-center" data-cy="staff-top">
    <button
      type="button"
      :class="[icon, privacy ? 'bg-surface-subtle text-ink-900' : '']"
      role="switch"
      :aria-checked="privacy"
      :aria-label="t('Privacy mode: names as initials', 'Modo privacidad: nombres como iniciales')"
      data-cy="top-privacy"
      @click="togglePrivacy"
    >
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path v-if="!privacy" d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z" />
        <path v-else d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.4 5.2A10 10 0 0 1 12 5c5 0 9 4.5 10 7a13 13 0 0 1-3 4.1M6.1 6.1A13 13 0 0 0 2 12c1 2.5 5 7 10 7a9.8 9.8 0 0 0 4-.9" />
      </svg>
    </button>
    <NuxtLink to="/bell" :class="icon" :aria-label="bellLabel" data-cy="top-bell"><BellMark :todo="counts.todo" :unread="counts.unread" :size="22" /></NuxtLink>
    <button type="button" :class="icon" aria-haspopup="dialog" :aria-label="helpUnread ? t('Your account. The QuiroFlow team has answered', 'Tu cuenta. Ha respondido el equipo de QuiroFlow') : t('Your account', 'Tu cuenta')" data-cy="top-account" @click="accountOpen = true">
      <span class="relative flex">
        <span v-if="behind" class="absolute -left-[7px] top-0.5 flex h-7 w-7" data-cy="top-account-behind"><AccountPhoto :account="behind" class="text-[10px]" /></span>
        <span class="relative flex h-8 w-8 items-center justify-center overflow-hidden rounded-full bg-surface-subtle text-[12px] font-medium text-ink-700" :class="behind ? 'ring-2 ring-surface' : ''">
          <img v-if="photoUrl" :src="photoUrl" alt="" class="h-full w-full object-cover" />
          <template v-else>{{ initials }}</template>
        </span>
        <span v-if="helpUnread" class="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-brand ring-2 ring-surface" data-cy="help-dot" />
      </span>
    </button>
  </div>
</template>

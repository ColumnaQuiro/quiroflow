<script setup lang="ts">
const store = useAccountStore()
const supabase = useSupabaseClient()
const user = useSupabaseUser()
const { can } = usePermission()
const t = useT()

const menuOpen = ref(false)
const menuRef = ref<HTMLElement | null>(null)
const referFriendsOpen = ref(false)

// What used to be elsewhere and lives here since 5 Dec 2026 (canvas
// WpY2444XemkX7Rz3JaokXj), to keep the sidebar to the clinic's work and the
// top bar to icons: Novedades (it was a top-bar button), Personal and
// Registro de jornada (sidebar rows). "Turno de caja" went the other way, to
// the calendar's cash panel, where the cash is counted.
const { unread: newsUnread } = useProductNews()
const { unreadTotal: teamUnread } = useTeamChat()
// The news count comes from a login's metadata and today's date, which the
// server render cannot be trusted to agree on with the browser.
const hydrated = ref(false)
onMounted(() => (hydrated.value = true))
const newsCount = computed(() => (hydrated.value && store.isOwner ? newsUnread.value.length : 0))
// Team chat is the Inbox's "Equipo" switch. Someone without the Inbox (a
// practitioner, by default) has no switch to reach it from, so it is here.
const teamChatHere = computed(() => !can('inbox_access'))
const teamCount = computed(() => (teamChatHere.value ? teamUnread.value : 0))

const initials = computed(() => {
  const name = store.teamMember?.full_name ?? ''
  return nameInitials(name) || '?'
})
const photoUrl = computed(() => {
  const path = store.teamMember?.photo_storage_path
  if (!path) return null
  return supabase.storage.from('team-member-photos').getPublicUrl(path).data.publicUrl
})
// Privacy and appearance live here since 28 Dec 2026: few people touch them,
// and the top bar keeps to what is used all day. The theme is saved to the
// team member as well as the browser, so it follows them to another computer.
const { privacy, setPrivacy } = useAppPrivacy()
const { preference, setPreference } = useTheme()
const themeOptions = computed(() => [
  { value: 'light' as const, label: t('Light', 'Claro'), icon: 'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4' },
  { value: 'dark' as const, label: t('Dark', 'Oscuro'), icon: 'M19.5 14A8 8 0 0 1 10 4.5a8 8 0 1 0 9.5 9.5z' },
  { value: 'system' as const, label: t('As the computer', 'Como el ordenador'), icon: 'M5.5 4.5h13a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM9 20h6M12 16.5V20' },
])
async function chooseTheme(value: 'light' | 'dark' | 'system') {
  setPreference(value)
  const tm = store.teamMember
  if (!tm || tm.theme_preference === value) return
  tm.theme_preference = value
  await supabase.from('team_members').update({ theme_preference: value }).eq('id', tm.id)
}

const roleLine = computed(() => (store.teamMember?.is_owner ? t('Owner', 'Propietario') : store.teamMember?.role === 'front_desk' ? t('Front Desk', 'Recepción') : t('Practitioner', 'Profesional')))

function onDocumentClick(e: MouseEvent) {
  if (menuOpen.value && menuRef.value && !menuRef.value.contains(e.target as Node)) {
    menuOpen.value = false
  }
}
onMounted(() => document.addEventListener('click', onDocumentClick))
onUnmounted(() => document.removeEventListener('click', onDocumentClick))

// Other accounts kept on this browser, to change to without signing out
// (composables/useSavedLogins.ts). Read in the browser only: the list lives
// in its storage.
const { others: otherLogins, busy: switching, keepCurrentIfKeeping, addAnother, switchTo, forgetCurrent } = useSavedLogins()
onMounted(() => void keepCurrentIfKeeping())

async function signOut() {
  // The login leaves this browser's kept accounts with its session; any
  // others stay, and /login offers them.
  await forgetCurrent()
  // This device only. The default, scope 'global', also signed the person
  // out of every other phone and browser; the web's Account page keeps a
  // separate "sign out of other devices".
  await supabase.auth.signOut({ scope: 'local' })
  // The module clears this on SIGNED_OUT, but a getClaims() of its still in
  // flight can put the old claims back; see middleware/account.global.ts.
  user.value = null
  store.reset()
  await navigateTo('/login')
}
</script>

<template>
  <div ref="menuRef" class="relative">
    <button
      type="button"
      data-testid="account-menu-trigger"
      :aria-label="t('Account', 'Cuenta')"
      :aria-expanded="menuOpen"
      class="flex h-9 items-center gap-2 rounded-ctl pl-1 pr-2 text-left touch:h-11"
      :class="menuOpen ? 'bg-surface-sidebarHover' : 'hover:bg-surface-sidebarHover'"
      @click="menuOpen = !menuOpen"
    >
      <span class="relative flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-brand text-[11px] font-semibold text-brand-on">
        <img v-if="photoUrl" :src="photoUrl" class="h-full w-full rounded-full object-cover" alt="" />
        <template v-else>{{ initials }}</template>
        <!-- Something unread behind this menu: news, or team messages for
        someone without the Inbox. -->
        <span v-if="newsCount || teamCount" data-cy="account-menu-dot" class="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full border-2 border-surface bg-brand" />
      </span>
      <span class="hidden min-w-0 flex-col items-start sm:flex">
        <span class="max-w-[140px] truncate text-[12.5px] font-normal leading-tight text-ink-700">{{ store.teamMember?.full_name }}</span>
        <span class="text-[11px] leading-tight text-ink-muted2">{{ roleLine }}</span>
      </span>
      <svg width="10" height="10" viewBox="0 0 10 10" class="shrink-0 text-ink-faint"><path d="M2 4l3 3 3-3" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" /></svg>
    </button>
    <div v-if="menuOpen" class="absolute right-0 top-full z-40 mt-1 w-max min-w-[180px] rounded-ctl border border-line bg-surface py-1 shadow-popover">
      <NuxtLink to="/account" class="block px-3 py-2 text-left text-[13px] text-ink-500 hover:bg-surface-subtle" @click="menuOpen = false">
        {{ t('Account Settings', 'Ajustes de la cuenta') }}
      </NuxtLink>
      <NuxtLink to="/subscription" class="block px-3 py-2 text-left text-[13px] text-ink-500 hover:bg-surface-subtle" @click="menuOpen = false">
        {{ t('Subscription', 'Suscripción') }}
      </NuxtLink>
      <NuxtLink v-if="store.isOwner" to="/setup" class="block px-3 py-2 text-left text-[13px] text-ink-500 hover:bg-surface-subtle" data-cy="account-menu-setup" @click="menuOpen = false">
        {{ t('Getting set up', 'Puesta en marcha') }}
      </NuxtLink>
      <div class="my-1 h-px bg-line-divider" />
      <NuxtLink v-if="store.isOwner" to="/novedades" class="flex items-center justify-between gap-3 px-3 py-2 text-left text-[13px] text-ink-500 hover:bg-surface-subtle" data-cy="account-menu-news" @click="menuOpen = false">
        {{ t('What’s new', 'Novedades') }}
        <span v-if="newsCount" data-cy="news-unread-count" class="flex h-[18px] min-w-[18px] items-center justify-center rounded-pill bg-brand px-1 tabular-nums text-[11px] font-normal text-brand-on">{{ newsCount }}</span>
      </NuxtLink>
      <NuxtLink v-if="teamChatHere" to="/team-chat" class="flex items-center justify-between gap-3 px-3 py-2 text-left text-[13px] text-ink-500 hover:bg-surface-subtle" data-cy="account-menu-team-chat" @click="menuOpen = false">
        {{ t('Team chat', 'Chat de equipo') }}
        <span v-if="teamCount" class="flex h-[18px] min-w-[18px] items-center justify-center rounded-pill bg-brand px-1 tabular-nums text-[11px] font-normal text-brand-on">{{ teamCount }}</span>
      </NuxtLink>
      <!-- Owners only, as the route is (utils/routePermissions.ts). -->
      <NuxtLink v-if="store.isOwner" to="/personal" class="block px-3 py-2 text-left text-[13px] text-ink-500 hover:bg-surface-subtle" data-cy="account-menu-staff" @click="menuOpen = false">
        {{ t('Staff', 'Personal') }}
      </NuxtLink>
      <!-- Everyone clocks, so everyone has it. -->
      <NuxtLink to="/jornada" class="block px-3 py-2 text-left text-[13px] text-ink-500 hover:bg-surface-subtle" data-cy="account-menu-working-time" @click="menuOpen = false">
        {{ t('Working time', 'Registro de jornada') }}
      </NuxtLink>
      <!-- Out of the sidebar since 7 Dec 2026, which keeps to the clinic's
      work. Desktop only: below lg the bottom bar's sheet has its own. -->
      <button type="button" class="hidden w-full px-3 py-2 text-left text-[13px] text-ink-500 hover:bg-surface-subtle lg:block" data-cy="account-menu-refer" @click="menuOpen = false; referFriendsOpen = true">
        {{ t('Refer Your Friends!', '¡Recomienda a tus amigos!') }}
      </button>
      <div class="border-t border-line-divider py-1">
        <label class="flex cursor-pointer items-center justify-between gap-4 px-3 py-1.5 text-[13px] text-ink-500 hover:bg-surface-subtle touch:py-2.5" :title="t('Hides patients’ names in the whole app', 'Oculta los nombres de los pacientes en toda la aplicación')">
          {{ t('Privacy mode', 'Modo privacidad') }}
          <UiSwitch :model-value="privacy" size="sm" tone="ink" data-cy="account-menu-privacy" @update:model-value="setPrivacy" />
        </label>
        <div class="flex items-center justify-between gap-4 py-0.5 pl-3 pr-2 text-[13px] text-ink-500" data-cy="account-menu-theme">
          {{ t('Appearance', 'Apariencia') }}
          <span class="flex gap-0.5" role="radiogroup" :aria-label="t('Appearance', 'Apariencia')">
            <!-- ui-primitives-ok: a radio drawn as an icon -->
            <button
              v-for="opt in themeOptions"
              :key="opt.value"
              type="button"
              role="radio"
              :aria-checked="preference === opt.value"
              :aria-label="opt.label"
              :title="opt.label"
              :data-cy="`account-theme-${opt.value}`"
              class="flex h-8 w-8 items-center justify-center rounded-ctl touch:h-11 touch:w-11"
              :class="preference === opt.value ? 'bg-surface-subtle2 text-ink-900' : 'text-ink-muted hover:text-ink-900'"
              @click="chooseTheme(opt.value)"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="opt.icon" /></svg>
            </button>
          </span>
        </div>
      </div>
      <!-- Changing account. The other accounts kept on this browser, then
      the way to keep one more. -->
      <div class="border-t border-line-divider py-1" data-cy="account-menu-logins">
        <button
          v-for="login in otherLogins"
          :key="login.userId"
          type="button"
          :disabled="switching"
          data-cy="account-menu-switch"
          class="flex w-full max-w-[260px] flex-col px-3 py-2 text-left hover:bg-surface-subtle disabled:opacity-60"
          @click="switchTo(login.userId)"
        >
          <span class="w-full truncate text-[13px] text-ink-700">{{ login.clinic || login.name || login.email }}</span>
          <span class="w-full truncate text-[11.5px] text-ink-muted2">{{ login.tokens ? login.email : t('Sign in again', 'Vuelve a iniciar sesión') }}</span>
        </button>
        <button type="button" class="block w-full px-3 py-2 text-left text-[13px] text-ink-500 hover:bg-surface-subtle" data-cy="account-menu-add-login" @click="addAnother">
          {{ t('Add another account', 'Añadir otra cuenta') }}
        </button>
      </div>
      <button type="button" class="block w-full border-t border-line-divider px-3 py-2 text-left text-[13px] text-ink-500 hover:bg-surface-subtle" @click="signOut">
        {{ t('Sign out', 'Cerrar sesión') }}
      </button>
    </div>

    <ReferFriendsModal v-if="referFriendsOpen" @close="referFriendsOpen = false" />
  </div>
</template>

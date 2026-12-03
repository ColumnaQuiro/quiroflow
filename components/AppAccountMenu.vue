<script setup lang="ts">
const store = useAccountStore()
const supabase = useSupabaseClient()
const user = useSupabaseUser()
const { can } = usePermission()
const t = useT()

const menuOpen = ref(false)
const menuRef = ref<HTMLElement | null>(null)
const cashShiftOpen = ref(false)

const initials = computed(() => {
  const name = store.teamMember?.full_name ?? ''
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?'
})
const photoUrl = computed(() => {
  const path = store.teamMember?.photo_storage_path
  if (!path) return null
  return supabase.storage.from('team-member-photos').getPublicUrl(path).data.publicUrl
})
// Appearance, below lg only: the theme toggle beside this menu is hidden
// there to keep the phone's top bar to three things. Saved the way
// AppThemeToggle saves it, to the team member as well as the browser.
const { preference, setPreference } = useTheme()
const themeOptions = computed(() => [
  { value: 'light' as const, label: t('Light', 'Claro') },
  { value: 'dark' as const, label: t('Dark', 'Oscuro') },
  { value: 'system' as const, label: t('System', 'Sistema') },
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

async function signOut() {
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
      class="flex h-8 items-center gap-2 rounded-ctl pl-1 pr-2 text-left hover:bg-surface-subtle touch:h-11"
      @click="menuOpen = !menuOpen"
    >
      <span class="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand text-[11px] font-semibold text-brand-on">
        <img v-if="photoUrl" :src="photoUrl" class="h-full w-full object-cover" alt="" />
        <template v-else>{{ initials }}</template>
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
      <button
        v-if="can('payments_allocate')"
        type="button"
        class="block w-full px-3 py-2 text-left text-[13px] text-ink-500 hover:bg-surface-subtle"
        @click="cashShiftOpen = true; menuOpen = false"
      >
        {{ t('Cash shift', 'Turno de caja') }}
      </button>
      <div class="border-t border-line-divider px-3 pb-1 pt-2 lg:hidden" data-cy="account-menu-theme">
        <span class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">{{ t('Appearance', 'Apariencia') }}</span>
        <div class="mt-1.5 flex gap-0.5 rounded-ctl bg-chip-bg p-0.5" role="radiogroup" :aria-label="t('Appearance', 'Apariencia')">
          <button
            v-for="opt in themeOptions"
            :key="opt.value"
            type="button"
            role="radio"
            :aria-checked="preference === opt.value"
            :data-cy="`account-theme-${opt.value}`"
            class="h-9 flex-1 rounded-ctlSm px-2 text-[12.5px] font-normal touch:h-10"
            :class="preference === opt.value ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted'"
            @click="chooseTheme(opt.value)"
          >{{ opt.label }}</button>
        </div>
      </div>
      <button type="button" class="block w-full border-t border-line-divider px-3 py-2 text-left text-[13px] text-ink-500 hover:bg-surface-subtle lg:border-t-0" @click="signOut">
        {{ t('Sign out', 'Cerrar sesión') }}
      </button>
    </div>

    <CashShiftModal v-if="cashShiftOpen" @close="cashShiftOpen = false" />
  </div>
</template>

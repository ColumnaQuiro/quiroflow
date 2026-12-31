<script setup lang="ts">
// Behind the photo, from any tab: what is the person's or the clinic's and is
// not needed with a patient in front -- Informes, Personal, Caja, help,
// settings and signing out. Its head is the pile of photos the other logins
// kept on this phone are changed from (AccountPile.vue).
const t = useT()
const supabase = useSupabaseClient()
const { ask } = useAppConfirm()
const { context, clinics, can } = usePractitionerContext()
const { items } = useStaffNav()
const { others, busy, addAnother, switchTo, switchCovered } = useAppSavedLogins()
const { unread: helpUnread } = useHelp()
const { accountOpen } = useStaffQuick()
const { signOut } = useStaffSignOut()
const route = useRoute()

const photoUrl = (path: string | null | undefined) => (path ? supabase.storage.from('team-member-photos').getPublicUrl(path).data.publicUrl : null)
// The location the app works in, when the account has more than one.
const clinicName = computed(() => (clinics.value.length > 1 ? (clinics.value.find((c) => c.id === context.value?.clinicId)?.name ?? null) : null))
const current = computed(() => ({
  id: context.value?.teamMemberId ?? '',
  name: context.value?.fullName ?? '',
  where: [context.value?.accountName, clinicName.value].filter(Boolean).join(' · '),
  initials: nameInitials(context.value?.fullName ?? '?') || '?',
  photo: photoUrl(context.value?.photoStoragePath),
}))
const accounts = computed(() =>
  others.value.map((l) => ({
    id: l.userId,
    name: l.name || l.email,
    where: l.clinic,
    note: l.tokens ? undefined : t('Asks for password', 'Pide contraseña'),
    initials: nameInitials(l.name || l.email),
    photo: photoUrl(l.photo),
    dim: !l.tokens,
  })),
)
const TRADE_MS = 560
function change(userId: string) {
  const to = accounts.value.find((a) => a.id === userId)
  if (!to) return
  // The sign-in form opens with the address filled in.
  if (to.dim) return void switchTo(userId)
  // The photos trade places first. The cover names the clinic it opens, or the
  // person when both logins are at this one.
  const label = to.where && to.where !== context.value?.accountName ? to.where : to.name
  setTimeout(async () => {
    await switchCovered(userId, { label, initials: to.initials, photo: to.photo })
    accountOpen.value = false
  }, TRADE_MS)
}
// Informes and Personal, for whoever the side menu has them for.
const has = (to: string) => items.value.some((i) => i.to === to)

const rows = computed(() =>
  [
    clinicName.value ? { to: '/profile', cy: 'account-change', label: t('Change clinic', 'Cambiar de clínica'), sub: clinicName.value, icon: 'M4 20.5V9l8-5.5L20 9v11.5M4 20.5h16M9.5 20.5v-6h5v6' } : null,
    has('/reports') ? { to: '/reports', label: t('Reports', 'Informes'), icon: 'M4 20h16M6.5 16.5v-4M10.5 16.5V7M14.5 16.5V10M18.5 16.5V4.5' } : null,
    has('/personal') ? { to: '/personal', label: t('Staff', 'Personal'), icon: 'M3.5 5h17v14h-17zM9 8.5a2 2 0 1 0 0 4a2 2 0 1 0 0-4zM6 16c.4-1.4 1.5-2.2 3-2.2s2.6.8 3 2.2M15 9.5h3M15 13h3' } : null,
    can('payments_allocate') ? { to: '/cash', label: t('Cash', 'Caja'), icon: 'M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z' } : null,
    { to: `/help?from=${encodeURIComponent(route.path)}`, label: t('Help', 'Ayuda'), dot: helpUnread.value, icon: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17zM9.6 9.6a2.5 2.5 0 1 1 3.4 2.4c-.7.3-1 .8-1 1.6M12 16.6h.01' },
    { to: '/profile', label: t('Settings', 'Ajustes'), sub: t('Notifications, language, appearance and security', 'Avisos, idioma, aspecto y seguridad'), icon: 'M3 8h9M18 8h3M3 16h3M12 16h9M15 5.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5zM9 13.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z' },
  ].filter((x): x is NonNullable<typeof x> => !!x),
)

async function leave() {
  accountOpen.value = false
  // At the end of a list tapped in a hurry: asked first.
  const ok = await ask({ title: t('Sign out on this phone?', '¿Cerrar sesión en este móvil?'), confirmLabel: t('Sign out', 'Cerrar sesión'), cancelLabel: t('Cancel', 'Cancelar') })
  if (ok) await signOut()
}
const row = 'flex min-h-14 w-full items-center gap-3.5 border-b border-line-row px-5 py-2 text-left text-[17px] text-ink-900 active:bg-surface-subtle'
const stroke = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'shrink-0 text-ink-700', 'aria-hidden': true } as const
</script>

<template>
  <AppSheet v-if="accountOpen" framed :width="420" :label="t('Your account', 'Tu cuenta')" cy="account-sheet" @close="accountOpen = false">
    <div class="min-h-0 overflow-y-auto" style="padding-bottom: max(env(safe-area-inset-bottom), 1.25rem)">
      <AccountPile :current="current" :others="accounts" can-add :disabled="busy" @pick="change" @add="addAnother" />
      <NuxtLink v-for="r in rows" :key="r.label" :to="r.to" :class="row" :data-cy="r.cy ?? `account-${r.to.split('?')[0]!.slice(1)}`" @click="accountOpen = false">
        <svg v-bind="stroke"><path :d="r.icon" /></svg>
        <span class="min-w-0 flex-1">
          <span class="block">{{ r.label }}</span>
          <span v-if="r.sub" class="block text-[13.5px] text-ink-muted">{{ r.sub }}</span>
        </span>
        <span v-if="r.dot" class="h-2 w-2 shrink-0 rounded-full bg-brand"><span class="sr-only">{{ t('The QuiroFlow team has answered', 'Ha respondido el equipo de QuiroFlow') }}</span></span>
        <AppChevron dir="right" :size="16" class="shrink-0 text-ink-muted" />
      </NuxtLink>
      <button type="button" :class="row" class="border-b-0" data-cy="account-sign-out" @click="leave">
        <svg v-bind="stroke"><path d="M14 4H6.5A2.5 2.5 0 0 0 4 6.5v11A2.5 2.5 0 0 0 6.5 20H14M10 12h10.5M17 8.5l3.5 3.5-3.5 3.5" /></svg>
        {{ t('Sign out', 'Cerrar sesión') }}
      </button>
    </div>
  </AppSheet>
</template>

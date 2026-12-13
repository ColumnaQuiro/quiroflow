<script setup lang="ts">
// Everything that isn't the patient's care: who they're signed in as, and
// the two ways out of the app.
//
// Sign out and Delete account used to sit in the home screen's top bar --
// one of them irreversible, both one tap from a patient trying to read
// their next appointment. Account deletion stays in the app (the app
// stores require an in-app route to it) but it belongs here, behind a
// deliberate step, not on the screen the app opens on.
definePageMeta({ layout: 'patient' })

const user = useSupabaseUser()
watch(user, (u) => { if (!u) navigateTo('/login') }, { immediate: true })

const t = useT()
const supabase = useSupabaseClient()
const { unregister: unregisterPush } = usePushNotifications()
const { ask, notify } = useAppConfirm()
const authedFetch = useAuthedFetch()
const { settings } = usePatientAppInfo()
// The clinic's own name for the app, when it has one (useClinicBrand).
const { brand } = useClinicBrand()
// The login itself, not whoever the family switcher is showing.
const { me: patient, teamMember } = useIdentity()

// The guided tour of Inicio (components/PatientAppTour.vue), again on request.
const tour = usePatientAppTour()

const fullName = computed(() => [patient.value?.first_name, patient.value?.last_name].filter(Boolean).join(' '))
const initials = computed(() =>
  [patient.value?.first_name?.[0], patient.value?.last_name?.[0]].filter(Boolean).join('').toUpperCase(),
)

async function signOut() {
  await unregisterPush()
  clearVisitNoteDrafts()
  // A patient's habit reminders are local to the phone (useHabitReminders).
  await useHabitReminders().clear()
  // Signing out forgets Face ID on this device (composables/useAppLock.ts).
  await useAppLock().forget()
  await useHomeWidget().clear()
  // Off this phone's kept logins (composables/useSavedLogins.ts); any others
  // stay, and /login offers them.
  forgetSavedLoginFor(user.value?.sub)
  await supabase.auth.signOut({ scope: 'local' })
  ;(document.activeElement as HTMLElement | null)?.blur()
  await new Promise((resolve) => setTimeout(resolve, 350))
  await navigateTo('/login')
}

const deletingAccount = ref(false)
async function deleteAccount() {
  const ok = await ask({
    title: t('Delete your account?', '¿Eliminar tu cuenta?'),
    body: t(
        "This removes your login immediately and can't be undone by you.",
        'Esto borra tu acceso de inmediato y no podrás deshacerlo.',
    ),
    confirmLabel: t('Delete account', 'Eliminar cuenta'),
    cancelLabel: t('Cancel', 'Cancelar'),
    danger: true,
  })
  if (!ok) return
  deletingAccount.value = true
  try {
    await authedFetch('/api/account/delete', { method: 'POST' })
  } catch (err: unknown) {
    deletingAccount.value = false
    notify((err as { data?: { statusMessage?: string } })?.data?.statusMessage ?? t('Failed to delete account.', 'No se pudo eliminar la cuenta.'))
    return
  }
  await unregisterPush()
  clearVisitNoteDrafts()
  // A patient's habit reminders are local to the phone (useHabitReminders).
  await useHabitReminders().clear()
  // Signing out forgets Face ID on this device (composables/useAppLock.ts).
  await useAppLock().forget()
  await useHomeWidget().clear()
  // Off this phone's kept logins (composables/useSavedLogins.ts); any others
  // stay, and /login offers them.
  forgetSavedLoginFor(user.value?.sub)
  await supabase.auth.signOut({ scope: 'local' })
  await navigateTo('/login')
}
</script>

<template>
  <PatientScreen :title="t('Account', 'Cuenta')">
    <PatientCard>
      <div class="flex items-center gap-3">
        <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-subtle text-[14px] font-normal text-ink-600">
          {{ initials || '·' }}
        </span>
        <div class="min-w-0">
          <p class="truncate text-[14px] font-normal text-ink-900">{{ fullName || t('Patient', 'Paciente') }}</p>
          <p v-if="brand?.name ?? settings.clinicName" class="truncate text-[12.5px] text-ink-muted">{{ brand?.name ?? settings.clinicName }}</p>
        </div>
      </div>
    </PatientCard>

    <!-- A user who is also staff gets a way across; see
         mobile/pages/index.vue for why both identities are possible. -->
    <NuxtLink
      v-if="teamMember"
      to="/my-day"
      class="mt-3 flex items-center justify-between rounded-card border border-line bg-surface px-4 py-3.5 shadow-card"
    >
      <span class="text-[13.5px] font-normal text-ink-900">{{ t('Switch to practitioner view', 'Cambiar a vista de profesional') }}</span>
      <span class="text-ink-faint"><AppChevron /></span>
    </NuxtLink>

    <!-- Family accounts: whom they manage, and who manages them -->
    <PatientFamilyAccessCard class="mt-3" />

    <LanguageSetting class="mt-3" />
    <ThemeSetting class="mt-3" />
    <FaceIdSetting class="mt-3" />

    <button
      type="button"
      class="mt-3 flex w-full items-center justify-between rounded-card border border-line bg-surface px-4 py-3.5 text-left shadow-card"
      data-cy="patient-tour-replay"
      @click="tour.replay()"
    >
      <span class="text-[13.5px] font-normal text-ink-900">{{ t('Show me around the app', 'Ver el recorrido por la app') }}</span>
      <span class="text-ink-faint"><AppChevron /></span>
    </button>

    <div class="mt-5 space-y-2">
      <AppButton class="w-full" @click="signOut">{{ t('Sign out', 'Cerrar sesión') }}</AppButton>
      <button
        type="button"
        class="w-full py-2.5 text-center text-[13px] text-danger-text disabled:opacity-50"
        :disabled="deletingAccount"
        @click="deleteAccount"
      >
        {{ deletingAccount ? t('Deleting…', 'Eliminando…') : t('Delete account', 'Eliminar cuenta') }}
      </button>
    </div>

    <!-- Under a clinic's own look the app no longer says whose it is anywhere
         else; a patient looking for it in the store needs the name. -->
    <p v-if="brand" class="mt-4 flex items-center justify-center gap-1.5 text-[11.5px] text-ink-faint" data-cy="powered-by">
      <img src="/logo/quiroflow-mark.svg" alt="" class="h-3.5 w-3.5 opacity-70" />
      {{ t('Powered by QuiroFlow', 'Con tecnología de QuiroFlow') }}
    </p>
  </PatientScreen>
</template>

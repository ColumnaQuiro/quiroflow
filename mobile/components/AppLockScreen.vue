<script setup lang="ts">
// Covers the whole app while it is locked (composables/useAppLock.ts) and
// asks for Face ID straight away, as a bank's app does on opening. Nothing of
// the clinic or the patient shows behind it: it is opaque, and above every
// sheet. "Usar contraseña" is a normal sign-in, and forgets Face ID on this
// device -- on a shared iPad the next person's password must not leave the
// previous one's face as the key.
const t = useT()
const lock = useAppLock()
const supabase = useSupabaseClient()
const user = useSupabaseUser()
const failed = ref(false)
// A patient's lock screen is their clinic's when it has its own look
// (useClinicBrand); the staff's, and everyone else's, is QuiroFlow's.
const { brand } = useClinicBrand()

async function tryUnlock() {
  failed.value = !(await lock.unlock())
}
watch(
  () => lock.locked.value,
  (on) => {
    if (on) {
      failed.value = false
      // A beat for the screen to draw before the system sheet covers it.
      setTimeout(tryUnlock, 250)
    }
  },
  { immediate: true },
)

async function usePassword() {
  await lock.forget()
  clearVisitNoteDrafts()
  // A patient's habit reminders are local to the phone (useHabitReminders).
  await useHabitReminders().clear()
  // Off this phone's kept logins too, as any sign-out. The others stay, and
  // the sign-in screen asks for Face ID before opening one of them.
  forgetSavedLoginFor(user.value?.sub)
  await supabase.auth.signOut({ scope: 'local' })
  await navigateTo('/login')
}
</script>

<template>
  <!-- Opaque, in the page's own colour. Not .qf-plane: that class sets
       position: relative after Tailwind and undid `fixed`, so the lock sat
       below the page instead of over it (assets/css/main.css). -->
  <div v-if="lock.locked.value" class="fixed inset-0 z-[100] flex bg-surface-page flex-col items-center justify-center px-8 text-center" style="padding-top: env(safe-area-inset-top); padding-bottom: env(safe-area-inset-bottom)" role="dialog" aria-modal="true" data-cy="app-lock">
    <img v-if="brand?.logoUrl" :src="brand.logoUrl" alt="" class="h-16 w-16 rounded-[18px] object-contain" data-cy="app-lock-clinic-logo" />
    <img v-else src="/logo/quiroflow-app-icon.svg" alt="" class="h-16 w-16 rounded-[18px]" />
    <p class="mt-5 text-[19px] font-semibold tracking-tightTitle text-ink-900">{{ brand?.name ?? 'QuiroFlow' }}</p>
    <p class="mt-1.5 text-[13.5px] text-ink-muted">{{ t(`Unlock with ${lock.label.value} to continue.`, `Desbloquea con ${lock.label.value} para continuar.`) }}</p>
    <AppButton variant="primary" class="mt-7 w-full max-w-xs" data-cy="app-lock-unlock" @click="tryUnlock">
      {{ t(`Use ${lock.label.value}`, `Usar ${lock.label.value}`) }}
    </AppButton>
    <p v-if="failed" role="alert" class="mt-3 text-[12.5px] text-ink-muted">{{ t("It didn't work. Try again, or use your password.", 'No ha funcionado. Inténtalo de nuevo o usa tu contraseña.') }}</p>
    <button type="button" class="mt-4 min-h-11 px-4 text-[14px] font-normal text-brand-text" data-cy="app-lock-password" @click="usePassword">
      {{ t('Use password', 'Usar contraseña') }}
    </button>
  </div>
</template>

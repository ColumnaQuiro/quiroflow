<script setup lang="ts">
definePageMeta({ layout: 'patient' })

const user = useSupabaseUser()
watch(user, (u) => { if (!u) navigateTo('/login') }, { immediate: true })

const t = useT()
const { patient, teamMember, twoFactor, loading, claimError, reload } = useIdentity()

// The patient tabs belong to a signed-in patient. While identity loads, while
// the authenticator code is still owed, or for an account linked to nothing,
// there is nowhere for those tabs to go -- and with them, the two-factor step
// right after the password looked like the inside of the app with a form on
// top. So the patient layout hides its tab bar until this says otherwise.
//
// Not setPageLayout, which this used in 1.5: called while the app is starting
// it sets the layout for every page after it, not just this one, so a staff
// member redirected to /my-day below got the patient tabs after signing in
// and no tabs at all after relaunching the app.
const patientTabs = usePatientTabsVisible()
watchEffect(() => {
  patientTabs.value = !loading.value && twoFactor.value === 'ok' && !!patient.value
})

// Staff with no patient record of their own have nothing to see here, so
// they go straight to their own tabs. A dual-identity user (rare, but the
// schema allows it -- see useIdentity.ts) lands on the patient side and
// crosses over from Account, rather than the app guessing for them.
watch(
  [patient, teamMember, loading],
  ([p, tm, l]) => {
    if (l) return
    if (tm && !p) navigateTo('/my-day')
  },
  { immediate: true },
)

const supabase = useSupabaseClient()
const { unregister: unregisterPush } = usePushNotifications()
async function signOut() {
  await unregisterPush()
  clearVisitNoteDrafts()
  // A patient's habit reminders are local to the phone (useHabitReminders).
  await useHabitReminders().clear()
  // Signing out forgets Face ID on this device (composables/useAppLock.ts).
  await useAppLock().forget()
  // Off this phone's kept logins (composables/useSavedLogins.ts).
  forgetSavedLoginFor(user.value?.sub)
  await supabase.auth.signOut({ scope: 'local' })
  ;(document.activeElement as HTMLElement | null)?.blur()
  await new Promise((resolve) => setTimeout(resolve, 350))
  await navigateTo('/login')
}
</script>

<template>
  <div v-if="loading" class="flex min-h-0 flex-1 items-center justify-center p-6 text-sm text-ink-faint">
    {{ t('Loading…', 'Cargando…') }}
  </div>

  <!-- Signed in with the password, still owes the authenticator code (or
       their clinic requires two-factor and it isn't set up yet). Nothing
       below can load until then -- the database returns no rows for this
       login -- so this is the whole screen. -->
  <OnboardingLayout :trust="false" v-else-if="twoFactor !== 'ok'" embedded>

    <template #heading>
      <h1 class="text-[25px] font-semibold leading-[1.18] tracking-tightTitle text-ink-900">
        {{
          twoFactor === 'verify'
            ? t('Two-factor authentication', 'Verificación en dos pasos')
            : t('Set up two-factor authentication', 'Configura la verificación en dos pasos')
        }}
      </h1>
      <p v-if="twoFactor !== 'verify'" class="mt-2 text-[14.5px] leading-[1.55] text-ink-muted">
        {{ t('Your clinic requires a code from an authenticator app every time you sign in. Set it up once to continue.', 'Tu clínica exige un código de una app de autenticación cada vez que inicias sesión. Configúralo una vez para continuar.') }}
      </p>
    </template>

    <template #form>
      <div class="mt-5">
        <AuthTwoFactorCode v-if="twoFactor === 'verify'" @verified="reload" />
        <AuthTwoFactorEnroll v-else required @enabled="reload" />
        <button type="button" class="mt-6 text-[13.5px] font-normal text-ink-muted" @click="signOut">{{ t('Sign out', 'Cerrar sesión') }}</button>
      </div>
    </template>

  </OnboardingLayout>

  <!-- Signed in, but claim_patient_profile() found no record to link: the
       clinic has a different email on the record, or none, or the same one
       on several, or has it only on a record under 18 by its date of birth
       (a child's, or an adult's with the year mistyped). It used to say only "not linked yet", which reached the
       front desk as "account not created" -- so it names the email it
       looked for and what the clinic has to do, and lets them retry once
       the clinic has. -->
  <div v-else-if="!patient && !teamMember" class="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center" data-cy="account-unlinked">
    <h1 class="text-[17px] font-semibold text-ink-900">
      {{ claimError === 'shared' ? t('Your clinic needs to link your account', 'Tu clínica tiene que vincular tu cuenta') : claimError === 'minor' ? t('Your clinic needs to check your record', 'Tu clínica tiene que revisar tu ficha') : t("We couldn't find your patient record", 'No encontramos tu ficha de paciente') }}
    </h1>
    <p class="max-w-xs text-sm text-ink-muted">
      <template v-if="claimError === 'shared'">{{ t(
        `More than one person at your clinic has ${user?.email ?? 'this email'}, so we cannot tell which record is yours. Ask the clinic to link your account.`,
        `En tu clínica hay varias personas con ${user?.email ?? 'este correo'}, así que no sabemos cuál es tu ficha. Pide en la clínica que vinculen tu cuenta.`,
      ) }}</template>
      <template v-else-if="claimError === 'minor'">{{ t(
        `Your clinic has ${user?.email ?? 'this email'} on a record that is under 18 by its date of birth, so the app can't link it. If it's your record, ask them to check your date of birth, then tap Try again. If it's your child's, ask them to give you access from Family.`,
        `Tu clínica tiene ${user?.email ?? 'este correo'} en una ficha de menor de edad según su fecha de nacimiento, así que la app no puede vincularla. Si es tu ficha, pide que revisen tu fecha de nacimiento y pulsa Volver a intentar. Si es la de tu hijo o hija, pide que te den acceso desde Familia.`,
      ) }}</template>
      <template v-else>{{ t(
        `Your account is created, but your clinic doesn't have ${user?.email ?? 'this email'} on your record. Ask them to add it, then tap Try again.`,
        `Tu cuenta está creada, pero tu clínica no tiene ${user?.email ?? 'este correo'} en tu ficha. Pide que lo añadan y pulsa Volver a intentar.`,
      ) }}</template>
    </p>
    <AppButton @click="reload">{{ t('Try again', 'Volver a intentar') }}</AppButton>
    <AppButton variant="quiet" @click="signOut">{{ t('Sign out', 'Cerrar sesión') }}</AppButton>
  </div>

  <PatientHome v-else-if="patient" :patient-id="patient.id" :patient-first-name="patient.first_name" />
</template>

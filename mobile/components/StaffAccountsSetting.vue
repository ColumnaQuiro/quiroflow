<script setup lang="ts">
// Profile's "Cuentas": the other logins kept on this phone, one tap each, and
// the way to keep one more (composables/useSavedLogins.ts, with the phone's
// own steps in useAppSavedLogins.ts). The web has the same list in the menu
// under the person's name.
//
// Nothing is kept until "Añadir otra cuenta" is tapped here, so a clinic iPad
// that nobody chose to share between logins never holds anyone's session.
const t = useT()
const { others, busy, addAnother, switchTo } = useAppSavedLogins()
</script>

<template>
  <div class="rounded-card border border-line bg-surface shadow-card px-4 py-3.5" data-cy="accounts-setting">
    <p class="text-[13.5px] font-normal text-ink-900">{{ t('Accounts', 'Cuentas') }}</p>
    <p class="mt-0.5 text-[12px] text-ink-muted">
      {{ t('Change to another account without signing out.', 'Cambia a otra cuenta sin cerrar sesión.') }}
    </p>
    <ul v-if="others.length" class="mt-2.5 divide-y divide-line-divider border-y border-line-divider">
      <li v-for="login in others" :key="login.userId">
        <button
          type="button"
          class="flex min-h-12 w-full items-center gap-3 py-2 text-left disabled:opacity-60"
          :disabled="busy"
          data-cy="accounts-switch"
          @click="switchTo(login.userId)"
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[14px] text-ink-900">{{ login.clinic || login.name || login.email }}</span>
            <span class="block truncate text-[12.5px] text-ink-muted">{{ login.tokens ? login.email : t('Sign in again', 'Vuelve a iniciar sesión') }}</span>
          </span>
          <span class="shrink-0 text-ink-faint"><AppChevron /></span>
        </button>
      </li>
    </ul>
    <button
      type="button"
      class="mt-2.5 flex min-h-11 w-full items-center justify-center rounded-ctl border border-line-control px-4 text-[14px] font-normal text-ink-900 disabled:opacity-60"
      :disabled="busy"
      data-cy="accounts-add"
      @click="addAnother"
    >
      {{ t('Add another account', 'Añadir otra cuenta') }}
    </button>
  </div>
</template>

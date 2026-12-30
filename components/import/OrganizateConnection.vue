<script setup lang="ts">
// Organízate has no API: it is read page by page with one of the clinic's own
// logins, which is a centre code, a username and a password. The password is
// write-only, saved to account_secrets through
// /api/import/organizate-connection and never read back; leaving it empty
// keeps the one stored. Saving signs in first.
const t = useT()
const { showToast } = useToast()
const fieldId = useId()
const connection = useOrganizateConnection()

const centre = ref('')
const username = ref('')
const password = ref('')
const loading = ref(true)
const saving = ref(false)
const saveError = ref('')
const disconnecting = ref(false)

async function load() {
  loading.value = true
  const saved = await loadOrganizateConnection(true)
  centre.value = saved?.centre ?? ''
  username.value = saved?.username ?? ''
  loading.value = false
}
onMounted(load)

async function save() {
  saving.value = true
  saveError.value = ''
  try {
    await useStaffFetch('/api/import/organizate-connection', { method: 'PUT', body: { centre: centre.value.trim(), username: username.value.trim(), password: password.value } })
  } catch (e) {
    saving.value = false
    saveError.value = importErrorText(e, t, { en: 'The connection was not saved.', es: 'No se guardó la conexión.' })
    return
  }
  password.value = ''
  await load()
  saving.value = false
  showToast(t('Connected to Organízate', 'Conectado a Organízate'))
}

async function disconnect() {
  saving.value = true
  try {
    await useStaffFetch('/api/import/organizate-connection', { method: 'DELETE' })
    connection.value = null
    centre.value = ''
    username.value = ''
  } catch (e) {
    saveError.value = importErrorText(e, t, { en: 'The connection was not removed.', es: 'No se eliminó la conexión.' })
  }
  saving.value = false
  disconnecting.value = false
}
</script>

<template>
  <div class="max-w-lg">
    <ImportIntro
      :lead="t('QuiroFlow signs in to Organízate and reads its pages, as one of your team would. Nothing in Organízate is changed, sent or deleted.', 'QuiroFlow entra en Organízate y lee sus páginas, como haría alguien de tu equipo. No se cambia, envía ni borra nada en Organízate.')"
      :notes="[
        { title: t('The same three things you sign in with.', 'Los mismos tres datos con los que entras.'), body: t('The centre code, the username and the password. Use a login that sees every patient and the invoices.', 'El código de centro, el usuario y la contraseña. Usa un usuario que vea todos los pacientes y las facturas.') },
      ]"
    />

    <div v-if="loading" class="mt-4 space-y-4">
      <div v-for="i in 3" :key="i" class="space-y-1.5">
        <UiSkeleton class="h-3 w-32 rounded-ctlSm" />
        <UiSkeleton class="h-9 w-full rounded-md" />
      </div>
    </div>
    <form v-else class="mt-4 space-y-4" data-cy="oz-connection" @submit.prevent="save">
      <p v-if="organizateConnected(connection)" class="rounded-ctl border border-success-border bg-success-bg p-3 text-[13px] text-success-text" data-cy="oz-connected">
        {{ t(`Connected to centre ${connection!.centre}.`, `Conectado al centro ${connection!.centre}.`) }}
      </p>
      <div>
        <label :for="`${fieldId}-centre`" class="block text-sm font-normal text-ink-700">{{ t('Centre code', 'Código de centro') }}</label>
        <UiInput :id="`${fieldId}-centre`" v-model="centre" type="text" autocomplete="off" data-cy="oz-centre" class="mt-1 w-full" />
      </div>
      <div>
        <label :for="`${fieldId}-user`" class="block text-sm font-normal text-ink-700">{{ t('Username', 'Usuario') }}</label>
        <UiInput :id="`${fieldId}-user`" v-model="username" type="text" autocomplete="off" data-cy="oz-username" class="mt-1 w-full" />
      </div>
      <div>
        <label :for="`${fieldId}-password`" class="block text-sm font-normal text-ink-700">{{ t('Password', 'Contraseña') }}</label>
        <UiInput
          :id="`${fieldId}-password`" v-model="password" type="password" autocomplete="new-password" data-cy="oz-password"
          :placeholder="connection?.hasPassword ? '••••••••••••' : ''" class="mt-1 w-full"
        />
        <p class="mt-1 text-xs text-ink-muted2">{{ t('Kept encrypted, and only used by the import. Leave it empty to keep the one saved.', 'Se guarda cifrada y solo la usa la importación. Déjala vacía para mantener la guardada.') }}</p>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <UiBtn type="submit" variant="primary" :loading="saving" data-cy="oz-save">
          {{ saving ? t('Checking…', 'Comprobando…') : t('Save and test', 'Guardar y probar') }}
        </UiBtn>
        <UiBtn v-if="connection?.hasPassword" variant="link" tone="danger" size="lg" :disabled="saving" @click="disconnecting = true">
          {{ t('Disconnect', 'Desconectar') }}
        </UiBtn>
      </div>
      <p v-if="saveError" class="text-sm text-danger-text" data-cy="oz-save-error">{{ saveError }}</p>
    </form>

    <UiConfirmDialog
      v-if="disconnecting"
      tone="danger"
      :title="t('Remove the saved Organízate login?', '¿Eliminar el usuario guardado de Organízate?')"
      :confirm-label="t('Disconnect', 'Desconectar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="saving"
      @confirm="disconnect"
      @cancel="disconnecting = false"
    >
      <p class="text-[14px] leading-snug text-ink-700">{{ t('The login and the copy read from Organízate are deleted here. Nothing already imported changes.', 'Se borran aquí el usuario y la copia leída de Organízate. No cambia nada de lo ya importado.') }}</p>
    </UiConfirmDialog>
  </div>
</template>

<script setup lang="ts">
// Mindbody is read through its Public API with QuiroFlow's own developer key
// (on the server), the clinic's site id and the login of one of its staff.
// The password is write-only, saved to account_secrets through
// /api/import/mindbody-connection and never read back; leaving it empty keeps
// the one stored. Saving tries the connection first. Mindbody only lets
// QuiroFlow read a site once the site's owner has approved it through an
// activation link; when Mindbody hands one out, it shows here.
const t = useT()
const { showToast } = useToast()
const fieldId = useId()
const connection = useMindbodyConnection()

const siteId = ref('')
const username = ref('')
const password = ref('')
const loading = ref(true)
const saving = ref(false)
const saveError = ref('')
const activationLink = ref('')
const disconnecting = ref(false)

async function load() {
  loading.value = true
  const saved = await loadMindbodyConnection(true)
  siteId.value = saved?.siteId ?? ''
  username.value = saved?.username ?? ''
  loading.value = false
}
onMounted(load)

async function save() {
  saving.value = true
  saveError.value = ''
  activationLink.value = ''
  try {
    await useStaffFetch('/api/import/mindbody-connection', { method: 'PUT', body: { siteId: siteId.value.trim(), username: username.value.trim(), password: password.value } })
  } catch (e: any) {
    saving.value = false
    saveError.value = importErrorText(e, t, { en: 'The connection was not saved.', es: 'No se guardó la conexión.' })
    const link = e?.data?.data?.activationLink
    activationLink.value = typeof link === 'string' && /^https:\/\//.test(link) ? link : ''
    return
  }
  password.value = ''
  await load()
  saving.value = false
  showToast(t('Connected to Mindbody', 'Conectado a Mindbody'))
}

async function disconnect() {
  saving.value = true
  await useStaffFetch('/api/import/mindbody-connection', { method: 'DELETE' }).catch(() => {})
  connection.value = null
  siteId.value = ''
  username.value = ''
  saving.value = false
  disconnecting.value = false
}
</script>

<template>
  <div class="max-w-lg">
    <ImportIntro
      :lead="t('QuiroFlow reads Mindbody through its official API, with the login of one of your staff. Nothing in Mindbody is changed, sent or deleted.', 'QuiroFlow lee Mindbody con su API oficial, con el usuario de alguien de tu equipo. No se cambia, envía ni borra nada en Mindbody.')"
      :notes="[
        { title: t('The owner approves it once.', 'El propietario lo aprueba una vez.'), body: t('Mindbody only lets QuiroFlow read a site after its owner opens Mindbody\'s activation link and approves it. If it is not approved yet, saving shows the link.', 'Mindbody solo deja a QuiroFlow leer un centro cuando su propietario abre el enlace de activación de Mindbody y lo aprueba. Si aún no está aprobado, al guardar aparece el enlace.') },
        { title: t('No clinical notes.', 'Sin notas clínicas.'), body: t('Mindbody\'s API does not give out SOAP or other clinical notes, so they cannot come over this way. Export them from Mindbody as PDFs and add them to each patient\'s files.', 'La API de Mindbody no da las notas SOAP ni otras notas clínicas, así que no pueden pasarse por aquí. Expórtalas de Mindbody en PDF y añádelas a los archivos de cada paciente.') },
      ]"
    />

    <ol class="mt-4 list-decimal space-y-1.5 pl-5 text-[13.5px] leading-snug text-ink-700">
      <li>{{ t('Find your site id: in Mindbody, it is the number after "studioid=" in the address of your online booking page.', 'Busca el id de tu centro: en Mindbody, es el número que va después de «studioid=» en la dirección de tu página de reservas online.') }}</li>
      <li>{{ t('Use the login of the owner, or of a manager who can view and edit clients and see sales.', 'Usa el usuario del propietario, o de un responsable que pueda ver y editar clientes y ver ventas.') }}</li>
      <li>{{ t('Save and test. If Mindbody asks for the owner\'s approval, open the link that appears, sign in as the owner, approve QuiroFlow, and save again.', 'Guarda y prueba. Si Mindbody pide la aprobación del propietario, abre el enlace que aparece, entra como propietario, aprueba a QuiroFlow y vuelve a guardar.') }}</li>
    </ol>

    <p v-if="connection && !connection.configured" class="mt-4 rounded-ctl border border-warning-border bg-warning-bg p-3 text-[13px] text-warning-text" data-cy="mb-not-configured">
      {{ t('Mindbody is not set up on this QuiroFlow server yet. Contact QuiroFlow.', 'Mindbody aún no está configurado en este servidor de QuiroFlow. Contacta con QuiroFlow.') }}
    </p>

    <div v-if="loading" class="mt-4 space-y-4">
      <div v-for="i in 3" :key="i" class="space-y-1.5">
        <UiSkeleton class="h-3 w-32 rounded-ctlSm" />
        <UiSkeleton class="h-9 w-full rounded-md" />
      </div>
    </div>
    <form v-else class="mt-4 space-y-4" data-cy="mb-connection" @submit.prevent="save">
      <p v-if="mindbodyConnected(connection)" class="rounded-ctl border border-success-border bg-success-bg p-3 text-[13px] text-success-text" data-cy="mb-connected">
        {{ t(`Connected to ${connection!.siteName || connection!.siteId}.`, `Conectado a ${connection!.siteName || connection!.siteId}.`) }}
      </p>
      <div>
        <label :for="`${fieldId}-site`" class="block text-sm font-normal text-ink-700">{{ t('Site id', 'Id del centro') }}</label>
        <input :id="`${fieldId}-site`" v-model="siteId" type="text" inputmode="numeric" placeholder="123456" data-cy="mb-site"
          class="mt-1 w-full rounded-md border border-line-control bg-surface px-3 py-2 text-sm text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand" />
      </div>
      <div>
        <label :for="`${fieldId}-user`" class="block text-sm font-normal text-ink-700">{{ t('Staff username', 'Usuario del equipo') }}</label>
        <input :id="`${fieldId}-user`" v-model="username" type="text" autocomplete="off" data-cy="mb-username"
          class="mt-1 w-full rounded-md border border-line-control bg-surface px-3 py-2 text-sm text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand" />
      </div>
      <div>
        <label :for="`${fieldId}-password`" class="block text-sm font-normal text-ink-700">{{ t('Password', 'Contraseña') }}</label>
        <input :id="`${fieldId}-password`" v-model="password" type="password" autocomplete="new-password" data-cy="mb-password"
          :placeholder="connection?.hasPassword ? '••••••••••••' : ''"
          class="mt-1 w-full rounded-md border border-line-control bg-surface px-3 py-2 text-sm text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand" />
        <p class="mt-1 text-xs text-ink-muted2">{{ t('Kept encrypted, and only used by the import. Leave it empty to keep the one saved.', 'Se guarda cifrada y solo la usa la importación. Déjala vacía para mantener la guardada.') }}</p>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <button type="submit" class="rounded-md bg-brand px-4 py-2 text-sm font-normal text-brand-on hover:bg-brand-hover disabled:opacity-50" :disabled="saving" data-cy="mb-save">
          {{ saving ? t('Checking…', 'Comprobando…') : t('Save and test', 'Guardar y probar') }}
        </button>
        <button v-if="connection?.hasPassword" type="button" class="text-sm font-normal text-danger-text hover:underline" :disabled="saving" @click="disconnecting = true">
          {{ t('Disconnect', 'Desconectar') }}
        </button>
      </div>
      <p v-if="saveError" class="text-sm text-danger-text" data-cy="mb-save-error">{{ saveError }}</p>
      <p v-if="activationLink" class="text-sm text-ink-700" data-cy="mb-activation">
        {{ t('The site\'s owner opens this link, signs in to Mindbody and approves QuiroFlow:', 'El propietario del centro abre este enlace, entra en Mindbody y aprueba a QuiroFlow:') }}
        <a :href="activationLink" target="_blank" rel="noopener noreferrer" class="break-all text-brand hover:underline">{{ activationLink }}</a>
      </p>
    </form>

    <UiConfirmDialog
      v-if="disconnecting"
      tone="danger"
      :title="t('Remove the saved Mindbody login?', '¿Eliminar el usuario guardado de Mindbody?')"
      :confirm-label="t('Disconnect', 'Desconectar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="saving"
      @confirm="disconnect"
      @cancel="disconnecting = false"
    >
      <p class="text-[14px] leading-snug text-ink-700">{{ t('The login and the copy read from Mindbody are deleted here. Nothing already imported changes.', 'Se borran aquí el usuario y la copia leída de Mindbody. No cambia nada de lo ya importado.') }}</p>
    </UiConfirmDialog>
  </div>
</template>

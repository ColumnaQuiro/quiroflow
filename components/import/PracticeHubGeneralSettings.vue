<script setup lang="ts">
// The key is write-only: saved to account_secrets through
// /api/import/practicehub-connection and never read back. Leaving the field
// empty keeps the key already stored.
const user = useSupabaseUser()
const t = useT()
const { showToast } = useToast()

const baseUrl = ref('')
const apiKey = ref('')
const hasStoredKey = ref(false)
// PracticeHub 2.0's API key (phk_...), kept apart from the Classic one.
const v3ApiKey = ref('')
const hasStoredV3Key = ref(false)
const contactEmail = ref('')
const loading = ref(true)
const saving = ref(false)

async function load() {
  loading.value = true
  const saved = await useStaffFetch<{ baseUrl: string | null; contactEmail: string | null; hasKey: boolean; hasV3Key?: boolean }>('/api/import/practicehub-connection').catch(() => null)
  baseUrl.value = saved?.baseUrl ?? ''
  hasStoredKey.value = !!saved?.hasKey
  hasStoredV3Key.value = !!saved?.hasV3Key
  contactEmail.value = saved?.contactEmail ?? user.value?.email ?? ''
  loading.value = false
}
onMounted(load)

// The same rules the server applies (practicehub-connection.put.ts), checked
// here first so the mistake is named beside its field, in the reader's
// language, before anything is sent.
const formError = ref('')
function validate(): string {
  const url = baseUrl.value.trim().replace(/\/$/, '')
  if (url && !/^https:\/\/[^/]+$/i.test(url)) return t('The PracticeHub URL is the https:// address of your PracticeHub, for example https://your-clinic.practicehub.io', 'La URL de PracticeHub es la dirección https:// de tu PracticeHub, por ejemplo https://your-clinic.practicehub.io')
  if (apiKey.value.trim().startsWith('phk_')) return t('That is a PracticeHub API key (it starts with phk_), so it goes in the "PracticeHub API key" field below.', 'Esa es una clave de la PracticeHub API (empieza por phk_), así que va en el campo "Clave de la PracticeHub API" de abajo.')
  if (v3ApiKey.value.trim() && !v3ApiKey.value.trim().startsWith('phk_')) return t('The PracticeHub API key starts with phk_. The Legacy API key goes in the field above.', 'La clave de la PracticeHub API empieza por phk_. La clave de la Legacy API va en el campo de arriba.')
  return ''
}

async function save() {
  formError.value = validate()
  if (formError.value) return
  saving.value = true
  try {
    await useStaffFetch('/api/import/practicehub-connection', {
      method: 'PUT',
      body: { baseUrl: baseUrl.value.trim(), contactEmail: contactEmail.value.trim(), apiKey: apiKey.value.trim(), v3ApiKey: v3ApiKey.value.trim() },
    })
  } catch (e: any) {
    saving.value = false
    showToast(importErrorText(e, t, { en: 'The connection was not saved.', es: 'No se guardó la conexión.' }), 'error')
    return
  }
  saving.value = false
  showToast(t('Connection saved', 'Conexión guardada'))
  if (apiKey.value.trim()) hasStoredKey.value = true
  if (v3ApiKey.value.trim()) hasStoredV3Key.value = true
  apiKey.value = ''
  v3ApiKey.value = ''
  checkResult.value = null
  classicCheck.value = null
  classicCheckError.value = ''
  // Lists held from earlier steps were read through the old connection.
  usePracticeHubReads().forget()

  // The composable's in-memory ref is what every importer tab's connect
  // form actually reads -- refresh it now so every step picks up the change
  // immediately, not just after a reload.
  const conn = usePracticeHubConnection()
  conn.value = baseUrl.value.trim() && hasStoredKey.value ? { baseUrl: baseUrl.value.trim().replace(/\/$/, ''), apiKey: '', appDetails: `QuiroFlow=${contactEmail.value.trim()}` } : null
  // Tested at once, so a wrong key or address is named here, beside the
  // field it was typed in, not by the first step that tries to read.
  if (conn.value) checkClassic()
}

// "Test connection" for the Classic key, which every step reads with: what
// the saved address and key reach, in numbers the clinic recognises. A key
// for another clinic, or one pasted with a character missing, shows itself
// before a step is run.
const classicCheck = ref<{ patients: number | null; appointments: number | null; practitioners: string[] } | null>(null)
const classicCheckError = ref('')
const checkingClassic = ref(false)
const nf = new Intl.NumberFormat('es-ES')
async function checkClassic() {
  checkingClassic.value = true
  classicCheckError.value = ''
  try {
    classicCheck.value = await useStaffFetch('/api/import/practicehub-check')
  } catch (e: any) {
    classicCheck.value = null
    classicCheckError.value = importErrorText(e, t, { en: 'Could not reach PracticeHub with this address and key.', es: 'No se pudo conectar con PracticeHub con esta dirección y clave.' })
  } finally {
    checkingClassic.value = false
  }
}
const classicCheckText = computed(() => {
  const c = classicCheck.value
  if (!c) return ''
  const counts = t(`${nf.format(c.patients ?? 0)} patients · ${nf.format(c.appointments ?? 0)} appointments`, `${nf.format(c.patients ?? 0)} pacientes · ${nf.format(c.appointments ?? 0)} citas`)
  return c.practitioners.length ? `${counts} · ${c.practitioners.join(', ')}` : counts
})

// "Test connection" for the 2.0 key: which account it reaches and how much is
// there, so a key for the wrong clinic shows itself before anything moves.
// GET /me adds who the key is and the account's clock and currency
// (practicehub-v3-check.get.ts).
const checkResult = ref<{
  accountName: string | null
  integrationName?: string | null
  patients: number | null
  carePlans: number | null
  canWrite: boolean
  timezone?: string | null
  currency?: string | null
  timezoneDiffers?: boolean
  clinicTimezones?: string[]
  currencyDiffers?: boolean
} | null>(null)
const checkError = ref('')
const checking = ref(false)
async function checkV3() {
  checking.value = true
  checkError.value = ''
  try {
    checkResult.value = await useStaffFetch('/api/import/practicehub-v3-check')
  } catch (e: any) {
    checkResult.value = null
    checkError.value = importErrorText(e, t, { en: 'Could not reach the PracticeHub API with this key.', es: 'No se pudo conectar con la PracticeHub API con esta clave.' })
  } finally {
    checking.value = false
  }
}

// Asked in an in-app dialog rather than confirm().
const disconnecting = ref(false)
async function disconnect() {
  saving.value = true
  try {
    await useStaffFetch('/api/import/practicehub-connection', { method: 'DELETE' })
  } catch (e: any) {
    saving.value = false
    showToast(importErrorText(e, t, { en: 'The connection was not removed.', es: 'No se eliminó la conexión.' }), 'error')
    return
  }
  saving.value = false
  disconnecting.value = false
  baseUrl.value = ''
  hasStoredKey.value = false
  hasStoredV3Key.value = false
  checkResult.value = null
  classicCheck.value = null
  classicCheckError.value = ''
  usePracticeHubConnection().value = null
  usePracticeHubReads().forget()
  showToast(t('Disconnected', 'Desconectado'))
}

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()
</script>

<template>
  <div class="max-w-md">
    <p class="text-sm text-ink-muted2">
      {{
        t(
          'Save your PracticeHub connection once here and every step after it (Patients, Appointments, Ledger, Bonos and the rest) uses it. There is no need to paste the API key again for each one, or after a page reload.',
          'Guarda aquí tu conexión de PracticeHub una vez y todos los pasos siguientes (Pacientes, Citas, Libro mayor, Bonos y el resto) la usan. No hace falta volver a pegar la clave API en cada uno, ni tras recargar la página.',
        )
      }}
    </p>

    <div v-if="loading" class="mt-4 space-y-4">
      <div v-for="i in 3" :key="i" class="space-y-1.5">
        <UiSkeleton class="h-3 w-32 rounded-ctlSm" />
        <UiSkeleton class="h-9 w-full rounded-md" />
      </div>
    </div>
    <form v-else class="mt-4 space-y-4" @submit.prevent="save">
      <div>
        <label :for="`${fieldId}-baseUrl`" class="block text-sm font-normal text-ink-700">{{ t('PracticeHub URL', 'URL de PracticeHub') }}</label>
        <input :id="`${fieldId}-baseUrl`"
          v-model="baseUrl"
          type="text"
          placeholder="https://your-clinic.practicehub.io"
          class="mt-1 w-full rounded-md border border-line-control bg-surface px-3 py-2 text-sm text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
        />
      </div>
      <div>
        <label :for="`${fieldId}-apiKey`" class="block text-sm font-normal text-ink-700">{{ t('Legacy API key', 'Clave de la Legacy API') }}</label>
        <input :id="`${fieldId}-apiKey`"
          v-model="apiKey"
          type="password"
          autocomplete="off"
          :placeholder="hasStoredKey ? '••••••••••••••••••••' : t('From PracticeHub → Developers → API Keys', 'Desde PracticeHub → Developers → API Keys')"
          class="mt-1 w-full rounded-md border border-line-control bg-surface px-3 py-2 text-sm text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
        />
        <div v-if="hasStoredKey" class="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" class="rounded-md border border-line-control px-3 py-1.5 text-sm font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-50" :disabled="checkingClassic" data-cy="ph-check" @click="checkClassic">
            {{ checkingClassic ? t('Checking…', 'Comprobando…') : t('Test connection', 'Probar conexión') }}
          </button>
          <span v-if="classicCheck" class="text-sm text-success-text" data-cy="ph-check-result">{{ classicCheckText }}</span>
          <span v-else-if="classicCheckError" class="text-sm text-danger-text" data-cy="ph-check-error">{{ classicCheckError }}</span>
        </div>
        <p class="mt-1 text-xs text-ink-muted2">{{ hasStoredKey ? t('A key is saved. Leave this empty to keep it, or paste a new one to replace it. This is the Legacy API key, which every step uses; a key starting with phk_ goes in the PracticeHub API key field below.', 'Hay una clave guardada. Déjalo vacío para conservarla, o pega una nueva para sustituirla. Es la clave de la Legacy API, la que usan todos los pasos; una clave que empieza por phk_ va en el campo Clave de la PracticeHub API de abajo.') : t('The Legacy API key, which every step uses. It does not start with phk_: that one goes in the PracticeHub API key field below.', 'La clave de la Legacy API, la que usan todos los pasos. No empieza por phk_: esa va en el campo Clave de la PracticeHub API de abajo.') }}</p>
      </div>
      <div>
        <label :for="`${fieldId}-v3ApiKey`" class="block text-sm font-normal text-ink-700">{{ t('PracticeHub API key', 'Clave de la PracticeHub API') }}</label>
        <input :id="`${fieldId}-v3ApiKey`"
          v-model="v3ApiKey"
          type="password"
          autocomplete="off"
          data-cy="ph-v3-key"
          :placeholder="hasStoredV3Key ? '••••••••••••••••••••' : 'phk_…'"
          class="mt-1 w-full rounded-md border border-line-control bg-surface px-3 py-2 text-sm text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
        />
        <p class="mt-1 text-xs text-ink-muted2">{{ t('Optional. PracticeHub’s new API, for clinics on PracticeHub 2.0 or about to switch; Patients also reads tags through it. A separate key, starting phk_, from the same Developers → API Keys page.', 'Opcional. La API nueva de PracticeHub, para clínicas en PracticeHub 2.0 o a punto de pasarse; Pacientes también lee las etiquetas con ella. Una clave aparte, que empieza por phk_, de la misma página Developers → API Keys.') }}</p>
        <p class="mt-1 text-xs text-ink-muted2" data-cy="ph-v3-rate-limit">{{ t('PracticeHub allows 120 requests a minute for the whole account, shared by every key you have made there, other integrations included. QuiroFlow reads at about 80 a minute, slows down when that budget runs low, and waits when PracticeHub asks it to. If another integration stalls while a sync runs, that is why: it catches up once the sync ends.', 'PracticeHub permite 120 peticiones por minuto para toda la cuenta, compartidas por todas las claves que hayas creado allí, también las de otras integraciones. QuiroFlow lee a unas 80 por minuto, frena cuando queda poco margen y espera cuando PracticeHub se lo pide. Si otra integración se atasca mientras corre una sincronización, es por eso: se pone al día cuando la sincronización termina.') }}</p>
        <div v-if="hasStoredV3Key" class="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" class="rounded-md border border-line-control px-3 py-1.5 text-sm font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-50" :disabled="checking" data-cy="ph-v3-check" @click="checkV3">
            {{ checking ? t('Checking…', 'Comprobando…') : t('Test connection', 'Probar conexión') }}
          </button>
          <span v-if="checkResult" class="text-sm text-success-text" data-cy="ph-v3-check-result">
            {{ checkResult.accountName }} · {{ t(`${checkResult.patients ?? 0} patients · ${checkResult.carePlans ?? 0} 2.0 care plans`, `${checkResult.patients ?? 0} pacientes · ${checkResult.carePlans ?? 0} planes de cuidados 2.0`) }}
          </span>
          <span v-else-if="checkError" class="text-sm text-danger-text" data-cy="ph-v3-check-error">{{ checkError }}</span>
        </div>
        <dl v-if="checkResult" class="mt-2 divide-y divide-line-row border-y border-line-row text-xs" data-cy="ph-v3-check-me">
          <div v-if="checkResult.integrationName" class="flex justify-between gap-3 py-1.5">
            <dt class="text-ink-muted2">{{ t('API key', 'Clave API') }}</dt>
            <dd class="text-right text-ink-700">{{ checkResult.integrationName }}</dd>
          </div>
          <div class="flex justify-between gap-3 py-1.5">
            <dt class="text-ink-muted2">{{ t('Access', 'Acceso') }}</dt>
            <dd class="text-right text-ink-700">{{ checkResult.canWrite ? t('Read and write', 'Lectura y escritura') : t('Read only', 'Solo lectura') }}</dd>
          </div>
          <div v-if="checkResult.timezone" class="flex justify-between gap-3 py-1.5">
            <dt class="text-ink-muted2">{{ t('Time zone', 'Zona horaria') }}</dt>
            <dd class="text-right text-ink-700">{{ checkResult.timezone }}</dd>
          </div>
          <div v-if="checkResult.currency" class="flex justify-between gap-3 py-1.5">
            <dt class="text-ink-muted2">{{ t('Currency', 'Moneda') }}</dt>
            <dd class="text-right text-ink-700">{{ checkResult.currency }}</dd>
          </div>
        </dl>
        <p v-if="checkResult?.canWrite" class="mt-2 text-xs text-ink-muted2" data-cy="ph-v3-check-write">
          {{ t('QuiroFlow only ever reads with this key. A Read only key, made under Developers → API Keys, is enough and safer.', 'QuiroFlow solo lee con esta clave. Una clave de Solo lectura, creada en Developers → API Keys, basta y es más segura.') }}
        </p>
        <p v-if="checkResult?.timezoneDiffers" class="mt-2 text-xs text-warning-text" data-cy="ph-v3-check-timezone">
          {{ t(`PracticeHub keeps this account on ${checkResult.timezone}, and your clinics here are on ${(checkResult.clinicTimezones ?? []).join(', ')}. Visit times are read in the clinic's time zone, so set the clinic's time zone to match before importing appointments.`, `PracticeHub tiene esta cuenta en ${checkResult.timezone}, y tus clínicas aquí están en ${(checkResult.clinicTimezones ?? []).join(', ')}. Las horas de las visitas se leen en la zona horaria de la clínica, así que ajústala antes de importar citas.`) }}
        </p>
        <p v-if="checkResult?.currencyDiffers" class="mt-2 text-xs text-warning-text" data-cy="ph-v3-check-currency">
          {{ t(`PracticeHub keeps this account's amounts in ${checkResult.currency}, and QuiroFlow reads them as euros. Contact QuiroFlow before importing money.`, `PracticeHub tiene los importes de esta cuenta en ${checkResult.currency}, y QuiroFlow los lee como euros. Contacta con QuiroFlow antes de importar dinero.`) }}
        </p>
      </div>
      <div>
        <label :for="`${fieldId}-contactEmail`" class="block text-sm font-normal text-ink-700">{{ t('Your email', 'Tu correo electrónico') }}</label>
        <input :id="`${fieldId}-contactEmail`"
          v-model="contactEmail"
          type="email"
          class="mt-1 w-full rounded-md border border-line-control bg-surface px-3 py-2 text-sm text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
        />
        <p class="mt-1 text-xs text-ink-muted2">{{ t("Sent as PracticeHub's required app identifier.", 'Se envía como identificador de aplicación requerido por PracticeHub.') }}</p>
      </div>
      <p v-if="formError" class="text-sm text-danger-text" role="alert" data-cy="ph-connection-error">{{ formError }}</p>
      <div class="flex items-center gap-3">
        <button type="submit" class="rounded-md bg-brand px-4 py-2 text-sm font-normal text-brand-on hover:bg-brand-hover disabled:opacity-50" :disabled="saving">
          {{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}
        </button>
        <button v-if="hasStoredKey" type="button" class="text-sm font-normal text-danger-text hover:underline" :disabled="saving" @click="disconnecting = true">
          {{ t('Disconnect', 'Desconectar') }}
        </button>
      </div>
    </form>

    <UiConfirmDialog
      v-if="disconnecting"
      tone="danger"
      :title="t('Remove the saved PracticeHub connection?', '¿Eliminar la conexión guardada de PracticeHub?')"
      :confirm-label="t('Disconnect', 'Desconectar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="saving"
      @confirm="disconnect"
      @cancel="disconnecting = false"
    >
      <p class="text-[14px] leading-snug text-ink-700">{{ t('Both API keys are deleted. Nothing already imported changes; to import again, save the connection again.', 'Se borran las dos claves API. No cambia nada de lo ya importado; para volver a importar, guarda otra vez la conexión.') }}</p>
    </UiConfirmDialog>
  </div>
</template>

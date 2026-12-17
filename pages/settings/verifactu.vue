<script setup lang="ts">
// Settings > VeriFactu: whether this clinic's invoicing records go to the
// AEAT, to which of its services, and the certificate they go with.
//
// Per clinic, because every clinic is its own company: its own NIF, its own
// certificate, its own date to go live. This used to be a deploy-wide
// environment variable, which only ever fitted one clinic.
//
// Owners only (routePermissions, and requireOwner behind every endpoint).

type Mode = 'off' | 'test' | 'live'
type Sender = 'own_certificate' | 'apoderamiento' | 'colaboracion_social'
interface Delegation {
  route: 'apoderamiento' | 'colaboracion_social'
  requestedAt: string
  signedDocumentName: string | null
  signedDocumentUploadedAt: string | null
  acceptedAt: string | null
  signerName: string | null
  hasSignerId: boolean
  returnedAt: string | null
  returnReason: string | null
}
interface Settings {
  mode: Mode
  productionFrom: string | null
  locked: boolean
  company: { nif: string | null; legalName: string | null; address: string | null }
  certificate: {
    type: 'representative' | 'seal'
    subject: string | null
    notAfter: string | null
    updatedAt: string
    hasPassphrase: boolean
    checks: {
      belongsToCompany: boolean | null
      expired: boolean
      passwordOpens: boolean | null
      aeat: { state: 'accepted' | 'refused' | 'aeat-error' | 'unreachable' | 'unused'; at: string | null; message: string | null }
      valid: boolean
    } | null
  } | null
  platformKeyConfigured: boolean
  sender: Sender
  platform: { nif: string | null; legalName: string | null } | null
  isPlatform: boolean
  delegation: Delegation | null
  activity: {
    waiting: number
    parked: number
    testRecords: number
    productionRecords: number
    last: {
      status: string
      notAuthorised: boolean
      kind: 'accepted' | 'accepted-with-warnings' | 'refused' | 'aeat-error' | 'unreachable'
      errorCode: string | null
      errorMessage: string | null
      sentAt: string | null
    } | null
  }
}

const t = useT()
const { showToast } = useToast()

const settings = ref<Settings | null>(null)
const loadError = ref('')
const mode = ref<Mode>('off')
// The day the clinic goes live, as the owner picks it. Midnight in Madrid.
const liveDay = ref('2027-01-01')
const saving = ref(false)

function madridDay(iso: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
}
const todayDay = madridDay(new Date().toISOString())

// VeriFactu used to cost 7,50 EUR a month per location from the live date;
// it is free now (20261120203755_verifactu_free.sql), and saying so where the
// owner picks the date answers the question before it is asked.
const freeText = t(
  'VeriFactu is included in your subscription at no extra cost.',
  'VeriFactu va incluido en tu suscripción, sin coste añadido.',
)

async function load() {
  try {
    settings.value = await useStaffFetch<Settings>('/api/verifactu/settings')
    mode.value = settings.value.mode
    sender.value = settings.value.sender
    if (settings.value.isPlatform) await loadDelegations()
    if (settings.value.productionFrom) liveDay.value = madridDay(settings.value.productionFrom)
  } catch (e: any) {
    loadError.value = e?.data?.statusMessage || e?.message || t('Could not load the VeriFactu settings.', 'No se pudieron cargar los ajustes de VeriFactu.')
  }
}
onMounted(load)

const changed = computed(() => {
  if (!settings.value) return false
  if (mode.value !== settings.value.mode) return true
  return mode.value === 'live' && (!settings.value.productionFrom || liveDay.value !== madridDay(settings.value.productionFrom))
})

// Going live is asked in UiConfirmDialog, which has room to say what cannot
// be taken back and what it costs; confirmGoLive carries on from the answer.
const goLiveAsk = ref(false)
function save() {
  if (!changed.value) return
  if (mode.value === 'live') goLiveAsk.value = true
  else persist()
}
function confirmGoLive() {
  goLiveAsk.value = false
  persist()
}
async function persist() {
  saving.value = true
  try {
    await useStaffFetch('/api/verifactu/settings', { method: 'PUT', body: { mode: mode.value, productionFrom: mode.value === 'live' ? liveDay.value : null } })
    showToast(t('Saved', 'Guardado'))
    await load()
  } catch (e: any) {
    showToast(e?.data?.statusMessage || e?.message || t('Could not save.', 'No se pudo guardar.'), 'error')
  } finally {
    saving.value = false
  }
}

// --- Who sends -----------------------------------------------------------------
// The clinic's own certificate, or QuiroFlow's under one of the two
// authorisations the AEAT accepts. Choosing QuiroFlow files a request; the
// records go with QuiroFlow's certificate once QuiroFlow confirms the
// authorisation, since until then the AEAT refuses every one with 4112.
const sender = ref<Sender>('own_certificate')
const savingSender = ref(false)

// Two choices (canvas 2, 11 Dec 2026): QuiroFlow, recommended, by a signed
// document; or the clinic's own certificate. The apoderamiento IZ860 still
// works end to end -- the server, its steps and the platform's review all keep
// it -- but it is only offered to a clinic already on it: the signed document
// is one step for the clinic, the apoderamiento two at the AEAT and one more
// for QuiroFlow.
const senderOptions = computed(() => [
  {
    value: 'colaboracion_social' as const,
    cy: 'verifactu-sender-colaboracion',
    title: t('QuiroFlow sends for you', 'QuiroFlow envía por ti'),
    text: t('Recommended. You sign a document once and need no certificate.', 'Recomendado. Firmas un documento una vez y no necesitas certificado.'),
  },
  ...(settings.value?.sender === 'apoderamiento'
    ? [
        {
          value: 'apoderamiento' as const,
          cy: 'verifactu-sender-apoderamiento',
          title: t('QuiroFlow sends for you, with an AEAT authorisation', 'QuiroFlow envía por ti, con autorización de la AEAT'),
          text: t('You authorised QuiroFlow in the AEAT’s online office (apoderamiento IZ860).', 'Autorizaste a QuiroFlow en la sede electrónica de la AEAT (apoderamiento IZ860).'),
        },
      ]
    : []),
  {
    value: 'own_certificate' as const,
    cy: 'verifactu-sender-own',
    title: t('Your own certificate', 'Tu propio certificado'),
    text: t('You upload it here and the clinic sends.', 'Lo subes aquí y envía la clínica.'),
  },
])

async function saveSender() {
  if (!settings.value || sender.value === settings.value.sender) return
  savingSender.value = true
  try {
    await useStaffFetch('/api/verifactu/sender', { method: 'PUT', body: { sender: sender.value } })
    showToast(t('Saved', 'Guardado'))
    await load()
  } catch (e: any) {
    showToast(e?.data?.statusMessage || e?.message || t('Could not save.', 'No se pudo guardar.'), 'error')
  } finally {
    savingSender.value = false
  }
}

// --- The signed document (QuiroFlow sends by colaboración social) -------------
// Where it stands (utils/verifactuDelegation.ts): to sign, in review with
// QuiroFlow, returned with a reason, or confirmed. Signing and uploading
// happen in VerifactuSignDialog.
const signOpen = ref(false)
const docState = computed(() => {
  const s = settings.value
  if (!s || s.sender !== 'colaboracion_social' || s.delegation?.route !== 'colaboracion_social') return null
  return delegationState({
    route: 'colaboracion_social',
    requestedAt: s.delegation.requestedAt,
    signedDocumentUploadedAt: s.delegation.signedDocumentUploadedAt,
    acceptedAt: s.delegation.acceptedAt,
    returnedAt: s.delegation.returnedAt,
  })
})
async function onSigned() {
  signOpen.value = false
  await load()
}

async function downloadBlob(url: string, fileName: string) {
  try {
    const blob = await useStaffFetch<Blob>(url, { responseType: 'blob' })
    const href = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = href
    a.download = fileName
    a.click()
    URL.revokeObjectURL(href)
  } catch (e: any) {
    showToast(e?.data?.statusMessage || e?.message || t('Could not download it.', 'No se pudo descargar.'), 'error')
  }
}

// --- QuiroFlow's own account: the clinics it sends for -------------------------
interface PlatformDelegation extends Delegation {
  accountId: string
  clinicName: string | null
  nif: string | null
}

/** Where a clinic's request stands, as QuiroFlow's list says it. */
function platformStateLabel(d: PlatformDelegation) {
  const state = delegationState(d)
  if (state === 'confirmed') return t('Confirmed', 'Confirmado')
  if (state === 'returned') return t('Returned', 'Devuelto')
  if (state === 'to-sign') return t('Waiting for the document', 'Esperando el documento')
  return t('To review', 'Por revisar')
}

// Returning a document asks for the reason, which goes to the clinic.
const returnAsk = ref<PlatformDelegation | null>(null)
const returnReason = ref('')
async function confirmReturn() {
  const d = returnAsk.value
  const reason = returnReason.value.trim()
  if (!d || !reason) return
  returnAsk.value = null
  decidingFor.value = d.accountId
  try {
    await useStaffFetch(`/api/verifactu/delegations/${d.accountId}`, { method: 'PUT', body: { returned: true, reason } })
    returnReason.value = ''
    await loadDelegations()
  } catch (e: any) {
    showToast(e?.data?.statusMessage || e?.message || t('Could not save.', 'No se pudo guardar.'), 'error')
  } finally {
    decidingFor.value = null
  }
}
const delegations = ref<PlatformDelegation[]>([])
const decidingFor = ref<string | null>(null)

async function loadDelegations() {
  try {
    const res = await useStaffFetch<{ delegations: PlatformDelegation[] }>('/api/verifactu/delegations')
    delegations.value = res.delegations
  } catch {
    delegations.value = []
  }
}

// Confirming is asked first (UiConfirmDialog below); withdrawing is not.
const acceptAsk = ref<PlatformDelegation | null>(null)
function confirmAccepted() {
  const d = acceptAsk.value
  if (!d) return
  acceptAsk.value = null
  setAccepted(d, true)
}

async function setAccepted(d: PlatformDelegation, accepted: boolean) {
  decidingFor.value = d.accountId
  try {
    await useStaffFetch(`/api/verifactu/delegations/${d.accountId}`, { method: 'PUT', body: { accepted } })
    await loadDelegations()
  } catch (e: any) {
    showToast(e?.data?.statusMessage || e?.message || t('Could not save.', 'No se pudo guardar.'), 'error')
  } finally {
    decidingFor.value = null
  }
}

function downloadSignedDocument(d: PlatformDelegation, part: 'document' | 'id' = 'document') {
  return downloadBlob(`/api/verifactu/delegations/${d.accountId}/document${part === 'id' ? '?part=id' : ''}`, part === 'id' ? 'dni' : (d.signedDocumentName ?? 'documento-representacion.pdf'))
}

// --- Certificate ---------------------------------------------------------------
const certType = ref<'representative' | 'seal'>('representative')
const certFile = ref<File | null>(null)
const certPassword = ref('')
const uploading = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

function onFile(e: Event) {
  certFile.value = (e.target as HTMLInputElement).files?.[0] ?? null
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

async function uploadCertificate() {
  if (!certFile.value || !certPassword.value) return
  uploading.value = true
  try {
    const fileBase64 = await fileToBase64(certFile.value)
    await useStaffFetch('/api/verifactu/certificate', { method: 'POST', body: { fileBase64, passphrase: certPassword.value, certificateType: certType.value } })
    showToast(t('Certificate saved', 'Certificado guardado'))
    certFile.value = null
    certPassword.value = ''
    if (fileInput.value) fileInput.value.value = ''
    await load()
  } catch (e: any) {
    showToast(e?.data?.statusMessage || e?.message || t('Could not save the certificate.', 'No se pudo guardar el certificado.'), 'error')
  } finally {
    uploading.value = false
  }
}

const daysLeft = computed(() => {
  const notAfter = settings.value?.certificate?.notAfter
  return notAfter ? Math.ceil((new Date(notAfter).getTime() - Date.now()) / 86_400_000) : null
})

// What stops anything being sent right now, in words -- the same conditions
// the sender checks, so the page never says "on" while nothing goes out.
const notSendingBecause = computed(() => {
  const s = settings.value
  if (!s || s.mode === 'off') return null
  if (!s.company.nif) return t('the clinic has no NIF in Invoicing › Fiscal data', 'la clínica no tiene NIF en Facturación › Datos fiscales')
  if (s.sender !== 'own_certificate') {
    if (docState.value === 'to-sign') return t('the signed representation document has not been uploaded', 'no se ha subido el documento de representación firmado')
    if (docState.value === 'returned') return t('QuiroFlow sent the signed document back', 'QuiroFlow ha devuelto el documento firmado')
    // In review: said by the status box itself, not as a fault.
    if (docState.value === 'in-review') return null
    if (!s.delegation?.acceptedAt) return t('QuiroFlow has not confirmed your authorisation yet', 'QuiroFlow aún no ha confirmado tu autorización')
    return null
  }
  if (!s.certificate) return t('no certificate has been uploaded', 'no se ha subido ningún certificado')
  if (!s.certificate.hasPassphrase) return t('the certificate’s password is missing — upload it again', 'falta la contraseña del certificado: vuelve a subirlo')
  if (daysLeft.value !== null && daysLeft.value <= 0) return t('the certificate has expired', 'el certificado ha caducado')
  if (!s.platformKeyConfigured) return t('the platform key is not configured', 'la clave de la plataforma no está configurada')
  return null
})

// The AEAT's status words ("Incorrecto", "transport_error") mean nothing at
// a clinic's front desk; say what happened.
const lastAnswerLabel = computed(() => {
  const kind = settings.value?.activity.last?.kind
  return {
    accepted: t('Accepted', 'Aceptado'),
    'accepted-with-warnings': t('Accepted with warnings', 'Aceptado con avisos'),
    refused: t('Refused', 'Rechazado'),
    'aeat-error': t('AEAT internal error', 'Error interno de la AEAT'),
    unreachable: t('Not reached', 'Sin conexión'),
  }[kind ?? 'unreachable']
})

function formatDateTime(iso: string | null) {
  return iso ? new Date(iso).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { dateStyle: 'medium', timeStyle: 'short' }) : '—'
}

// --- the page's summary: one status box, then the company it names ---------
function madridDate(iso: string) {
  return new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { timeZone: 'Europe/Madrid', day: 'numeric', month: 'long', year: 'numeric' })
}
const liveInFuture = computed(() => !!settings.value?.productionFrom && new Date(settings.value.productionFrom).getTime() > Date.now())
const daysToLive = computed(() => (settings.value?.productionFrom ? Math.ceil((new Date(settings.value.productionFrom).getTime() - Date.now()) / 86_400_000) : null))

const status = computed<{ tone: 'warning' | 'neutral' | 'brand' | 'success'; title: string; detail: string } | null>(() => {
  const s = settings.value
  if (!s) return null
  if (docState.value === 'in-review' && s.mode !== 'off') {
    return {
      tone: 'neutral',
      title: t('Document in review', 'Documento en revisión'),
      detail: t(
        `You sent it on ${madridDate(s.delegation!.signedDocumentUploadedAt!)}. We confirm it within one working day, and then everything pending is sent.`,
        `Lo enviaste el ${madridDate(s.delegation!.signedDocumentUploadedAt!)}. Lo confirmamos en un día laborable y entonces se envía todo lo pendiente.`,
      ),
    }
  }
  if (notSendingBecause.value) return { tone: 'warning', title: t('Nothing is being sent yet', 'Todavía no se envía nada'), detail: notSendingBecause.value }
  if (s.mode === 'off') return { tone: 'neutral', title: t('VeriFactu is off', 'VeriFactu está desactivado'), detail: t('Facturas are still recorded and chained, so switching on later sends the whole history.', 'Las facturas se siguen registrando y encadenando, así que al activarlo se envía todo el historial.') }
  if (s.mode === 'test' || liveInFuture.value) {
    return {
      tone: 'brand',
      title: t('Sending to the AEAT’s test service', 'Enviando al servicio de pruebas de la AEAT'),
      detail:
        s.mode === 'live' && s.productionFrom
          ? t(`Goes live on ${madridDate(s.productionFrom)}, in ${daysToLive.value} days.`, `Pasa a producción el ${madridDate(s.productionFrom)}, dentro de ${daysToLive.value} días.`)
          : t('Nothing counts fiscally yet.', 'Todavía nada tiene efecto fiscal.'),
    }
  }
  return { tone: 'success', title: t('Sending to the AEAT', 'Enviando a la AEAT'), detail: s.productionFrom ? t(`Live since ${madridDate(s.productionFrom)}.`, `En producción desde el ${madridDate(s.productionFrom)}.`) : '' }
})
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader title="VeriFactu" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col gap-8" data-cy="verifactu-settings">
          <header class="flex flex-col gap-1.5">
            <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">VeriFactu</h2>
            <p class="text-[13px] leading-snug text-ink-500">
              {{ t('Every factura is recorded and chained. Here you decide whether those records go to the AEAT and with which certificate.', 'Cada factura se registra y se encadena. Aquí decides si esos registros van a la AEAT y con qué certificado.') }}
            </p>
          </header>

          <p v-if="loadError" class="rounded-card border border-danger-border bg-danger-bg px-4 py-3 text-[13px] text-danger-text">{{ loadError }}</p>
          <template v-else-if="!settings">
            <UiSkeleton class="h-24 w-full rounded-card" />
            <UiSkeleton class="h-24 w-full rounded-card" />
            <UiSkeleton class="h-40 w-full rounded-card" />
          </template>

          <template v-else>
            <!-- Where things stand, in one sentence. -->
            <section
              v-if="status"
              aria-labelledby="h-status"
              class="flex flex-wrap items-center gap-4 rounded-ctl border px-5 py-4"
              :class="status.tone === 'warning' ? 'border-danger-border' : 'border-line'"
            >
              <span
                class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                :class="{ 'text-danger-text': status.tone === 'warning', 'text-ink-muted': status.tone === 'neutral' || status.tone === 'brand', 'text-success-text': status.tone === 'success' }"
                aria-hidden="true"
              >
                <svg v-if="status.tone === 'warning'" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 7v6M12 17h.01" /></svg>
                <svg v-else width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z" /><path v-if="status.tone !== 'neutral'" d="M9 12l2 2 4-4" /></svg>
              </span>
              <div class="flex min-w-[240px] flex-1 flex-col gap-1">
                <h3 id="h-status" class="text-[16px] font-medium text-ink-900">{{ status.title }}</h3>
                <p v-if="notSendingBecause" data-cy="verifactu-not-sending" class="text-[13.5px] text-danger-text">{{ t('Nothing is being sent yet:', 'Todavía no se envía nada:') }} {{ notSendingBecause }}.</p>
                <p v-else class="text-[13.5px] text-ink-500">{{ status.detail }}</p>
                <p v-if="docState === 'returned' && settings.delegation?.returnReason" class="text-[13px] text-ink-700" data-cy="verifactu-return-reason">{{ settings.delegation.returnReason }}</p>
              </div>
              <UiBtn v-if="docState === 'to-sign' || docState === 'returned'" variant="primary" data-cy="verifactu-sign-open" @click="signOpen = true">{{ t('Sign the document', 'Firmar el documento') }}</UiBtn>
              <!-- What used to be the Activity section, as a few lines: what is
                   waiting (each one in Informes › Facturas) and the AEAT's last word. -->
              <div class="flex w-full flex-col gap-1 border-t border-line-row pt-3 text-[13px] text-ink-500" data-cy="verifactu-activity">
                <p>
                  <template v-if="settings.activity.waiting">{{ t(`Facturas are still recorded: ${settings.activity.waiting} waiting.`, `Las facturas se siguen registrando: ${settings.activity.waiting} esperando.`) }}</template>
                  <template v-else>{{ t('Nothing waiting to be sent.', 'Nada esperando a enviarse.') }}</template>
                  <NuxtLink to="/reports/facturas?aeat=pending" class="ml-1 text-ink-900 underline underline-offset-[3px]" data-cy="verifactu-waiting-link">{{ t('See in Reports › Facturas', 'Ver en Informes › Facturas') }}</NuxtLink>
                </p>
                <p v-if="settings.activity.parked" class="text-danger-text">{{ t(`${settings.activity.parked} refused 10 or more times.`, `${settings.activity.parked} rechazados 10 veces o más.`) }}</p>
                <p v-if="settings.activity.last">
                  {{ t('Last answer from the AEAT:', 'Última respuesta de la AEAT:') }}
                  <span data-cy="verifactu-last-answer" class="text-ink-900">{{ lastAnswerLabel }}</span>
                  · {{ formatDateTime(settings.activity.last.sentAt) }}<span v-if="settings.activity.last.kind !== 'accepted' && (settings.activity.last.errorCode || settings.activity.last.errorMessage)"> · {{ [settings.activity.last.errorCode, settings.activity.last.errorMessage].filter(Boolean).join(' ') }}</span>
                </p>
                <p v-if="settings.activity.last?.notAuthorised" data-cy="verifactu-not-authorised" class="text-warning-text">
                  {{
                    settings.sender === 'own_certificate'
                      ? t('The AEAT says this certificate is not allowed to send for your company’s NIF. Check it belongs to your company, or that its holder is authorised to represent it.', 'La AEAT indica que este certificado no puede enviar por el NIF de tu empresa. Comprueba que sea de tu empresa o que su titular esté autorizado para representarla.')
                      : t('The AEAT says QuiroFlow is not yet authorised to send for your company. QuiroFlow has been told.', 'La AEAT indica que QuiroFlow aún no está autorizado para enviar por tu empresa. QuiroFlow ya está avisado.')
                  }}
                </p>
              </div>
            </section>

            <!-- The company the records name: edited in Facturación › Datos fiscales. -->
            <NuxtLink to="/settings/invoicing#fiscal" class="flex min-h-[56px] items-center gap-4 border-y border-line-row py-2 hover:bg-surface-subtle" data-cy="verifactu-company">
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="text-[14.5px] text-ink-900">{{ t('Company', 'Empresa') }}</span>
                <span class="truncate text-[13px]" :class="settings.company.nif && settings.company.legalName ? 'text-ink-500' : 'text-warning-text'">
                  {{ [settings.company.legalName || t('No legal name yet', 'Sin razón social'), settings.company.nif || t('No NIF yet', 'Sin NIF')].join(' · ') }}
                </span>
              </span>
              <span class="text-[13px] text-ink-500">{{ t('Fiscal data', 'Datos fiscales') }}</span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-faint3" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
            </NuxtLink>

            <!-- Sending ------------------------------------------------------------>
            <section id="sending" aria-labelledby="h-send" class="scroll-mt-4">
              <h3 id="h-send" class="pb-3 text-[16px] font-medium text-ink-900">{{ t('Sending to the AEAT', 'Envío a la AEAT') }}</h3>
              <fieldset class="flex flex-col" :disabled="settings.locked">
                <legend class="sr-only">{{ t('Sending mode', 'Modo de envío') }}</legend>
                <label
                  v-for="opt in [
                    { value: 'off', cy: 'verifactu-mode-off', title: t('Off', 'Desactivado'), text: t('Nothing is sent. Facturas are still recorded and chained, so switching on later sends the whole history.', 'No se envía nada. Las facturas se siguen registrando y encadenando, así que al activarlo se envía todo el historial.') },
                    { value: 'test', cy: 'verifactu-mode-test', title: t('Test only', 'Solo pruebas'), text: t('The AEAT’s test service. Nothing counts fiscally; use it to check the set-up works.', 'El servicio de pruebas de la AEAT. Nada tiene efecto fiscal; sirve para comprobar que la configuración funciona.') },
                    { value: 'live', cy: 'verifactu-mode-live', title: t('Live from a date', 'En producción desde una fecha'), text: t('Test until that day, then the real service. From midnight (Madrid) that day, the first factura starts the real chain.', 'Pruebas hasta ese día y después el servicio real. Desde la medianoche (Madrid) de ese día, la primera factura inicia la cadena real.') },
                  ]"
                  :key="opt.value"
                  class="flex cursor-pointer flex-col gap-1 border-t border-line-row py-3"
                  :class="[mode === opt.value ? '' : 'hover:bg-surface-subtle', settings.locked && opt.value !== 'live' ? 'pointer-events-none opacity-50' : '']"
                >
                  <span class="flex items-center gap-2">
                    <input v-model="mode" type="radio" :value="opt.value" :data-cy="opt.cy" :disabled="settings.locked" class="h-4 w-4 accent-ink-900" />
                    <span class="text-[14.5px] text-ink-900">{{ opt.title }}</span>
                  </span>
                  <span class="pl-6 text-[13px] leading-snug text-ink-500">{{ opt.text }}</span>
                  <input
                    v-if="opt.value === 'live' && mode === 'live'"
                    v-model="liveDay"
                    type="date"
                    data-cy="verifactu-live-date"
                    :aria-label="t('Live from', 'En producción desde')"
                    :min="settings.locked ? undefined : todayDay"
                    :disabled="settings.locked"
                    class="ml-6 mt-1 h-9 w-[180px] touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900"
                  />
                </label>
              </fieldset>
              <!-- Going live cannot be undone, so this one keeps its Save: it
                   asks first, and a radio click is too easy a way to say it. -->
              <div class="flex flex-wrap items-center gap-3 border-y border-line-row py-3">
                <span v-if="settings.locked" data-cy="verifactu-locked" class="flex-1 text-[13px] text-ink-500">
                  {{ t(`Live since ${liveDay}. The AEAT holds this clinic’s real chain, so the date is fixed and VeriFactu stays on.`, `En producción desde el ${liveDay}. La AEAT tiene la cadena real de esta clínica, así que la fecha es fija y VeriFactu permanece activo.`) }}
                </span>
                <span v-else data-cy="verifactu-fee" class="flex-1 text-[13px] text-ink-500">{{ freeText }}</span>
                <UiBtn v-if="!settings.locked" variant="primary" data-cy="verifactu-save" :disabled="!changed || saving" @click="save">
                  {{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}
                </UiBtn>
              </div>
            </section>

            <!-- Who sends ------------------------------------------------------------->
            <section v-if="settings.platform" id="sender" aria-labelledby="h-who" class="scroll-mt-4" data-cy="verifactu-sender">
              <div class="flex items-start gap-3 pb-3">
                <div class="flex-1">
                  <h3 id="h-who" class="text-[16px] font-medium text-ink-900">{{ t('Who sends', 'Quién envía') }}</h3>
                  <p class="mt-1 text-[13px] text-ink-500">{{ t('Records always name you as the issuer. This only decides the certificate.', 'Los registros siempre te nombran como emisor. Esto solo decide el certificado.') }}</p>
                </div>
                <template v-if="settings.sender !== 'own_certificate'">
                  <span v-if="settings.delegation?.acceptedAt" class="text-[13px] text-success-text" data-cy="verifactu-delegation-status">{{ t('Authorised', 'Autorizado') }}</span>
                  <span v-else class="text-[13px] text-warning-text" data-cy="verifactu-delegation-status">{{ t('Waiting for authorisation', 'Pendiente de autorización') }}</span>
                </template>
              </div>
              <fieldset class="flex flex-col">
                <legend class="sr-only">{{ t('Who sends', 'Quién envía') }}</legend>
                <label
                  v-for="opt in senderOptions"
                  :key="opt.value"
                  class="flex cursor-pointer gap-3 border-t border-line-row py-3"
                  :class="sender === opt.value ? '' : 'hover:bg-surface-subtle'"
                >
                  <input v-model="sender" type="radio" :value="opt.value" :data-cy="opt.cy" class="mt-1 h-4 w-4 shrink-0 accent-ink-900" />
                  <span class="flex flex-col gap-0.5">
                    <span class="text-[14.5px] text-ink-900">{{ opt.title }}</span>
                    <span class="text-[13px] leading-snug text-ink-500">{{ opt.text }}</span>
                  </span>
                </label>
                <div v-if="sender !== settings.sender" class="border-t border-line-row pt-3">
                  <UiBtn variant="primary" data-cy="verifactu-sender-save" :disabled="savingSender" @click="saveSender">{{ savingSender ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</UiBtn>
                </div>

                <!-- Route A: the steps at the AEAT, with QuiroFlow's details filled in. -->
                <div v-if="settings.sender === 'apoderamiento' && sender === 'apoderamiento'" class="rounded-ctl bg-surface-subtle px-3.5 py-3 text-[13px] text-ink-700" data-cy="verifactu-apoderamiento-steps">
                  <p class="font-normal text-ink-900">{{ t('What to do at the AEAT', 'Qué hacer en la AEAT') }}</p>
                  <ol class="mt-1.5 list-decimal space-y-1 pl-5">
                    <li>{{ t('Your company’s legal representative, with their certificate, opens the AEAT online office → Registro de Apoderamientos → “Apoderamiento para un trámite concreto”.', 'El representante legal de tu empresa, con su certificado, entra en la sede electrónica de la AEAT → Registro de Apoderamientos → «Apoderamiento para un trámite concreto».') }}</li>
                    <li>
                      {{ t('Authorised party (apoderado):', 'Apoderado:') }}
                      <span class="font-normal" data-cy="verifactu-platform-identity">{{ [settings.platform.legalName, settings.platform.nif].filter(Boolean).join(' · ') }}</span>
                    </li>
                    <li>{{ t('Procedure: IZ860 — “Remisión y consulta de registros de facturación por servicio web” (listed under IVA). Not IZ862 or IZ863: they look alike and the AEAT refuses the records.', 'Trámite: IZ860 — «Remisión y consulta de registros de facturación por servicio web» (en IVA). No IZ862 ni IZ863: se parecen y la AEAT rechaza los registros.') }}</li>
                    <li>{{ t('QuiroFlow then accepts it at the AEAT and confirms it here. Records start going as soon as it does.', 'Después QuiroFlow lo acepta en la AEAT y lo confirma aquí. Los registros empiezan a enviarse en ese momento.') }}</li>
                  </ol>
                </div>

                <!-- Route B: the signed document, as one row. Signing happens in the dialog. -->
                <div v-if="settings.sender === 'colaboracion_social' && sender === 'colaboracion_social'" class="flex flex-wrap items-center gap-3 border-t border-line-row py-3" data-cy="verifactu-colaboracion-steps">
                  <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span class="text-[14.5px] text-ink-900">{{ t('Representation document', 'Documento de representación') }}</span>
                    <span v-if="settings.delegation?.signedDocumentUploadedAt && docState !== 'returned'" class="text-[13px] text-ink-500" data-cy="verifactu-signed-document">
                      {{ settings.delegation.signedDocumentName }} ·
                      <template v-if="settings.delegation.signerName">{{ t(`signed by ${settings.delegation.signerName}`, `firmado por ${settings.delegation.signerName}`) }} · </template>
                      {{ formatDateTime(settings.delegation.signedDocumentUploadedAt) }}<template v-if="settings.delegation.hasSignerId"> · {{ t('with their ID card', 'con su DNI') }}</template>
                    </span>
                    <span v-else class="text-[13px] text-ink-500">
                      {{ t('The AEAT’s model (Anexo I,', 'El modelo de la AEAT (Anexo I,') }}
                      <a href="https://www.boe.es/buscar/doc.php?id=BOE-A-2024-27600" target="_blank" rel="noopener" class="underline underline-offset-[3px] hover:text-ink-900">BOE-A-2024-27600</a>){{ t(', filled in for you to sign.', '), rellenado para que lo firmes.') }}
                    </span>
                  </span>
                  <button
                    v-if="settings.delegation?.signedDocumentUploadedAt && docState !== 'returned'"
                    type="button"
                    :aria-label="t('See the signed document', 'Ver el documento firmado')"
                    :title="t('See the signed document', 'Ver el documento firmado')"
                    data-cy="verifactu-signed-document-view"
                    class="-m-2 p-2 text-ink-muted hover:text-ink-900 touch:-m-3 touch:p-3"
                    @click="downloadBlob('/api/verifactu/delegation-document', settings.delegation.signedDocumentName ?? 'documento-representacion.pdf')"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
                  </button>
                  <button
                    v-if="docState === 'in-review' || docState === 'confirmed'"
                    type="button"
                    class="text-[13px] text-ink-500 underline underline-offset-[3px] hover:text-ink-900"
                    data-cy="verifactu-sign-replace"
                    @click="signOpen = true"
                  >
                    {{ t('Replace', 'Sustituir') }}
                  </button>
                  <p v-if="docState === 'confirmed'" class="w-full text-[12.5px] text-ink-500" data-cy="verifactu-replace-warning">
                    {{ t('Replacing it sends it back to QuiroFlow for confirmation, and nothing is sent to the AEAT for you until it is confirmed again.', 'Sustituirlo lo devuelve a QuiroFlow para confirmarlo, y no se envía nada a la AEAT por ti hasta que se confirme de nuevo.') }}
                  </p>
                </div>

                <p v-if="settings.sender !== 'own_certificate' && settings.delegation?.acceptedAt" class="text-[13px] text-ink-muted">
                  {{ t('QuiroFlow confirmed your authorisation on', 'QuiroFlow confirmó tu autorización el') }} {{ formatDateTime(settings.delegation.acceptedAt) }}.
                </p>
              </fieldset>
            </section>

            <!-- Certificate ------------------------------------------------------------>
            <p v-if="settings.sender !== 'own_certificate'" id="certificate" class="scroll-mt-4 border-y border-line-row py-3 text-[13.5px] text-ink-500" data-cy="verifactu-certificate-by-quiroflow">
              {{ t('Your records are sent with QuiroFlow’s certificate, so you do not need one of your own here.', 'Tus registros se envían con el certificado de QuiroFlow, así que aquí no necesitas uno propio.') }}
            </p>
            <section v-else id="certificate" aria-labelledby="h-cert" class="scroll-mt-4" data-cy="verifactu-certificate">
              <div class="flex items-center gap-2.5 pb-3">
                <h3 id="h-cert" class="flex-1 text-[16px] font-medium text-ink-900">{{ t('Certificate', 'Certificado') }}</h3>
                <span v-if="settings.certificate?.checks?.valid" class="text-[13px] text-success-text" data-cy="verifactu-cert-status">{{ t('Valid', 'Válido') }}</span>
                <span v-else-if="settings.certificate" class="text-[13px] text-warning-text" data-cy="verifactu-cert-status">{{ t('Needs attention', 'Requiere atención') }}</span>
              </div>

              <div v-if="settings.certificate" class="mx-0 flex items-center gap-3.5 rounded-ctl border border-line-row bg-surface-subtle px-3.5 py-3">
                <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl border border-line text-ink-500" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="9" r="5" /><path d="M9 13.5L8 21l4-2 4 2-1-7.5" /></svg>
                </span>
                <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <strong class="truncate text-[14px] text-ink-900">{{ settings.certificate.subject || t('Certificate on file', 'Certificado guardado') }}</strong>
                  <span class="text-[12.5px] text-ink-muted">
                    {{ settings.certificate.type === 'seal' ? t('Seal certificate', 'Certificado de sello') : t('Representative certificate', 'Certificado de representante') }}
                    <template v-if="settings.certificate.notAfter"> · {{ t('expires', 'caduca') }} {{ formatDateTime(settings.certificate.notAfter) }}</template>
                  </span>
                </div>
              </div>
              <p v-else class="px-0 text-[13.5px] text-ink-muted">{{ t('No certificate yet.', 'Todavía no hay certificado.') }}</p>

              <!-- What "valid" is made of, one line each, so a warning says
                   which part is wrong rather than leaving the owner to guess. -->
              <ul v-if="settings.certificate?.checks" data-cy="verifactu-cert-checks" class="flex flex-col gap-2 px-0 pt-3 text-[13.5px]">
                <li class="flex gap-2.5" :class="settings.certificate.checks.belongsToCompany === false ? 'text-danger-text' : 'text-ink-700'">
                  <VerifactuCheckMark :state="settings.certificate.checks.belongsToCompany === false ? 'bad' : settings.certificate.checks.belongsToCompany ? 'good' : 'unknown'" />
                  <span>{{
                    settings.certificate.checks.belongsToCompany === false
                      ? t(`It is not for this company (${settings.company.nif}).`, `No es de esta empresa (${settings.company.nif}).`)
                      : settings.certificate.checks.belongsToCompany
                        ? t(`Issued for this company (${settings.company.nif}).`, `Emitido para esta empresa (${settings.company.nif}).`)
                        : t('Add the NIF in Invoicing to check whose it is.', 'Añade el NIF en Facturación para comprobar de quién es.')
                  }}</span>
                </li>
                <li class="flex gap-2.5" :class="settings.certificate.checks.expired ? 'text-danger-text' : 'text-ink-700'">
                  <VerifactuCheckMark :state="settings.certificate.checks.expired ? 'bad' : 'good'" />
                  <span>{{ settings.certificate.checks.expired ? t('Expired.', 'Caducado.') : t(`In date${daysLeft !== null ? ` — ${daysLeft} days left` : ''}.`, `Vigente${daysLeft !== null ? `: quedan ${daysLeft} días` : ''}.`) }}</span>
                </li>
                <li class="flex gap-2.5" :class="settings.certificate.checks.passwordOpens === false ? 'text-danger-text' : 'text-ink-700'">
                  <VerifactuCheckMark :state="settings.certificate.checks.passwordOpens === false ? 'bad' : settings.certificate.checks.passwordOpens ? 'good' : 'unknown'" />
                  <span>{{
                    settings.certificate.checks.passwordOpens === false
                      ? t('The stored password does not open it. Upload it again with its password.', 'La contraseña guardada no lo abre. Vuelve a subirlo con su contraseña.')
                      : settings.certificate.checks.passwordOpens
                        ? t('The stored password opens it.', 'La contraseña guardada lo abre.')
                        : t('The password cannot be checked until the platform key is configured.', 'La contraseña no se puede comprobar hasta que se configure la clave de la plataforma.')
                  }}</span>
                </li>
                <li data-cy="verifactu-cert-aeat" class="flex gap-2.5" :class="settings.certificate.checks.aeat.state === 'accepted' ? 'text-ink-700' : settings.certificate.checks.aeat.state === 'unused' ? 'text-ink-muted' : 'text-warning-text'">
                  <VerifactuCheckMark :state="settings.certificate.checks.aeat.state === 'accepted' ? 'good' : settings.certificate.checks.aeat.state === 'unused' ? 'unknown' : 'warn'" />
                  <span>
                    <template v-if="settings.certificate.checks.aeat.state === 'accepted'">{{ t('The AEAT has accepted records sent with it', 'La AEAT ha aceptado registros enviados con él') }} ({{ formatDateTime(settings.certificate.checks.aeat.at) }}).</template>
                    <template v-else-if="settings.certificate.checks.aeat.state === 'refused'">
                      {{ t('The AEAT answered, so the connection works, but refused the last record', 'La AEAT respondió, así que la conexión funciona, pero rechazó el último registro') }} ({{ formatDateTime(settings.certificate.checks.aeat.at) }}): {{ settings.certificate.checks.aeat.message }}
                    </template>
                    <template v-else-if="settings.certificate.checks.aeat.state === 'aeat-error'">
                      {{ t('The AEAT answered, so the connection works, but its own service had an internal error', 'La AEAT respondió, así que la conexión funciona, pero su propio servicio tuvo un error interno') }} ({{ formatDateTime(settings.certificate.checks.aeat.at) }}): {{ settings.certificate.checks.aeat.message }}.
                      {{ t('This is on the AEAT’s side; QuiroFlow keeps trying every minute.', 'Es un problema de la AEAT; QuiroFlow sigue intentándolo cada minuto.') }}
                    </template>
                    <template v-else-if="settings.certificate.checks.aeat.state === 'unreachable'">
                      {{ t('Could not reach the AEAT with it', 'No se pudo conectar con la AEAT con él') }} ({{ formatDateTime(settings.certificate.checks.aeat.at) }}): {{ settings.certificate.checks.aeat.message }}
                    </template>
                    <template v-else>{{ t('Nothing has been sent with it yet.', 'Todavía no se ha enviado nada con él.') }}</template>
                  </span>
                </li>
              </ul>

              <div v-if="settings.certificate && (daysLeft !== null && daysLeft <= 30 || !settings.certificate.hasPassphrase)" class="mx-0 mt-3 flex flex-col gap-1 rounded-ctl bg-warning-bg px-3.5 py-2.5 text-[13px] font-normal text-warning-text">
                <span v-if="daysLeft !== null && daysLeft <= 30">{{ daysLeft <= 0 ? t('Expired. Upload the renewed one.', 'Caducado. Sube el renovado.') : t(`Expires in ${daysLeft} days. Upload the renewed one before then.`, `Caduca en ${daysLeft} días. Sube el renovado antes.`) }}</span>
                <span v-if="!settings.certificate.hasPassphrase">{{ t('Its password is not stored here yet. Upload the certificate again with its password.', 'Su contraseña aún no está guardada aquí. Vuelve a subir el certificado con su contraseña.') }}</span>
              </div>

              <p v-if="!settings.platformKeyConfigured" class="mx-0 mt-3 text-[12.5px] text-warning-text">
                {{ t('Certificates cannot be stored until the platform key is configured. This is a one-time setting for QuiroFlow, not for your clinic.', 'No se pueden guardar certificados hasta que se configure la clave de la plataforma. Es un ajuste único de QuiroFlow, no de tu clínica.') }}
              </p>

              <details class="mt-4 border-t border-line" :open="!settings.certificate">
                <summary class="flex min-h-[48px] cursor-pointer list-none items-center gap-2 px-0 text-[13.5px] font-normal text-ink-500 hover:bg-surface-subtle">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
                  {{ settings.certificate ? t('Replace the certificate', 'Sustituir el certificado') : t('Upload a certificate', 'Subir un certificado') }}
                </summary>
                <form class="grid grid-cols-[minmax(0,1fr)] gap-3 px-0 pb-4 sm:grid-cols-2" @submit.prevent="uploadCertificate">
                  <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
                    {{ t('Type', 'Tipo') }}
                    <select v-model="certType" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-2 text-[14px] font-normal text-ink-900">
                      <option value="representative">{{ t('Representative (FNMT “AC Representación”)', 'Representante (FNMT “AC Representación”)') }}</option>
                      <option value="seal">{{ t('Company seal', 'Sello de empresa') }}</option>
                    </select>
                  </label>
                  <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
                    {{ t('File (.p12 or .pfx)', 'Archivo (.p12 o .pfx)') }}
                    <input ref="fileInput" type="file" accept=".p12,.pfx,application/x-pkcs12" data-cy="verifactu-cert-file" class="max-w-full text-[12.5px] font-normal text-ink-muted file:mr-3 file:h-9 file:cursor-pointer file:rounded-ctl file:border file:border-solid file:border-line-control file:bg-surface file:px-3.5 file:text-[13px] file:font-normal file:text-ink-500 hover:file:border-line-controlHover touch:file:h-11" @change="onFile" />
                  </label>
                  <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700 sm:col-span-2">
                    {{ t('Certificate password', 'Contraseña del certificado') }}
                    <input v-model="certPassword" type="password" autocomplete="off" data-cy="verifactu-cert-password" class="h-9 touch:h-11 max-w-[320px] rounded-ctl border border-line-control bg-surface px-3 text-[14px] font-normal" />
                    <span class="text-[12px] font-normal text-ink-muted">{{ t('Checked against the file before it is stored, then kept encrypted. It is never shown again.', 'Se comprueba con el archivo antes de guardarlo y se conserva cifrada. No se vuelve a mostrar.') }}</span>
                  </label>
                  <div class="sm:col-span-2">
                    <UiBtn type="submit" data-cy="verifactu-cert-upload" :disabled="!certFile || !certPassword || uploading || !settings.platformKeyConfigured">
                      {{ uploading ? t('Checking…', 'Comprobando…') : settings.certificate ? t('Replace certificate', 'Sustituir certificado') : t('Upload certificate', 'Subir certificado') }}
                    </UiBtn>
                  </div>
                </form>
              </details>
            </section>

            <!-- QuiroFlow's own account: the clinics it sends for ------------------------->
            <section v-if="settings.isPlatform" aria-labelledby="h-plat" class="overflow-hidden rounded-card border-[1.5px] border-dashed border-line-controlHover" data-cy="verifactu-delegations">
              <div class="px-[18px] pb-3 pt-4">
                <span class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Only QuiroFlow sees this', 'Solo lo ve QuiroFlow') }}</span>
                <h2 id="h-plat" class="mt-1 text-[16px] font-semibold text-ink-900">{{ t(`Clinics QuiroFlow sends for · ${delegations.length}`, `Clínicas por las que envía QuiroFlow · ${delegations.length}`) }}</h2>
                <p class="mt-1 text-[13px] text-ink-muted">
                  {{ t('Confirm a clinic once its IZ860 has been accepted in the AEAT’s office, or its signed document has been checked. Its records then go with this account’s certificate.', 'Confirma una clínica cuando su IZ860 se haya aceptado en la sede de la AEAT, o se haya revisado su documento firmado. Sus registros se envían entonces con el certificado de esta cuenta.') }}
                </p>
              </div>
              <p v-if="!delegations.length" class="border-t border-line bg-surface px-[18px] py-4 text-[13px] text-ink-muted">{{ t('No clinic has asked yet.', 'Ninguna clínica lo ha pedido aún.') }}</p>
              <div v-for="d in delegations" :key="d.accountId" class="flex flex-wrap items-center gap-3 border-t border-line bg-surface px-[18px] py-3" data-cy="verifactu-delegation-row">
                <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <strong class="text-[14.5px] font-medium text-ink-900">{{ d.clinicName || t('Unnamed clinic', 'Clínica sin nombre') }} <span class="font-normal text-ink-muted">· {{ d.nif || t('no NIF', 'sin NIF') }}</span></strong>
                  <span class="text-[12.5px] text-ink-muted">
                    <span data-cy="verifactu-delegation-state" :class="delegationState(d) === 'in-review' ? 'text-ink-900' : delegationState(d) === 'returned' ? 'text-warning-text' : ''">{{ platformStateLabel(d) }}</span>
                    · {{ d.route === 'apoderamiento' ? t('Apoderamiento IZ860', 'Apoderamiento IZ860') : t('Signed document', 'Documento firmado') }}
                    <template v-if="d.signerName"> · {{ t(`signed by ${d.signerName}`, `firmado por ${d.signerName}`) }}</template>
                    · {{ t('asked', 'pedido') }} {{ formatDateTime(d.requestedAt) }}
                    <template v-if="d.signedDocumentUploadedAt"> · {{ t('uploaded', 'subido') }} {{ formatDateTime(d.signedDocumentUploadedAt) }}</template>
                    <template v-if="d.acceptedAt"> · {{ t('confirmed', 'confirmado') }} {{ formatDateTime(d.acceptedAt) }}</template>
                  </span>
                  <span v-if="d.returnReason && delegationState(d) === 'returned'" class="text-[12.5px] text-warning-text">{{ d.returnReason }}</span>
                </div>
                <template v-if="d.route === 'colaboracion_social' && d.signedDocumentUploadedAt">
                  <button type="button" class="text-[13px] text-ink-500 underline underline-offset-[3px] hover:text-ink-900" data-cy="verifactu-delegation-document" @click="downloadSignedDocument(d)">{{ t('Document', 'Documento') }}</button>
                  <button v-if="d.hasSignerId" type="button" class="text-[13px] text-ink-500 underline underline-offset-[3px] hover:text-ink-900" data-cy="verifactu-delegation-id" @click="downloadSignedDocument(d, 'id')">{{ t('ID card', 'DNI') }}</button>
                </template>
                <UiBtn v-if="delegationState(d) === 'in-review' && d.route === 'colaboracion_social'" size="sm" data-cy="verifactu-delegation-return" :disabled="decidingFor === d.accountId" @click="returnAsk = d">{{ t('Return', 'Devolver') }}</UiBtn>
                <UiBtn v-if="!d.acceptedAt" variant="primary" size="sm" data-cy="verifactu-delegation-accept" :disabled="decidingFor === d.accountId || (d.route === 'colaboracion_social' && delegationState(d) !== 'in-review')" @click="acceptAsk = d">{{ t('Confirm', 'Confirmar') }}</UiBtn>
                <UiBtn v-else size="sm" data-cy="verifactu-delegation-withdraw" :disabled="decidingFor === d.accountId" @click="setAccepted(d, false)">{{ t('Withdraw', 'Retirar') }}</UiBtn>
              </div>
            </section>
          </template>
        </div>
      </div>
    </div>

    <UiConfirmDialog
      v-if="goLiveAsk"
      tone="danger"
      :title="t(`Go live on ${liveDay}?`, `¿Pasar a producción el ${liveDay}?`)"
      :confirm-label="t('Go live', 'Pasar a producción')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="confirmGoLive"
      @cancel="goLiveAsk = false"
    >
      <div class="space-y-2 text-[14px] leading-snug text-ink-700" data-cy="verifactu-go-live-dialog">
        <p>{{ t('From midnight that day (Madrid), every factura is sent to the AEAT’s real service.', 'Desde la medianoche de ese día (Madrid), cada factura se envía al servicio real de la AEAT.') }}</p>
        <p class="font-normal text-ink-900">{{ t('Once the first one has gone, the date cannot change and VeriFactu cannot be switched off.', 'Una vez enviada la primera, la fecha no se puede cambiar y VeriFactu no se puede desactivar.') }}</p>
        <p>{{ freeText }}</p>
      </div>
    </UiConfirmDialog>

    <SettingsVerifactuSignDialog
      v-if="signOpen && settings?.platform"
      :company="settings.company"
      :platform="settings.platform"
      :return-reason="docState === 'returned' ? settings.delegation?.returnReason : null"
      @close="signOpen = false"
      @uploaded="onSigned"
    />

    <UiConfirmDialog
      v-if="returnAsk"
      :title="t(`Return the document from ${returnAsk.clinicName ?? returnAsk.nif}?`, `¿Devolver el documento de ${returnAsk.clinicName ?? returnAsk.nif}?`)"
      :confirm-label="t('Return', 'Devolver')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :disabled="!returnReason.trim()"
      @confirm="confirmReturn"
      @cancel="returnAsk = null"
    >
      <label class="flex flex-col gap-1.5 text-[13px] text-ink-700">
        {{ t('What has to change. The clinic’s owners get it by email and see it on their page.', 'Qué hay que cambiar. Los propietarios de la clínica lo reciben por correo y lo ven en su página.') }}
        <textarea v-model="returnReason" rows="3" maxlength="1000" data-cy="verifactu-return-reason-input" class="rounded-ctl border border-line-control bg-surface px-3 py-2 text-[14px] text-ink-900" />
      </label>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="acceptAsk"
      :title="t(`Confirm the authorisation from ${acceptAsk.clinicName ?? acceptAsk.nif}?`, `¿Confirmar la autorización de ${acceptAsk.clinicName ?? acceptAsk.nif}?`)"
      :confirm-label="t('Confirm', 'Confirmar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="confirmAccepted"
      @cancel="acceptAsk = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">
        {{
          acceptAsk.route === 'apoderamiento'
            ? t(`Confirm that QuiroFlow has ACCEPTED the IZ860 apoderamiento from ${acceptAsk.clinicName ?? acceptAsk.nif} in the AEAT’s office. From now on its records are sent with QuiroFlow’s certificate.`, `Confirma que QuiroFlow ha ACEPTADO el apoderamiento IZ860 de ${acceptAsk.clinicName ?? acceptAsk.nif} en la sede de la AEAT. Desde ahora sus registros se envían con el certificado de QuiroFlow.`)
            : t(`Confirm that the signed document and the ID card from ${acceptAsk.clinicName ?? acceptAsk.nif} have been checked. Your confirmation is recorded with your name and the time, and from now on its records are sent with QuiroFlow’s certificate. The clinic’s owners are told by email.`, `Confirma que se han revisado el documento firmado y el DNI de ${acceptAsk.clinicName ?? acceptAsk.nif}. Tu confirmación queda registrada con tu nombre y la hora, y desde ahora sus registros se envían con el certificado de QuiroFlow. Los propietarios de la clínica reciben un correo.`)
        }}
      </p>
    </UiConfirmDialog>
  </div>
</template>

<script setup lang="ts">
// Settings > VeriFactu > «Firmar el documento» (canvas 2): the three steps of
// "QuiroFlow envía por ti". 1, review the data the document is filled with;
// 2, download it filled in and sign it; 3, upload the signed PDF with the
// signer's DNI. Uploading puts it in review and tells QuiroFlow.
//
// The document is the AEAT's own model (Anexo I, BOE-A-2024-27600), whose text
// cannot be changed; only its blanks are filled. Fiscal data comes from
// Facturación › Datos fiscales and is changed there, not here.

const props = defineProps<{
  company: { legalName: string | null; nif: string | null; address: string | null }
  platform: { legalName: string | null; nif: string | null }
  /** Shown when QuiroFlow sent the previous one back. */
  returnReason?: string | null
}>()
const emit = defineEmits<{ close: []; uploaded: [] }>()
const t = useT()
const { showToast } = useToast()

const panel = ref<HTMLElement | null>(null)
useFocusTrap(panel, () => emit('close'))

const isCompany = computed(() => /^[ABCDEFGHJNPQRSUVW]/i.test((props.company.nif ?? '').trim()))
const signerName = ref('')
const signerNif = ref('')
const signerReady = computed(() => !isCompany.value || (signerName.value.trim().length > 2 && signerNif.value.trim().length >= 8))
const fiscalReady = computed(() => !!props.company.legalName && !!props.company.nif)

const downloading = ref(false)
async function download() {
  downloading.value = true
  try {
    const blob = await useStaffFetch<Blob>('/api/verifactu/representation-document', {
      method: 'POST',
      body: { signerName: signerName.value, signerNif: signerNif.value },
      responseType: 'blob',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'documento-representacion-verifactu.pdf'
    a.click()
    URL.revokeObjectURL(url)
  } catch (e: any) {
    showToast(e?.data?.statusMessage || e?.message || t('Could not prepare the document.', 'No se pudo preparar el documento.'), 'error')
  } finally {
    downloading.value = false
  }
}

const docFile = ref<File | null>(null)
const idFile = ref<File | null>(null)
const uploading = ref(false)

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

async function upload() {
  if (!docFile.value || !idFile.value) return
  uploading.value = true
  try {
    const [fileBase64, idFileBase64] = await Promise.all([toBase64(docFile.value), toBase64(idFile.value)])
    await useStaffFetch('/api/verifactu/delegation-document', {
      method: 'POST',
      body: { fileBase64, fileName: docFile.value.name, idFileBase64, idFileName: idFile.value.name, signerName: signerName.value, signerNif: signerNif.value },
    })
    showToast(t('Sent for review', 'Enviado a revisión'))
    emit('uploaded')
  } catch (e: any) {
    showToast(e?.data?.statusMessage || e?.message || t('Could not upload the document.', 'No se pudo subir el documento.'), 'error')
  } finally {
    uploading.value = false
  }
}

const fileClass =
  'max-w-full text-[12.5px] text-ink-muted file:mr-3 file:h-9 file:cursor-pointer file:rounded-ctl file:border file:border-solid file:border-line-control file:bg-surface file:px-3.5 file:text-[13px] file:font-normal file:text-ink-500 hover:file:border-line-controlHover touch:file:h-11'
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-end justify-center bg-scrim/40 p-4 sm:items-center" v-backdrop-close="() => emit('close')">
    <div ref="panel" role="dialog" aria-modal="true" aria-labelledby="vf-sign-title" data-cy="verifactu-sign-dialog" class="flex max-h-full w-full max-w-[560px] flex-col overflow-hidden rounded-card border border-line bg-surface shadow-popover">
      <div class="flex items-start gap-3 px-6 pb-3 pt-6">
        <div class="flex-1">
          <h2 id="vf-sign-title" class="text-[18px] font-semibold text-ink-900">{{ t('Representation document', 'Documento de representación') }}</h2>
          <p class="mt-1 text-[13px] leading-snug text-ink-500">
            {{ t('With it QuiroFlow sends your records to the AEAT on your behalf. It is the AEAT’s official model; its text cannot be changed.', 'Con él QuiroFlow envía tus registros a la AEAT en tu nombre. Es el modelo oficial de la AEAT; el texto no se puede cambiar.') }}
          </p>
        </div>
        <button type="button" :aria-label="t('Close', 'Cerrar')" :title="t('Close', 'Cerrar')" data-cy="verifactu-sign-close" class="-m-2 p-2 text-ink-faint hover:text-ink-600 touch:-m-3 touch:p-3" @click="emit('close')"><UiCloseIcon /></button>
      </div>

      <div class="flex flex-col overflow-y-auto px-6 pb-2">
        <p v-if="returnReason" class="mb-3 border-l-2 border-warning-text py-1 pl-3 text-[13px] text-warning-text" data-cy="verifactu-sign-returned">
          {{ t('QuiroFlow sent the previous one back:', 'QuiroFlow devolvió el anterior:') }} {{ returnReason }}
        </p>

        <!-- 1 · Review the data -->
        <section class="border-t border-line-row py-4">
          <h3 class="flex items-center gap-2.5 text-[14.5px] text-ink-900"><span class="text-ink-muted">1</span>{{ t('Check the details', 'Revisa los datos') }}</h3>
          <p class="mt-1 pl-5 text-[12.5px] text-ink-500">{{ t('They come from Fiscal data. If something is wrong, change it there.', 'Salen de Datos fiscales. Si algo no está bien, cámbialo allí.') }}</p>
          <dl class="mt-2.5 grid grid-cols-[120px_minmax(0,1fr)] gap-x-3 gap-y-1.5 pl-5 text-[13px]">
            <dt class="text-ink-muted">{{ t('Clinic', 'Clínica') }}</dt>
            <dd class="text-ink-900" data-cy="verifactu-sign-company">
              <template v-if="fiscalReady">{{ company.legalName }} · {{ company.nif }}</template>
              <NuxtLink v-else to="/settings/invoicing#fiscal" class="text-warning-text underline underline-offset-[3px]">{{ t('Add the legal name and NIF', 'Añade la razón social y el NIF') }}</NuxtLink>
            </dd>
            <dt class="text-ink-muted">{{ t('Fiscal address', 'Domicilio fiscal') }}</dt>
            <dd class="text-ink-900">{{ company.address || '—' }}</dd>
            <dt class="text-ink-muted">{{ t('On behalf of', 'A favor de') }}</dt>
            <dd class="text-ink-900">{{ [platform.legalName, platform.nif].filter(Boolean).join(' · ') }}</dd>
          </dl>
          <div v-if="isCompany" class="mt-3 grid grid-cols-1 gap-2.5 pl-5 sm:grid-cols-[minmax(0,1fr)_150px]">
            <label class="flex flex-col gap-1 text-[12.5px] text-ink-500">
              {{ t('Who signs (legal representative)', 'Quién firma (representante legal)') }}
              <input v-model="signerName" type="text" autocomplete="name" maxlength="200" data-cy="verifactu-signer-name" class="h-9 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 touch:h-11" />
            </label>
            <label class="flex flex-col gap-1 text-[12.5px] text-ink-500">
              {{ t('Their NIF', 'Su NIF') }}
              <input v-model="signerNif" type="text" maxlength="20" data-cy="verifactu-signer-nif" class="h-9 rounded-ctl border border-line-control bg-surface px-3 text-[14px] uppercase text-ink-900 touch:h-11" />
            </label>
          </div>
        </section>

        <!-- 2 · Sign it -->
        <section class="border-t border-line-row py-4">
          <h3 class="flex items-center gap-2.5 text-[14.5px] text-ink-900"><span class="text-ink-muted">2</span>{{ t('Sign it', 'Fírmalo') }}</h3>
          <p class="mt-1 pl-5 text-[12.5px] leading-snug text-ink-500">
            {{ t('Download the PDF and sign it with your certificate, for example with AutoFirma, or print it and sign by hand. Signed with the company’s certificate it needs no stamp.', 'Descarga el PDF y fírmalo con tu certificado, por ejemplo con AutoFirma, o imprímelo y fírmalo a mano. Si firmas con el certificado de la sociedad no hace falta sello.') }}
          </p>
          <div class="mt-2.5 pl-5">
            <UiBtn data-cy="verifactu-sign-download" :disabled="!fiscalReady || !signerReady || downloading" @click="download">
              {{ downloading ? t('Preparing…', 'Preparando…') : t('Download PDF', 'Descargar PDF') }}
            </UiBtn>
          </div>
        </section>

        <!-- 3 · Upload it -->
        <section class="border-t border-line-row py-4">
          <h3 class="flex items-center gap-2.5 text-[14.5px] text-ink-900"><span class="text-ink-muted">3</span>{{ t('Upload it', 'Súbelo') }}</h3>
          <div class="mt-2.5 flex flex-col gap-3 pl-5">
            <label class="flex flex-col gap-1 text-[12.5px] text-ink-500">
              {{ t('Signed document (PDF)', 'Documento firmado (PDF)') }}
              <input type="file" accept="application/pdf,.pdf" data-cy="verifactu-signed-document-file" :class="fileClass" @change="docFile = ($event.target as HTMLInputElement).files?.[0] ?? null" />
            </label>
            <label class="flex flex-col gap-1 text-[12.5px] text-ink-500">
              {{ t('ID card of the person who signs', 'DNI de quien firma') }}
              <span class="text-ink-muted">{{ t('Both sides, as a PDF or a photo. The document itself asks for it.', 'Por las dos caras, en PDF o foto. Lo pide el propio documento.') }}</span>
              <input type="file" accept="application/pdf,.pdf,image/jpeg,image/png" data-cy="verifactu-signer-id-file" :class="fileClass" @change="idFile = ($event.target as HTMLInputElement).files?.[0] ?? null" />
            </label>
          </div>
        </section>
      </div>

      <div class="flex flex-wrap items-center gap-3 border-t border-line px-6 py-4">
        <p class="min-w-0 flex-1 text-[12.5px] leading-snug text-ink-500">
          {{ t('We review it within one working day. Meanwhile your facturas are still recorded, and everything pending is sent once it is confirmed.', 'Lo revisamos en un día laborable. Mientras, tus facturas se siguen registrando y al confirmarlo se envía todo lo pendiente.') }}
        </p>
        <UiBtn variant="primary" data-cy="verifactu-signed-document-upload" :disabled="!docFile || !idFile || uploading" @click="upload">
          {{ uploading ? t('Sending…', 'Enviando…') : t('Send', 'Enviar') }}
        </UiBtn>
      </div>
    </div>
  </div>
</template>

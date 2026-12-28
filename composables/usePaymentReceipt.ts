import { RECEIPT_METHODS } from '../utils/collabMonth'

// «Justificante»: the photo or PDF of a Bizum, card or bank transfer
// (payment_receipts). Attached at the checkout, before the payment exists, or
// later from the list of the ones missing.
export const RECEIPT_ACCEPT = 'image/*,application/pdf'
const MAX_BYTES = 20 * 1024 * 1024

export function usePaymentReceipts() {
  const supabase = useSupabaseClient()
  const store = useAccountStore()
  const t = useT()
  const { progress, begin, send, end } = useStorageUpload()

  /** Why a file cannot be a receipt, or ''. */
  function problem(file: File) {
    if (!file.type.startsWith('image/') && file.type !== 'application/pdf') return t('Choose a photo or a PDF.', 'Elige una foto o un PDF.')
    return file.size > MAX_BYTES ? t('The file is over 20 MB.', 'El archivo pasa de 20 MB.') : ''
  }
  /** Puts the file up and returns where it is; null when it could not. */
  async function upload(patientId: string | null, file: File): Promise<string | null> {
    const ext = (file.name.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? (file.type === 'application/pdf' ? 'pdf' : 'jpg')).toLowerCase()
    const path = `${store.accountId}/${patientId ?? 'sin-paciente'}/receipts/${crypto.randomUUID()}.${ext}`
    begin([file])
    const { error } = await send('patient-files', path, file)
    end()
    return error ? null : path
  }
  async function link(paymentIds: string[], path: string) {
    if (!paymentIds.length) return true
    const { error } = await supabase
      .from('payment_receipts')
      .upsert(paymentIds.map((payment_id) => ({ payment_id, account_id: store.accountId!, storage_path: path, created_by: store.teamMember?.id ?? null })))
    return !error
  }
  /** From the list of the ones missing: a line's payments, one file. '' when done. */
  async function attach(paymentIds: string[], patientId: string | null, file: File): Promise<string> {
    const why = problem(file)
    if (why) return why
    const path = await upload(patientId, file)
    if (path && (await link(paymentIds, path))) return ''
    return t('Could not upload the receipt. Try again.', 'No se ha podido subir el justificante. Inténtalo de nuevo.')
  }
  /** The path of a payment's receipt, opened in a new tab. */
  async function open(paymentId: string): Promise<boolean> {
    // Opened now, in the click itself: after an await the browser blocks it.
    const tab = window.open('', '_blank')
    const { data: row } = await supabase.from('payment_receipts').select('storage_path').eq('payment_id', paymentId).maybeSingle()
    const { data } = row ? await supabase.storage.from('patient-files').createSignedUrl(row.storage_path, 300) : { data: null }
    if (!data?.signedUrl) {
      tab?.close()
      return false
    }
    if (tab) tab.location.href = data.signedUrl
    else window.location.href = data.signedUrl
    return true
  }
  return { progress, problem, upload, link, attach, open }
}

/**
 * The receipt at the checkout. `before` puts the file up and notes the
 * patient's payments so far; `after` gives it to the ones that have appeared
 * since, whichever way the charge recorded them (one method, several, a bono).
 */
export function useCheckoutReceipt(ctx: { patientId: () => string | null | undefined; methods: () => string[] }) {
  const supabase = useSupabaseClient()
  const store = useAccountStore()
  const t = useT()
  const { progress, problem, upload, link } = usePaymentReceipts()
  const file = ref<File | null>(null)
  const error = ref('')
  let path: string | null = null
  let known = new Set<string>()

  const offered = computed(() => store.collaborators.enabled && ctx.methods().some((m) => RECEIPT_METHODS.includes(m)))
  const missing = computed(() => offered.value && store.collaborators.receiptsRequired && !file.value)

  function choose(next: File | null) {
    error.value = next ? problem(next) : ''
    file.value = error.value ? null : next
    path = null
  }
  const recent = () =>
    supabase.from('payments').select('id, method').eq('patient_id', ctx.patientId()!).order('paid_at', { ascending: false }).order('id').limit(50)

  /** False: do not charge (see `error`). */
  async function before(): Promise<boolean> {
    error.value = ''
    if (missing.value) {
      error.value = t('Attach the receipt to charge.', 'Adjunta el justificante para cobrar.')
      return false
    }
    if (!offered.value || !file.value || !ctx.patientId()) return true
    const [up, { data, error: readError }] = await Promise.all([path ?? upload(ctx.patientId()!, file.value), recent()])
    path = up
    if (!path || readError) {
      error.value = t('Could not upload the receipt, so nothing was charged. Try again.', 'No se ha podido subir el justificante, así que no se ha cobrado. Inténtalo de nuevo.')
      return false
    }
    known = new Set((data ?? []).map((p) => p.id))
    return true
  }
  /** After charging. False: charged, but the receipt is not on the payment. */
  async function after(): Promise<boolean> {
    if (!path) return true
    const { data } = await recent()
    const fresh = (data ?? []).filter((p) => !known.has(p.id) && RECEIPT_METHODS.includes(p.method ?? ''))
    // Nothing was charged: the file stays chosen for the next press.
    if (data && !fresh.length) return true
    if (!data || !(await link(fresh.map((p) => p.id), path))) {
      error.value = t('Charged, but the receipt was not saved. Add it from the list of missing receipts.', 'Cobrado, pero el justificante no se ha guardado. Súbelo desde la lista de justificantes pendientes.')
      return false
    }
    file.value = null
    path = null
    return true
  }
  return { file, error, progress, offered, missing, choose, before, after }
}

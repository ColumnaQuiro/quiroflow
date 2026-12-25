import { formatMoney } from '../utils/money'

export interface UnpaidInvoice { id: string; invoice_number: string; total_cents: number }

// The two links a reply can carry: the clinic's online booking page, and a
// card payment link for one of the patient's unpaid invoices (the same Stripe
// page their own "Pagar" opens). Each comes back as the sentence to put in the
// message box; nothing is ever sent from here. Shared by the Inbox's ··· menu
// (InboxChatActions) and the staff app's + panel (InboxAttachPanel).
//
// Relative imports only: the staff app auto-imports this directory too.
export function useInboxLinks(opts: {
  accountId: () => string
  patientId: () => string | null
  /** Where the clinic's booking page lives (the web's origin; the app's deployed one). */
  baseUrl: () => string
  /** Asks the API for a payment link (the web's own fetch, or the app's). */
  payLink: (invoiceId: string) => Promise<{ url: string; remainingCents: number }>
}) {
  const t = useT()
  const supabase = useSupabaseClient()
  /** Null until read; '' for a clinic with no booking address yet. */
  const slug = ref<string | null>(null)
  const invoices = ref<UnpaidInvoice[] | null>(null)
  const paying = ref<string | null>(null)
  const error = ref('')

  async function loadSlug() {
    if (slug.value !== null) return
    const { data } = await supabase.from('accounts').select('slug').eq('id', opts.accountId()).maybeSingle()
    slug.value = (data as { slug: string | null } | null)?.slug ?? ''
  }
  const bookingUrl = computed(() => (slug.value ? `${opts.baseUrl().replace(/\/$/, '')}/book/${slug.value}` : null))
  const bookingText = () => (bookingUrl.value ? t(`You can book your visit here: ${bookingUrl.value}`, `Puedes reservar tu cita aquí: ${bookingUrl.value}`) : null)

  async function loadInvoices() {
    error.value = ''
    invoices.value = null
    const { data } = await supabase.from('invoices').select('id, invoice_number, total_cents').eq('patient_id', opts.patientId()!).eq('status', 'unpaid').eq('is_refund', false).order('created_at', { ascending: false }).limit(10)
    invoices.value = (data as UnpaidInvoice[] | null) ?? []
  }
  /** The sentence with the link, or null with `error` saying why not. */
  async function payText(inv: UnpaidInvoice): Promise<string | null> {
    paying.value = inv.id
    error.value = ''
    try {
      const { url, remainingCents } = await opts.payLink(inv.id)
      return t(`You can pay invoice ${inv.invoice_number} (${formatMoney(remainingCents)}) here: ${url}`, `Puedes pagar la factura ${inv.invoice_number} (${formatMoney(remainingCents)}) aquí: ${url}`)
    } catch (e) {
      const msg = (e as { data?: { statusMessage?: string }; statusMessage?: string })?.data?.statusMessage ?? (e as { statusMessage?: string })?.statusMessage ?? ''
      error.value = /not configured/i.test(msg)
        ? t('Online payment is not set up for this clinic.', 'El pago online no está configurado en esta clínica.')
        : /settled/i.test(msg)
          ? t('That invoice is already paid.', 'Esa factura ya está pagada.')
          : t("Couldn't create the link. Try again.", 'No se ha podido crear el enlace. Inténtalo de nuevo.')
      return null
    } finally {
      paying.value = null
    }
  }

  return { slug, bookingUrl, bookingText, loadSlug, invoices, loadInvoices, paying, payText, error }
}

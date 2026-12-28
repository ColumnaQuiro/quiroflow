import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import type Stripe from 'stripe'
import { bookMembershipPeriod, countScheduleInstallment, fireMembershipPaymentProcessed } from '~/server/utils/membershipCharges'
import { pushPatientAction, pushTapToPayNotApproved } from '~/server/utils/staffPush'
import { formatMoney } from '~/utils/money'
import { stripeMoneyCurrency } from '~/server/utils/accountMoney'
import { installmentBeingPaid } from '~/utils/bonoInstallments'
import { deliverGiftVoucher, madridToday, type GiftVoucher } from '~/server/utils/giftVouchers'
import { recordAppVisitPayment } from '~/server/utils/appPayments'
import { claimImportedStripePayment, syncStripeSubscription } from '~/server/utils/stripeMembershipSync'

// The subscription events an imported membership follows
// (server/utils/stripeMembershipSync.ts). The Connect webhook in the platform's
// Stripe dashboard, and a legacy clinic's own endpoint, must be sending them.
const SUBSCRIPTION_EVENTS = new Set([
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
])

// The subscription an invoice belongs to, in either shape Stripe sends it.
// Up to 2025-02-24.acacia it is `invoice.subscription`; from 2025-03-31.basil
// on it moved to `invoice.parent.subscription_details.subscription`, and the
// top-level field is gone. Which shape arrives is set by the webhook
// endpoint's API version in the Stripe dashboard, not by the SDK version
// pinned in server/utils/stripe.ts, so both are read. Reading only the old
// one resolved no schedule on a current endpoint and booked nothing at all.
export function stripeInvoiceSubscriptionId(invoice: any): string | null {
  const idOf = (v: unknown) => (typeof v === 'string' ? v : typeof (v as { id?: unknown })?.id === 'string' ? (v as { id: string }).id : null)
  return (
    idOf(invoice?.subscription) ??
    idOf(invoice?.parent?.subscription_details?.subscription) ??
    idOf(invoice?.lines?.data?.[0]?.parent?.subscription_item_details?.subscription) ??
    null
  )
}

// The PaymentIntent that paid an invoice, in either shape: `payment_intent`
// before basil, `payments.data[].payment.payment_intent` after -- and that
// list is only present when Stripe includes it, so null is a normal answer.
export function stripeInvoicePaymentIntentId(invoice: any): string | null {
  const idOf = (v: unknown) => (typeof v === 'string' ? v : typeof (v as { id?: unknown })?.id === 'string' ? (v as { id: string }).id : null)
  const legacy = idOf(invoice?.payment_intent)
  if (legacy) return legacy
  const payments: any[] = invoice?.payments?.data ?? []
  const paid = payments.find((p) => p?.status === 'paid' && p?.payment?.payment_intent) ?? payments.find((p) => p?.payment?.payment_intent)
  return idOf(paid?.payment?.payment_intent)
}

// Shared by both webhook routes: the legacy per-account endpoint
// (webhook/[accountId].post.ts) and the platform-level Connect endpoint
// (webhook.post.ts). Mirrors Stripe's outcome into payment_schedules /
// stripe_payment_events so the app's reports stay in sync -- Stripe does
// the actual charging (Subscription Schedules) on its own.
//
// Every row it reads or writes is filtered by accountId, the account the
// route verified the signature for. The ids it is handed -- metadata, Stripe
// customer, subscription and schedule ids -- come from the event body, and
// on the legacy route that body is signed with a secret the clinic typed in
// itself, so nothing in it may reach another account's rows.
export async function handleStripeEvent(
  supabase: SupabaseClient<Database>,
  accountId: string,
  stripeEvent: Stripe.Event,
  origin: string,
  // The clinic's own Stripe, for the one branch that has to call back into it
  // (a replaced card being detached). Both webhook routes hold one already.
  clinicStripe?: { stripe: Stripe; options: Stripe.RequestOptions },
) {
  async function findSchedule(subscriptionId: string | null) {
    if (!subscriptionId) return null
    const { data } = await supabase
      .from('payment_schedules')
      .select('id, installments_paid, installments_total, package_purchase_id, patient_membership_id, patient_id, origin, created_at')
      .eq('stripe_subscription_id', subscriptionId)
      .eq('account_id', accountId)
      .maybeSingle()
    return data
  }

  // An autopay instalment on a bono is recorded exactly the way one taken at
  // the desk is (BillingTab.recordPackagePayment): a payment ON THE BONO, with
  // no invoice of its own and no credit row.
  //
  // It used to mirror the membership booking (bookMembershipPeriod) -- a paid invoice for the
  // instalment, the payment hung off it, and an account_credits top-up -- which
  // is the bono model 20260914150556 and 0161 retired, and it was the only
  // place still writing it:
  //
  //   - the invoice charged the sessions a second time. Every visit drawn from
  //     the bono raises its own charge at the per-session rate, and that charge
  //     is what the bono money pays. An invoice for the instalment as well
  //     spends the same money once on itself and leaves the visits unpaid --
  //     one patient's migrated Bono 12 showed "88,00 EUR due" for two of its
  //     own sessions after the second half went onto exactly such an invoice;
  //   - the payment named no bono, so utils/bonoOwed never saw it and the card
  //     kept saying the instalment was still owed after Stripe had taken it;
  //   - the credit row restated money the payment already counts, the double
  //     count 0161 offset everywhere else.
  //
  // A membership period is different and keeps its invoice: nothing else
  // charges for it.
  async function recordPackageCharge(patientId: string, packagePurchaseId: string, amountCents: number, paymentIntentId: string | null) {
    const { data: pkg } = await supabase
      .from('package_purchases')
      .select('package_name, price_cents, sessions_total, installments, installment_cents, installment_amounts')
      .eq('id', packagePurchaseId)
      .eq('account_id', accountId)
      .maybeSingle()

    const { data: payment, error: paymentError } = await supabase
      .from('payments')
      .insert({
        account_id: accountId,
        patient_id: patientId,
        invoice_id: null,
        package_purchase_id: packagePurchaseId,
        amount_cents: amountCents,
        method: 'card',
        stripe_payment_intent_id: paymentIntentId,
        purpose: 'bono',
      })
      .select('id')
      .single()
    if (paymentError || !payment) {
      // Nothing was written before it, so there is nothing to take back out.
      console.error('[stripe webhook] bono instalment payment insert failed', packagePurchaseId, paymentError?.message)
      return
    }

    // A bono sold in plazos names the plazo this one is, as the desk does:
    // counted from the money already on the bono, not from the schedule,
    // which knows nothing of a plazo paid in cash before it started.
    let installment: { number: number; of: number } | null = null
    if (pkg?.installments) {
      const { data: earlier } = await supabase
        .from('payments')
        .select('amount_cents')
        .eq('package_purchase_id', packagePurchaseId)
        .eq('account_id', accountId)
        .neq('id', payment.id)
        .or('purpose.is.null,purpose.neq.on_account')
      const paidBeforeCents = (earlier ?? []).reduce((sum, p) => sum + p.amount_cents, 0)
      installment = installmentBeingPaid({ installments: pkg.installments, installmentCents: pkg.installment_cents, installmentAmounts: pkg.installment_amounts }, paidBeforeCents, amountCents)
    }

    // An autopay instalment describes the share of the bono it buys, exactly
    // as one taken at the desk does.
    await issueFacturaServer(supabase, {
      accountId,
      patientId,
      paymentId: payment.id,
      amountCents,
      purpose: 'bono',
      bono: pkg ? { packageName: pkg.package_name, priceCents: pkg.price_cents, sessionsTotal: pkg.sessions_total, installment } : undefined,
      serviceName: pkg?.package_name ?? 'Package',
    })
  }

  if (stripeEvent.type === 'invoice.paid' || stripeEvent.type === 'invoice.payment_failed') {
    const invoice = stripeEvent.data.object as Stripe.Invoice
    const subscriptionId = stripeInvoiceSubscriptionId(invoice)
    const paymentIntentId = stripeInvoicePaymentIntentId(invoice)
    let schedule = await findSchedule(subscriptionId)

    // A subscription made outside QuiroFlow whose created event has not been
    // seen (or arrived before its plan was mapped): its first paid invoice
    // pairs it, when the pairing is safe, and is then booked like any other.
    // One of ours whose subscription id had not been filled in yet is found
    // the same way (the sync fills it from the Subscription Schedule).
    if (!schedule && subscriptionId && stripeEvent.type === 'invoice.paid' && clinicStripe) {
      let sub: Stripe.Subscription | null = null
      try {
        sub = await clinicStripe.stripe.subscriptions.retrieve(subscriptionId, { expand: ['customer'] }, clinicStripe.options)
      } catch (err) {
        // Not readable: nothing is paired, exactly as before this existed.
        console.error('[stripe webhook] could not read the subscription of a paid invoice', subscriptionId, (err as Error).message)
      }
      if (sub) {
        const synced = await syncStripeSubscription(supabase, accountId, sub, { mode: 'auto' })
        if (synced.outcome !== 'pending') schedule = await findSchedule(subscriptionId)
      }
    }

    // An imported subscription books what it charges from when it was paired
    // on: its history is the clinic's old system's to bring (the PracticeHub
    // ledger import), not this webhook's. A day of slack, so the very invoice
    // that paired it, or the one paid as the import screen ran, still counts.
    // Stripe always sends `created`; an event built without it (a replayed
    // fixture) is dated now rather than turning every date below into NaN.
    const paidAtUnix = (invoice.status_transitions?.paid_at as number | null | undefined) ?? stripeEvent.created ?? Math.floor(Date.now() / 1000)
    if (schedule?.origin === 'imported' && stripeEvent.type === 'invoice.paid' && paidAtUnix * 1000 < new Date(schedule.created_at).getTime() - 24 * 60 * 60 * 1000) {
      return
    }

    if (schedule) {
      const status = stripeEvent.type === 'invoice.paid' ? 'paid' : 'failed'

      // Stripe delivers at least once, not exactly once: a timeout, a retry or
      // a "Resend" from the dashboard sends the same invoice.paid again, under
      // a new event id. Each delivery used to raise another paid invoice,
      // payment and factura for the same money and count the instalment
      // again. The Stripe invoice id is what identifies the money, so a paid
      // event already recorded for it means this one has been booked.
      if (status === 'paid') {
        const { data: alreadyBooked } = await supabase
          .from('stripe_payment_events')
          .select('id')
          .eq('stripe_invoice_id', invoice.id)
          .eq('account_id', accountId)
          .eq('status', 'paid')
          .limit(1)
        if (alreadyBooked?.length) return
      }

      const { error: eventError } = await supabase.from('stripe_payment_events').insert({
        account_id: accountId,
        payment_schedule_id: schedule.id,
        stripe_invoice_id: invoice.id,
        stripe_payment_intent_id: paymentIntentId,
        amount_cents: invoice.amount_paid || invoice.amount_due,
        status,
        period_start: new Date((invoice.period_start ?? Math.floor(Date.now() / 1000)) * 1000).toISOString().slice(0, 10),
      })
      if (status === 'paid' && eventError) {
        // Two deliveries racing: the partial unique index on paid events
        // (20260930142942_stripe_invoice_paid_once) lets exactly one in.
        if (eventError.code === '23505') return
        // Anything else and nothing is booked yet: fail the request so Stripe
        // retries, rather than booking money with no record that it was.
        throw eventError
      }

      if (status === 'paid') {
        await countScheduleInstallment(supabase, accountId, schedule.id)

        if (schedule.patient_membership_id) {
          const periodStart = new Date((invoice.period_start ?? Math.floor(Date.now() / 1000)) * 1000).toISOString()
          const amountCents = invoice.amount_paid || invoice.amount_due
          // The same charge already here, imported from PracticeHub, is
          // marked as this invoice instead of being booked a second time.
          const claimed = await claimImportedStripePayment(supabase, accountId, {
            patientId: schedule.patient_id,
            amountCents,
            paidAt: new Date(paidAtUnix * 1000).toISOString(),
            stripeInvoiceId: invoice.id!,
            stripePaymentIntentId: paymentIntentId,
          })
          if (!claimed) {
            await bookMembershipPeriod(supabase, accountId, {
              patientId: schedule.patient_id,
              membershipId: schedule.patient_membership_id,
              amountCents,
              periodStart,
              method: 'card',
              stripePaymentIntentId: paymentIntentId,
              stripeInvoiceId: invoice.id ?? null,
            })
          }
          await fireMembershipPaymentProcessed(supabase, accountId, schedule.patient_membership_id, origin)
        } else if (schedule.package_purchase_id) {
          await recordPackageCharge(schedule.patient_id, schedule.package_purchase_id, invoice.amount_paid || invoice.amount_due, paymentIntentId)
        }
      } else {
        await supabase.from('payment_schedules').update({ status: 'past_due' }).eq('id', schedule.id)
      }
    }
  }

  // A subscription made or changed in the clinic's Stripe: paired with its
  // patient and membership, or that membership brought up to date (paused,
  // resumed, cancelled). Read again from Stripe rather than taken from the
  // event, so events arriving out of order still leave the latest state.
  if (SUBSCRIPTION_EVENTS.has(stripeEvent.type)) {
    let sub = stripeEvent.data.object as Stripe.Subscription
    if (clinicStripe) {
      try {
        sub = await clinicStripe.stripe.subscriptions.retrieve(sub.id, { expand: ['customer'] }, clinicStripe.options)
      } catch (err) {
        console.error('[stripe webhook] could not read the subscription again; using the event', sub.id, (err as Error).message)
      }
    }
    await syncStripeSubscription(supabase, accountId, sub, { mode: 'auto' })
  }

  // Subscription Schedule create response only sometimes carries the
  // subscription id up front (e.g. when start_date is deferred to skip an
  // already-paid installment); this backfills it once Stripe activates it.
  if (stripeEvent.type === 'subscription_schedule.updated' || stripeEvent.type === 'subscription_schedule.released') {
    const schedule = stripeEvent.data.object as Stripe.SubscriptionSchedule
    const subscriptionId = typeof schedule.subscription === 'string' ? schedule.subscription : null
    if (subscriptionId) {
      await supabase
        .from('payment_schedules')
        .update({ stripe_subscription_id: subscriptionId })
        .eq('stripe_subscription_schedule_id', schedule.id)
        .eq('account_id', accountId)
        .is('stripe_subscription_id', null)
    }
  }

  if (stripeEvent.type === 'subscription_schedule.canceled') {
    const schedule = stripeEvent.data.object as Stripe.SubscriptionSchedule
    await supabase.from('payment_schedules').update({ status: 'canceled' }).eq('stripe_subscription_schedule_id', schedule.id).eq('account_id', accountId)
  }

  // Mirrors save-payment-method.post.ts's own update, for a card added via
  // the patient-facing Checkout link (create-card-link.post.ts) instead of
  // our embedded Stripe Elements form -- there's no browser-side call to
  // save-payment-method in that flow since the patient completes it on
  // Stripe's own hosted page, so this webhook is the only place it's ever
  // recorded as the patient's default card.
  if (stripeEvent.type === 'setup_intent.succeeded') {
    const setupIntent = stripeEvent.data.object as Stripe.SetupIntent
    const customerId = typeof setupIntent.customer === 'string' ? setupIntent.customer : setupIntent.customer?.id
    const paymentMethodId = typeof setupIntent.payment_method === 'string' ? setupIntent.payment_method : setupIntent.payment_method?.id
    if (customerId && paymentMethodId) {
      const { data: before } = await supabase.from('patient_stripe_customers').select('default_payment_method_id').eq('stripe_customer_id', customerId).eq('account_id', accountId).maybeSingle()
      await supabase.from('patient_stripe_customers').update({ default_payment_method_id: paymentMethodId }).eq('stripe_customer_id', customerId).eq('account_id', accountId)
      // A patient replacing their card from the app (api/portal/card-link)
      // adds a second one to the same customer. Let the old one go, so "the
      // card on file" stays one card -- the one remove-card.post.ts detaches
      // -- rather than leaving an older one attached that nothing shows.
      const previous = before?.default_payment_method_id
      if (clinicStripe && previous && previous !== paymentMethodId) {
        try {
          await clinicStripe.stripe.paymentMethods.detach(previous, {}, clinicStripe.options)
        } catch (err) {
          console.error('[stripe webhook] could not detach the replaced card', previous, (err as Error).message)
        }
      }
    }
  }

  // Online booking deposit/full-payment (create-payment-intent.post.ts sets
  // metadata.invoice_id on creation). This is the source of truth for
  // reconciliation -- the booking itself already exists regardless of
  // payment outcome, so a delayed or missed webhook only leaves the invoice
  // temporarily unpaid, never an orphaned charge or a lost appointment.
  if (stripeEvent.type === 'payment_intent.succeeded') {
    const intent = stripeEvent.data.object as Stripe.PaymentIntent
    // A gift voucher bought on /regalo/<slug> (public-booking/gift-voucher.post.ts):
    // paid now, so it counts from today and goes out unless it was bought for
    // a later day (deliverDueGiftVouchers sends those). No payment row and no
    // factura yet -- both are written when it is redeemed onto a patient
    // (server/utils/giftVouchers.ts, redeemGiftVoucher).
    if (intent.metadata?.gift_voucher_id) {
      await giftVoucherPaid(supabase, accountId, intent, origin)
      return
    }
    // A visit paid from the patient app with no receipt raised yet
    // (server/utils/appPayments.ts): the receipt, payment and factura are
    // written now that the money is in.
    if (intent.metadata?.app_visit_id) {
      await recordAppVisitPayment(supabase, accountId, intent, origin)
      return
    }
    // A card paid against a receipt: online booking, the patient's own
    // "Pagar", a payment link, or Tap to Pay at the clinic (source 'terminal').
    if (intent.metadata?.invoice_id) await recordInvoiceCardPayment(supabase, accountId, intent)
  }

  // A Tap to Pay card that was not approved: whoever took it hears so even
  // with the app closed (staffPush.ts, pushTapToPayNotApproved). Nothing to
  // record -- no money moved; the receipt stays unpaid.
  if (stripeEvent.type === 'payment_intent.payment_failed') {
    const intent = stripeEvent.data.object as Stripe.PaymentIntent
    if (intent.metadata?.source === 'terminal' && intent.metadata.account_id === accountId && intent.metadata.taken_by && intent.metadata.invoice_id) {
      await pushTapToPayNotApproved(supabase, {
        accountId,
        teamMemberId: intent.metadata.taken_by,
        amountCents: intent.amount,
        invoiceId: intent.metadata.invoice_id,
        reason: intent.last_payment_error?.message ?? null,
      })
    }
  }
}

// A card payment against one of the clinic's receipts, recorded once: the
// payment (keyed by its PaymentIntent, so the webhook and Tap to Pay's own
// "record" call -- whichever comes first -- write it once), its factura, and
// the receipt marked paid once covered. Returns the payment's id, also when
// it was already recorded; null when the intent names no receipt of this
// account.
//
// `createdBy`: the team member who took it, for Tap to Pay; a payment the
// patient made online has none.
export async function recordInvoiceCardPayment(
  supabase: SupabaseClient<Database>,
  accountId: string,
  intent: Stripe.PaymentIntent,
  createdBy: string | null = null,
): Promise<{ paymentId: string; invoiceId: string } | null> {
  const invoiceId = intent.metadata?.invoice_id
  if (!invoiceId) return null
  const findExisting = async () =>
    (await supabase.from('payments').select('id').eq('stripe_payment_intent_id', intent.id).eq('account_id', accountId).maybeSingle()).data
  const existingPayment = await findExisting()
  if (existingPayment) return { paymentId: existingPayment.id, invoiceId }

  // Read the invoice BEFORE inserting: a payment names its own patient
  // since 0170, and this branch starts from nothing but an invoice id.
  // Only one of THIS account's: the id comes from the event's metadata,
  // and on the legacy per-clinic route the clinic itself holds the
  // signing secret, so it can sign any event it likes. Read by id
  // alone, an invoice of another clinic was marked paid by one.
  const { data: invoice } = await supabase
    .from('invoices')
    .select('total_cents, patient_id')
    .eq('id', invoiceId)
    .eq('account_id', accountId)
    .maybeSingle()
  if (!invoice) return null

  const { data: payment } = await supabase
    .from('payments')
    .insert({
      account_id: accountId,
      patient_id: invoice.patient_id,
      invoice_id: invoiceId,
      amount_cents: intent.amount_received,
      method: 'card',
      stripe_payment_intent_id: intent.id,
      purpose: 'visit',
      created_by: createdBy,
    })
    .select('id')
    .single()
  // Not inserted: the other path got there between the read above and this
  // insert (the unique index on stripe_payment_intent_id refused the second).
  if (!payment) {
    const raced = await findExisting()
    return raced ? { paymentId: raced.id, invoiceId } : null
  }
  await issueFacturaServer(supabase, {
    accountId,
    patientId: invoice.patient_id,
    paymentId: payment.id,
    amountCents: intent.amount_received,
    purpose: 'visit',
  })
  const { data: payments } = await supabase.from('payments').select('amount_cents').eq('invoice_id', invoiceId).eq('account_id', accountId)
  const paidCents = (payments ?? []).reduce((sum, p) => sum + p.amount_cents, 0)
  if (paidCents >= invoice.total_cents) {
    await supabase.from('invoices').update({ status: 'paid' }).eq('id', invoiceId).eq('account_id', accountId)
  }
  // Paid by the patient from the app or the portal ("Pagar"): tell the
  // clinic, as nobody at the desk took this money.
  if (intent.metadata?.source === 'patient_pay' && invoice.patient_id) {
    const { data: who } = await supabase.from('patients').select('first_name, last_name').eq('id', invoice.patient_id).eq('account_id', accountId).maybeSingle()
    const name = who ? `${who.first_name} ${who.last_name ?? ''}`.trim() : 'Un paciente'
    await pushPatientAction(supabase, {
      patientId: invoice.patient_id,
      title: 'Pago online recibido',
      body: `${name} · ${formatMoney(intent.amount_received, { currency: stripeMoneyCurrency(intent.currency) })}`,
      notice: { what: 'paid', amount_cents: intent.amount_received, currency: stripeMoneyCurrency(intent.currency) },
    })
  }
  return { paymentId: payment.id, invoiceId }
}

async function giftVoucherPaid(supabase: SupabaseClient<Database>, accountId: string, intent: Stripe.PaymentIntent, origin: string) {
  const { data: settings } = await supabase.from('gift_voucher_settings').select('valid_months').eq('account_id', accountId).maybeSingle()
  const paidAt = new Date()
  const expires = new Date(paidAt)
  expires.setMonth(expires.getMonth() + (settings?.valid_months ?? 12))
  // Only a pending one, so a webhook delivered twice changes nothing.
  const { data: rows } = await supabase
    .from('gift_vouchers')
    .update({ status: 'paid', paid_at: paidAt.toISOString(), expires_at: expires.toISOString(), stripe_payment_intent_id: intent.id })
    .eq('id', intent.metadata.gift_voucher_id!)
    .eq('account_id', accountId)
    .eq('status', 'pending')
    .select('*')
  const voucher = (rows?.[0] ?? null) as GiftVoucher | null
  if (!voucher || (voucher.send_on && voucher.send_on > madridToday(paidAt))) return
  try {
    await deliverGiftVoucher(supabase, voucher, origin)
  } catch (err) {
    // Paid and kept; the cron finds it unsent and tries again.
    console.error('[gift-voucher] delivery after payment failed', voucher.id, err)
  }
}

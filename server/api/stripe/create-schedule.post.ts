import { stripeClientFor } from '~/server/utils/stripe'
import type Stripe from 'stripe'
import { currencyForRegion, stripeCurrency } from '~/utils/money'

interface Body {
  patientId: string
  packagePurchaseId?: string
  patientMembershipId?: string
  description: string
  totalAmountCents: number // for a fixed-installment package: the FULL price. For a membership: the per-period amount.
  installments?: number // omit for an open-ended membership
  interval: 'day' | 'week' | 'month' | 'year'
  intervalCount: number
  installmentsAlreadyPaid?: number // e.g. patient paid the 1st of 2 installments in cash already
  // YYYY-MM-DD of the first charge, for a membership whose first period was
  // already paid at the desk. Empty, today or past = charge now.
  startDate?: string
}

// Noon UTC on the day asked for: the same calendar day in Spain, summer or
// winter, and never a moment Stripe could read as already past.
function startOfChargeDay(day: string): number {
  return Math.floor(Date.parse(`${day}T12:00:00Z`) / 1000)
}

function addInterval(date: Date, interval: Body['interval'], count: number): Date {
  const d = new Date(date)
  if (interval === 'day') d.setDate(d.getDate() + count)
  else if (interval === 'week') d.setDate(d.getDate() + count * 7)
  else if (interval === 'month') d.setMonth(d.getMonth() + count)
  else d.setFullYear(d.getFullYear() + count)
  return d
}

export default defineEventHandler(async (event) => {
  const body = await readBody<Body>(event)
  if (!body?.patientId || !body?.description || !body?.totalAmountCents || !body?.interval || !body?.intervalCount) {
    throw createError({ statusCode: 400, statusMessage: 'Missing required fields' })
  }
  if (!body.packagePurchaseId && !body.patientMembershipId) {
    throw createError({ statusCode: 400, statusMessage: 'Either packagePurchaseId or patientMembershipId is required' })
  }

  const { supabase, teamMember } = await requirePermission(event, 'billing_config')

  const { data: account } = await supabase
    .from('accounts')
    .select('stripe_connect_account_id, region')
    .eq('id', teamMember.account_id)
    .maybeSingle()
  if (!account) {
    throw createError({ statusCode: 400, statusMessage: 'Stripe is not configured' })
  }

  const { data: customerRow } = await supabase
    .from('patient_stripe_customers')
    .select('stripe_customer_id, default_payment_method_id')
    .eq('patient_id', body.patientId)
    .maybeSingle()
  if (!customerRow?.default_payment_method_id) {
    throw createError({ statusCode: 400, statusMessage: 'This patient has no saved card yet. Add one first.' })
  }

  const skip = body.installmentsAlreadyPaid ?? 0
  const remainingInstallments = body.installments ? body.installments - skip : undefined
  if (remainingInstallments !== undefined && remainingInstallments <= 0) {
    throw createError({ statusCode: 400, statusMessage: 'No installments left to charge via Stripe' })
  }

  if (body.startDate && !/^\d{4}-\d{2}-\d{2}$/.test(body.startDate)) {
    throw createError({ statusCode: 400, statusMessage: 'startDate must be YYYY-MM-DD' })
  }
  if (body.startDate && skip > 0) {
    throw createError({ statusCode: 400, statusMessage: 'Give either startDate or installmentsAlreadyPaid, not both' })
  }

  const unitAmount = body.installments ? Math.round(body.totalAmountCents / body.installments) : body.totalAmountCents
  // A start in the future is what keeps a period paid at the desk from being
  // charged again on the card the moment autopay is set up.
  const askedStart = body.startDate ? startOfChargeDay(body.startDate) : null
  const startDate =
    skip > 0
      ? Math.floor(addInterval(new Date(), body.interval, skip * body.intervalCount).getTime() / 1000)
      : askedStart && askedStart > Math.floor(Date.now() / 1000)
        ? askedStart
        : 'now'

  const { stripe, options } = await stripeClientFor(event, teamMember.account_id, account)
  let schedule: Stripe.SubscriptionSchedule
  try {
    // Subscription Schedule phases need a real Product id in price_data --
    // unlike one-off Prices/PaymentIntents, `product_data` (inline creation)
    // isn't accepted here, so the product has to be created as its own step.
    const product = await stripe.products.create({ name: body.description }, options)
    schedule = await stripe.subscriptionSchedules.create(
      {
        customer: customerRow.stripe_customer_id,
        start_date: startDate,
        end_behavior: body.installments ? 'cancel' : 'release',
        phases: [
          {
            items: [
              {
                price_data: {
                  // The clinic's currency (accounts.region): euros, or dollars in the US.
                  currency: stripeCurrency(currencyForRegion(account.region)),
                  product: product.id,
                  unit_amount: unitAmount,
                  recurring: { interval: body.interval, interval_count: body.intervalCount },
                },
                quantity: 1,
              },
            ],
            // This API version expects the phase's total calendar length, not
            // a raw cycle count, so a fixed number of installments becomes
            // `interval * intervalCount` repeated that many times.
            duration:
              remainingInstallments !== undefined
                ? { interval: body.interval, interval_count: body.intervalCount * remainingInstallments }
                : undefined,
            default_payment_method: customerRow.default_payment_method_id,
            collection_method: 'charge_automatically',
          },
        ],
      },
      options,
    )
  } catch (err: any) {
    throw createError({ statusCode: 502, statusMessage: err?.message ?? 'Stripe schedule creation failed' })
  }

  const { data: inserted, error } = await supabase
    .from('payment_schedules')
    .insert({
      account_id: teamMember.account_id,
      patient_id: body.patientId,
      package_purchase_id: body.packagePurchaseId ?? null,
      patient_membership_id: body.patientMembershipId ?? null,
      stripe_subscription_schedule_id: schedule.id,
      stripe_subscription_id: typeof schedule.subscription === 'string' ? schedule.subscription : null,
      interval: body.interval,
      interval_count: body.intervalCount,
      installments_total: body.installments ?? null,
      installments_paid: skip,
      status: 'active',
    })
    .select('id')
    .single()
  if (error) {
    throw createError({ statusCode: 500, statusMessage: error.message })
  }

  return { success: true, paymentScheduleId: inserted.id, stripeScheduleId: schedule.id }
})

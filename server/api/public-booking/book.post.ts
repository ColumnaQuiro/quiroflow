import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { stripeClientFor } from '~/server/utils/stripe'
import { patientCardLink } from '~/server/utils/patientCardLink'
import { GIFT_REFUSAL, giftLabel, giftVoucherFor, redeemGiftVoucher } from '~/server/utils/giftVouchers'
import { throttlePublic } from '~/server/utils/publicRateLimit'
import { accountCurrency } from '~/server/utils/accountMoney'
import { isBookingLanguage } from '~/utils/bookingLanguage'

// The public booking page's booking, made here rather than by the page calling
// create_public_booking itself, so the clinic's "new online booking" alert goes
// out before the patient is told the booking worked.
//
// It used to be sent by a second request the page fired afterwards
// (send-confirmation.post.ts) -- immediately before redirecting to the
// clinic's thank-you page, which cancels any request the browser has not
// finished sending. Six of Columnaquiro's sixteen online bookings between 21
// and 28 Sep 2026 alerted nobody, and nothing recorded that they hadn't.
//
// The patient's own confirmation stays where it was: it takes several seconds
// of WhatsApp round-trips, too long to hold the booking screen for, and the
// reminders cron catches up any that request misses.
//
// Netlify gives this function no way to keep working after it has answered,
// so the alert is awaited. Email and a WhatsApp text are well under a second.
type BookingArgs = Database['public']['Functions']['create_public_booking']['Args']

export default defineEventHandler(async (event) => {
  // Twenty bookings in ten minutes from one address is a script, not a family.
  await throttlePublic(event, { scope: 'book', limit: 20, windowSeconds: 600 })

  // gift_code and language are ours, not the function's: a gift voucher to
  // redeem onto the patient once the booking has made or found them, and the
  // language the page was in (both below).
  const { gift_code: giftCode, language, sms_consent: smsConsent, ...body } = (await readBody<BookingArgs & { gift_code?: string; language?: string; sms_consent?: boolean }>(event)) ?? ({} as BookingArgs)
  if (!body?.p_account_slug) {
    throw createError({ statusCode: 400, statusMessage: 'p_account_slug is required' })
  }

  // With the service role, because this route is the only way in: anon and
  // signed-in users cannot execute create_public_booking any more, so the
  // throttle above cannot be skipped by calling the function straight
  // through PostgREST with the public key. Nothing changes inside it: the
  // function never looked at who called, it checks everything it is given.
  const service = serverSupabaseServiceRole<Database>(event)
  const { data, error } = await service.rpc('create_public_booking', body as BookingArgs)
  if (error) {
    // The function's own refusals are English sentences ("That time is no
    // longer available"); the page says each in the patient's language
    // (BOOKING_REFUSALS in pages/book/[slug].vue), and anything it does not
    // know as a plain "could not be completed".
    throw createError({ statusCode: 400, message: error.message, data: { message: error.message } })
  }

  const result = data as unknown as { appointment_id: string }

  // Before answering, because the patient's WhatsApp confirmation is sent by
  // the page's next request (send-confirmation.post.ts) and is chosen by this.
  try {
    await recordBookingLanguage(serverSupabaseServiceRole<Database>(event), result.appointment_id, language)
  } catch (err) {
    console.error('[public-booking] booking language not recorded', result.appointment_id, err)
  }

  if (smsConsent === true) {
    try {
      await recordSmsConsent(service, result.appointment_id)
    } catch (err) {
      console.error('[public-booking] SMS consent not recorded', result.appointment_id, err)
    }
  }

  try {
    const { data: appt } = await service.from('appointments').select('account_id').eq('id', result.appointment_id).maybeSingle()
    if (appt && (await claimStaffAlert(service, result.appointment_id))) {
      await notifyStaffOfOnlineBooking(service, appt.account_id, result.appointment_id)
    }
  } catch (err) {
    // The booking has been made; nothing about the alert may undo that for
    // the patient. The cron cannot retry this one -- the claim is taken -- so
    // it is at least said in the function log.
    console.error('[public-booking] staff alert failed', result.appointment_id, err)
  }

  // The clinic asks for a card to hold online bookings: the patient goes from
  // here to Stripe's card page (server/utils/patientCardLink.ts). The booking
  // is made either way; a card not given only means there is none to charge.
  let cardUrl: string | null = null
  try {
    cardUrl = await cardLinkForBooking(event, result.appointment_id)
  } catch (err) {
    console.error('[public-booking] card link failed', result.appointment_id, err)
  }

  // "Tengo un bono regalo": checked on the page before booking
  // (gift-check.post.ts) and redeemed here onto whoever the booking is for.
  // The booking stands either way; a voucher that cannot be redeemed is said,
  // and stays as it was for the desk.
  let gift: { redeemed: boolean; label?: string; message?: string; reason?: string } | null = null
  if (giftCode?.trim()) {
    try {
      gift = await redeemGiftAtBooking(event, result.appointment_id, giftCode)
    } catch (err: any) {
      console.error('[public-booking] gift voucher redeem failed', result.appointment_id, err)
      gift = { redeemed: false, message: err?.statusMessage ?? 'No se ha podido canjear el bono regalo. Preséntelo en recepción.' }
    }
  }

  // A videoconsulta: its link, made with the visit (video_visits), so the
  // success screen can hand it over at once.
  const { data: video } = await service.from('video_visits').select('join_code').eq('appointment_id', result.appointment_id).maybeSingle()
  const videoUrl = video?.join_code ? `${getRequestURL(event).origin}/v/${video.join_code}` : null

  return { ...(data as Record<string, unknown>), card_url: cardUrl, gift, video_url: videoUrl }
})

// The language the patient booked in (pages/book/[slug].vue), kept as their
// preferred_language -- which the WhatsApp templates that follow are chosen
// by (resolveTemplateVariant) -- on a patient this booking created, and never
// on one it found. preferred_language is NOT NULL DEFAULT 'es', so an existing
// record's 'es' cannot be told apart from 'es' chosen by the desk, and the
// desk's choice is the one that stands.
//
// "Created by this booking" is read from the rows rather than asked of
// create_public_booking, which would have to change for it: the function
// inserts the patient and the appointment in one transaction, and now() is
// the transaction's start, so the two created_at are the same instant only
// when the patient is new. A record that existed before has an earlier one.
// Were either default ever to change to clock_timestamp(), they would stop
// matching and this would leave every patient as it is -- the safe way to
// fail.
async function recordBookingLanguage(service: ReturnType<typeof serverSupabaseServiceRole<Database>>, appointmentId: string, language: string | undefined) {
  if (!isBookingLanguage(language)) return
  const { data: appt } = await service
    .from('appointments')
    .select('created_at, patient_id, patients(created_at, preferred_language)')
    .eq('id', appointmentId)
    .maybeSingle()
  const patient = (appt as unknown as { patients: { created_at: string; preferred_language: string | null } | null } | null)?.patients
  if (!appt?.patient_id || !patient) return
  const createdByThisBooking = patient.created_at === appt.created_at
  if (!createdByThisBooking && patient.preferred_language) return
  if (patient.preferred_language === language) return
  await service.from('patients').update({ preferred_language: language }).eq('id', appt.patient_id)
}

// The booking page's "Text me appointment confirmations and reminders" box,
// ticked (pages/book/[slug].vue). Kept on whoever the booking is for, new or
// found: unlike the language above, this is something the patient said just
// now, in so many words. An earlier agreement keeps its own date and source.
// Only for a US clinic -- the box is not shown anywhere else, and a request
// that sends it anyway records nothing.
async function recordSmsConsent(service: ReturnType<typeof serverSupabaseServiceRole<Database>>, appointmentId: string) {
  const { data: appt } = await service.from('appointments').select('account_id, patient_id, accounts(region)').eq('id', appointmentId).maybeSingle()
  const region = (appt as unknown as { accounts: { region: string | null } | null } | null)?.accounts?.region
  if (!appt?.patient_id || region !== 'us') return
  await service
    .from('patients')
    .update({ sms_consent_at: new Date().toISOString(), sms_consent_source: 'booking' })
    .eq('id', appt.patient_id)
    .is('sms_consent_at', null)
}

async function redeemGiftAtBooking(event: Parameters<typeof serverSupabaseServiceRole>[0], appointmentId: string, code: string) {
  const service = serverSupabaseServiceRole<Database>(event)
  const { data: appt } = await service.from('appointments').select('account_id, patient_id').eq('id', appointmentId).maybeSingle()
  if (!appt?.patient_id) return { redeemed: false, message: 'No se ha podido canjear el bono regalo. Preséntelo en recepción.' }
  const check = await giftVoucherFor(service, appt.account_id, code)
  if (!check.ok) return { redeemed: false, reason: check.reason, message: GIFT_REFUSAL[check.reason] }
  await redeemGiftVoucher(service, check.voucher, appt.patient_id, null)
  return { redeemed: true, label: giftLabel(check.voucher, await accountCurrency(service, appt.account_id)) }
}

async function cardLinkForBooking(event: Parameters<typeof serverSupabaseServiceRole>[0], appointmentId: string): Promise<string | null> {
  const service = serverSupabaseServiceRole<Database>(event)
  const { data: appt } = await service.from('appointments').select('account_id, patient_id, patients(id, first_name, last_name, email)').eq('id', appointmentId).maybeSingle()
  const patient = (appt as unknown as { patients: { id: string; first_name: string; last_name: string | null; email: string | null } | null } | null)?.patients
  if (!appt || !patient) return null
  const { data: account } = await service.from('accounts').select('online_booking_card_on_file, stripe_connect_account_id, stripe_publishable_key').eq('id', appt.account_id).maybeSingle()
  if (!account?.online_booking_card_on_file || !account.stripe_publishable_key) return null
  const { stripe, options } = await stripeClientFor(event, appt.account_id, account)
  const origin = getRequestURL(event).origin
  return await patientCardLink(service, stripe, options, {
    accountId: appt.account_id,
    patient,
    successUrl: `${origin}/card-saved?status=success&booking=1`,
    cancelUrl: `${origin}/card-saved?status=cancelled&booking=1`,
  })
}

import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { currencyForRegion } from '~/utils/money'

// What a clinic's gift voucher page offers (/regalo/<slug>): the amounts, the
// services and bonos it sells as gifts, and how long they last -- only what
// Settings > Bonos regalo switched on, with prices read here, never from the
// page. No session: anyone may look at a clinic's gift page.
//
// And the clinic's look, exactly as its booking page has it (Ajustes 5, 11
// Dec 2026): Settings › Marca's colour (or the booking page's own, from
// before Marca existed) and logo (Marca's, or the first clinic's), unless
// the booking page was told to leave the logo out. Sent whether or not the
// page sells anything, so "no vende bonos regalo online" wears it too.
//
// And the currency its prices are in (accounts.region): euros, or dollars for
// a clinic in the US. The page has no account of its own to ask.
export default defineEventHandler(async (event) => {
  const slug = String(getQuery(event).slug ?? '')
  if (!slug) throw createError({ statusCode: 400, statusMessage: 'slug is required' })
  const supabase = serverSupabaseServiceRole<Database>(event)
  const { data: account } = await supabase
    .from('accounts')
    .select('id, name, region, stripe_publishable_key, patient_app_brand_color, online_booking_primary_color, patient_app_brand_logo_path, online_booking_hide_logo')
    .eq('slug', slug)
    .maybeSingle()
  if (!account) throw createError({ statusCode: 404, statusMessage: 'Clinic not found' })

  let logoPath: string | null = null
  if (!account.online_booking_hide_logo) {
    logoPath = account.patient_app_brand_logo_path
    if (!logoPath) {
      const { data: clinic } = await supabase.from('clinics').select('logo_storage_path').eq('account_id', account.id).eq('online_booking_enabled', true).is('archived_at', null).order('name').limit(1).maybeSingle()
      logoPath = clinic?.logo_storage_path ?? null
    }
  }
  // Public bucket (0096_clinic_logo.sql): getPublicUrl is a local computation.
  const brand = {
    brandColor: account.patient_app_brand_color || account.online_booking_primary_color || null,
    logoUrl: logoPath ? supabase.storage.from('clinic-logos').getPublicUrl(logoPath).data.publicUrl : null,
  }

  const currency = currencyForRegion(account.region)

  const { data: s } = await supabase.from('gift_voucher_settings').select('*').eq('account_id', account.id).maybeSingle()
  if (!s?.enabled || !account.stripe_publishable_key) return { enabled: false, clinicName: account.name, currency, ...brand }
  const [{ data: packages }, { data: types }] = await Promise.all([
    s.package_ids.length ? supabase.from('packages').select('id, name, price_cents, session_count').eq('account_id', account.id).in('id', s.package_ids) : Promise.resolve({ data: [] }),
    s.appointment_type_ids.length
      ? supabase.from('appointment_types').select('id, name, default_price_cents').eq('account_id', account.id).is('archived_at', null).in('id', s.appointment_type_ids)
      : Promise.resolve({ data: [] }),
  ])
  return {
    enabled: true,
    clinicName: account.name,
    currency,
    ...brand,
    amountsCents: s.amounts_cents,
    allowCustomAmount: s.allow_custom_amount,
    validMonths: s.valid_months,
    packages: ((packages ?? []) as { id: string; name: string; price_cents: number; session_count: number }[]).filter((p) => p.price_cents >= 100).map((p) => ({ id: p.id, name: p.name, priceCents: p.price_cents, sessions: p.session_count })),
    services: ((types ?? []) as { id: string; name: string; default_price_cents: number }[]).filter((x) => x.default_price_cents >= 100).map((x) => ({ id: x.id, name: x.name, priceCents: x.default_price_cents })),
  }
})

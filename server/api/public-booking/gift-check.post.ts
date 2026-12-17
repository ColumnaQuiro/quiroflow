import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { GIFT_REFUSAL, giftAmount, giftLabel, giftVoucherFor } from '~/server/utils/giftVouchers'
import { currencyForRegion } from '~/utils/money'
import { throttlePublic } from '~/server/utils/publicRateLimit'

// "Tengo un bono regalo" on the booking page: whether a code can be used
// here, and what it is, before the booking is made. Redeeming happens in
// book.post.ts, once there is a patient to put it on.
export default defineEventHandler(async (event) => {
  // A code is short enough to guess by trying; this is what makes trying slow.
  await throttlePublic(event, { scope: 'gift-check', limit: 10, windowSeconds: 600 })
  const body = await readBody<{ slug?: string; code?: string }>(event)
  if (!body?.slug || !body.code?.trim()) throw createError({ statusCode: 400, statusMessage: 'slug and code are required' })
  const supabase = serverSupabaseServiceRole<Database>(event)
  const { data: account } = await supabase.from('accounts').select('id, region').eq('slug', body.slug).maybeSingle()
  if (!account) throw createError({ statusCode: 404, statusMessage: 'Clinic not found' })
  const check = await giftVoucherFor(supabase, account.id, body.code)
  // The reason too, so the booking page can say it in the patient's language;
  // the message stays the Spanish it always was.
  if (!check.ok) return { ok: false, reason: check.reason, message: GIFT_REFUSAL[check.reason] }
  const v = check.voucher
  const currency = currencyForRegion(account.region)
  return {
    ok: true,
    code: v.code,
    label: giftLabel(v, currency),
    kind: v.kind,
    valueCents: v.value_cents,
    description: v.kind === 'package' ? `${v.item_name}, para usar en tus próximas visitas` : `${giftAmount(v.value_cents, currency)} de saldo para usar en la clínica`,
  }
})

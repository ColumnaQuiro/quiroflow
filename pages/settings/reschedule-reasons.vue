<script setup lang="ts">
import { parseEurosToCents } from '~/utils/appointmentTypes'
import type { Tables } from '~/types/database.types'

// Settings > Changes & cancellations: what a patient can be charged when an
// appointment changes, and the reasons staff give when they move one.
//
// Each fee is offered, never charged by itself: the cancel step
// (CancelStep.vue) offers the cancellation fee, the appointment panel the
// missed-appointment fee, and the reschedule dialog the reschedule fee
// (read from the account store). A null amount is "not offered", which is
// what the switch shows.
//
// «Lujo y simplicidad» (9 Dec 2026): no Save button. A switch saves when it
// is flipped, an amount when it is left (blur or Enter), the card switch on
// its own; a short "Saved" says so beside the row, a refusal comes back as a
// toast and the row returns to what the database holds. A fee switched on
// with no amount yet is not saved until it has one -- on with nothing is not
// a fee, and the database would read null as "not offered" anyway.

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

type FeeKey = 'cancellation_fee_cents' | 'missed_appointment_fee_cents' | 'scheduling_policy_fee_cents'
interface Fee {
  key: FeeKey
  title: string
  where: string
}
const FEES = computed<Fee[]>(() => [
  { key: 'cancellation_fee_cents', title: t('Cancellation', 'Cancelación'), where: t('Offered when staff cancel: add it to the balance, or charge the saved card.', 'Se ofrece al cancelar: añadirla al saldo o cobrarla a la tarjeta guardada.') },
  { key: 'missed_appointment_fee_cents', title: t('Missed appointment', 'Cita perdida'), where: t('Offered when an appointment is marked as missed.', 'Se ofrece al marcar una cita como perdida.') },
  { key: 'scheduling_policy_fee_cents', title: t('Reschedule', 'Reprogramación'), where: t('Offered when an appointment is dragged to a new time.', 'Se ofrece al arrastrar una cita a otra hora.') },
])

const feeOn = ref<Record<FeeKey, boolean>>({ cancellation_fee_cents: false, missed_appointment_fee_cents: false, scheduling_policy_fee_cents: false })
const feeAmount = ref<Record<FeeKey, string>>({ cancellation_fee_cents: '', missed_appointment_fee_cents: '', scheduling_policy_fee_cents: '' })
// What the database holds, so leaving an unchanged amount saves nothing and a
// refused save can be put back.
const feeSaved = ref<Record<FeeKey, number | null>>({ cancellation_fee_cents: null, missed_appointment_fee_cents: null, scheduling_policy_fee_cents: null })
const feeError = ref<Partial<Record<FeeKey, string>>>({})
// The row that just saved, for a moment.
const savedFlash = ref<string | null>(null)
let flashTimer: ReturnType<typeof setTimeout> | undefined
function flashSaved(key: string) {
  savedFlash.value = key
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => (savedFlash.value = null), 2000)
}
onBeforeUnmount(() => clearTimeout(flashTimer))

const reasons = ref<Tables<'reschedule_reasons'>[]>([])
const uses = ref<Record<string, number>>({})
const loading = ref(true)

// Ask for a card at online booking (accounts.online_booking_card_on_file):
// straight after booking the patient is sent to Stripe's card page, so a
// late cancellation or a no-show can be charged to it. Needs Stripe set up.
const cardOnFile = ref(false)
const stripeReady = ref(false)

function toAmount(cents: number | null) {
  return cents != null ? (cents / 100).toFixed(2).replace('.', ',') : ''
}

async function load() {
  const [{ data: reasonRows }, { data: account }] = await Promise.all([
    supabase.from('reschedule_reasons').select('*').order('name'),
    supabase.from('accounts').select('scheduling_policy_fee_cents, cancellation_fee_cents, missed_appointment_fee_cents, online_booking_card_on_file, stripe_publishable_key').eq('id', store.accountId!).maybeSingle(),
  ])
  reasons.value = reasonRows ?? []
  for (const f of FEES.value) {
    const cents = account?.[f.key] ?? null
    feeOn.value[f.key] = cents != null && cents > 0
    feeAmount.value[f.key] = toAmount(cents)
    feeSaved.value[f.key] = cents != null && cents > 0 ? cents : null
  }
  cardOnFile.value = account?.online_booking_card_on_file ?? false
  stripeReady.value = !!account?.stripe_publishable_key
  loading.value = false
  const counts = await Promise.all(reasons.value.map((r) => supabase.from('appointment_reschedules').select('id', { count: 'exact', head: true }).eq('reason_id', r.id)))
  uses.value = Object.fromEntries(reasons.value.map((r, i) => [r.id, counts[i].count ?? 0]))
}
onMounted(load)

async function writeAccount(update: Partial<Record<FeeKey, number | null>> & { online_booking_card_on_file?: boolean }) {
  const { error } = await supabase.from('accounts').update(update).eq('id', store.accountId!)
  if (error) {
    showToast(t(`Not saved: ${error.message}`, `No guardado: ${error.message}`), 'error', 8000)
    return false
  }
  return true
}

async function saveFee(f: Fee, cents: number | null) {
  if (cents === feeSaved.value[f.key]) return
  const before = feeSaved.value[f.key]
  feeSaved.value[f.key] = cents
  const update: Partial<Record<FeeKey, number | null>> = {}
  update[f.key] = cents
  if (!(await writeAccount(update))) {
    feeSaved.value[f.key] = before
    feeOn.value[f.key] = before != null
    feeAmount.value[f.key] = toAmount(before)
    return
  }
  // The reschedule dialog reads this one from the store, not the database.
  if (f.key === 'scheduling_policy_fee_cents') store.schedulingPolicyFeeCents = cents
  flashSaved(f.key)
}

function toggleFee(f: Fee) {
  feeError.value[f.key] = ''
  feeOn.value[f.key] = !feeOn.value[f.key]
  if (!feeOn.value[f.key]) {
    saveFee(f, null)
    return
  }
  // Back on with the amount it had: offered again at once. With none yet, it
  // waits for one.
  const cents = parseEurosToCents(feeAmount.value[f.key])
  if (cents !== null && Number.isFinite(cents) && cents > 0) saveFee(f, cents)
  else nextTick(() => document.querySelector<HTMLInputElement>(`[data-fee="${f.key}"] [data-cy="fee-amount"]`)?.focus())
}

function commitAmount(f: Fee) {
  if (!feeOn.value[f.key]) return
  const cents = parseEurosToCents(feeAmount.value[f.key])
  if (cents === null || !Number.isFinite(cents) || cents <= 0) {
    feeError.value[f.key] = t(`${f.title}: an amount above zero, or switch it off.`, `${f.title}: un importe mayor que cero, o desactívala.`)
    return
  }
  feeError.value[f.key] = ''
  feeAmount.value[f.key] = toAmount(cents)
  saveFee(f, cents)
}

async function toggleCardOnFile() {
  if (!stripeReady.value) return
  cardOnFile.value = !cardOnFile.value
  if (await writeAccount({ online_booking_card_on_file: cardOnFile.value })) flashSaved('card')
  else cardOnFile.value = !cardOnFile.value
}

function usesLabel(id: string) {
  const n = uses.value[id]
  if (n === undefined) return ''
  if (n === 0) return t('Not used yet', 'Aún sin usar')
  return n === 1 ? t('Used once', 'Usado 1 vez') : t(`Used ${n} times`, `Usado ${n} veces`)
}

// --- reasons ---

const newReason = ref('')
const adding = ref(false)
const reasonError = ref('')

async function addReason() {
  reasonError.value = ''
  const name = newReason.value.trim()
  if (!name) return
  if (reasons.value.some((r) => r.name.toLowerCase() === name.toLowerCase())) {
    reasonError.value = t('There is already a reason with that name.', 'Ya hay un motivo con ese nombre.')
    return
  }
  adding.value = true
  const { error } = await supabase.from('reschedule_reasons').insert({ account_id: store.accountId!, name })
  adding.value = false
  if (error) {
    reasonError.value = error.message
    return
  }
  newReason.value = ''
  await load()
}

const renamingId = ref<string | null>(null)
const renameValue = ref('')
function startRename(r: Tables<'reschedule_reasons'>) {
  renamingId.value = r.id
  renameValue.value = r.name
  renameError.value = ''
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="reason-rename"]')?.focus())
}
const renameError = ref('')
function cancelRename() {
  renamingId.value = null
  renameError.value = ''
}
async function saveRename(r: Tables<'reschedule_reasons'>) {
  renameError.value = ''
  const name = renameValue.value.trim()
  if (!name || name === r.name) {
    cancelRename()
    return
  }
  if (reasons.value.some((x) => x.id !== r.id && x.name.toLowerCase() === name.toLowerCase())) {
    renameError.value = t('There is already a reason with that name.', 'Ya hay un motivo con ese nombre.')
    return
  }
  const { error } = await supabase.from('reschedule_reasons').update({ name }).eq('id', r.id).select('id').single()
  if (error) {
    renameError.value = error.code === '23505' ? t('There is already a reason with that name.', 'Ya hay un motivo con ese nombre.') : error.message
    return
  }
  r.name = name
  cancelRename()
}

// appointment_reschedules.reason_id is `on delete set null`: the moves stay,
// without a reason. Said in the dialog before it happens.
const deleting = ref<Tables<'reschedule_reasons'> | null>(null)
async function confirmDelete() {
  if (!deleting.value) return
  const { error } = await supabase.from('reschedule_reasons').delete().eq('id', deleting.value.id)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  deleting.value = null
  await load()
}

const inputClass = 'h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'
// Shown while the row is hovered or something in it has focus; always on a touch screen.
const hoverOnly = 'opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 touch:opacity-100'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Changes & cancellations', 'Cambios y cancelaciones')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col" data-cy="policies-settings" :data-ready="loading ? undefined : 'true'">
          <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Changes & cancellations', 'Cambios y cancelaciones') }}</h2>
          <p class="mt-1.5 text-[13.5px] text-ink-muted">
            {{ t('What a patient can be charged when an appointment changes, and the reasons staff give when they move one.', 'Lo que se puede cobrar a un paciente cuando cambia una cita, y los motivos que da el personal al moverla.') }}
          </p>

          <section aria-labelledby="h-fees" class="mt-8">
            <h3 id="h-fees" class="text-[15px] font-semibold text-ink-900">{{ t('Fees', 'Tarifas') }}</h3>
            <p class="mt-0.5 text-[13px] text-ink-muted">{{ t('Offered, never charged automatically: staff choose each time whether to apply it.', 'Se ofrecen, nunca se cobran solas: el personal decide cada vez si aplicarlas.') }}</p>

            <div class="mt-3 border-t border-line-row">
              <template v-if="loading">
                <div v-for="i in 3" :key="i" class="flex h-[64px] items-center justify-between border-b border-line-row" aria-hidden="true">
                  <UiSkeleton class="h-3.5 w-48 rounded-ctlSm" />
                  <UiSkeleton class="h-[26px] w-11 rounded-pill" />
                </div>
              </template>
              <div v-for="f in FEES" v-else :key="f.key" data-cy="fee-row" :data-fee="f.key" class="border-b border-line-row py-3">
                <div class="flex min-h-[40px] items-center gap-4">
                  <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span :id="`fee-${f.key}`" class="text-[14px] text-ink-900">{{ f.title }}</span>
                    <span :id="`fee-${f.key}-desc`" class="text-[13px] leading-snug text-ink-muted">{{ f.where }}</span>
                  </div>
                  <span v-if="savedFlash === f.key" role="status" class="text-[12px] text-ink-muted" data-cy="fee-saved">{{ t('Saved', 'Guardado') }}</span>
                  <label v-if="feeOn[f.key]" class="flex items-center gap-1.5 text-[13.5px] text-ink-muted">
                    <input
                      v-model="feeAmount[f.key]"
                      data-cy="fee-amount"
                      type="text"
                      inputmode="decimal"
                      placeholder="25,00"
                      :aria-label="t(`${f.title} fee (€)`, `Tarifa de ${f.title.toLowerCase()} (€)`)"
                      :aria-invalid="feeError[f.key] ? 'true' : undefined"
                      :class="[inputClass, 'w-24 text-right tabular-nums', feeError[f.key] ? '!border-danger-text' : '']"
                      @blur="commitAmount(f)"
                      @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
                    />
                    €
                  </label>
                  <span v-else class="text-[13px] text-ink-muted">{{ t('Not offered', 'No se ofrece') }}</span>
                  <button
                    type="button"
                    role="switch"
                    data-cy="fee-switch"
                    :aria-checked="feeOn[f.key]"
                    :aria-labelledby="`fee-${f.key}`"
                    :aria-describedby="`fee-${f.key}-desc`"
                    class="relative h-[26px] w-11 shrink-0 rounded-full transition-colors"
                    :class="feeOn[f.key] ? 'bg-ink-900' : 'bg-toggle-off'"
                    @click="toggleFee(f)"
                  >
                    <span class="absolute left-[3px] top-[3px] h-5 w-5 rounded-full bg-surface shadow-card transition-transform" :class="feeOn[f.key] ? 'translate-x-[18px]' : 'translate-x-0'" />
                  </button>
                </div>
                <p v-if="feeError[f.key]" class="mt-1 text-[12.5px] font-normal text-danger-text" data-cy="fee-error">{{ feeError[f.key] }}</p>
              </div>

              <!-- A card to charge them to: asked for at online booking. -->
              <div class="flex min-h-[64px] items-center gap-4 border-b border-line-row py-3" data-cy="card-on-file">
                <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span id="card-on-file-title" class="text-[14px] text-ink-900">{{ t('Ask for a card at online booking', 'Pedir tarjeta al reservar online') }}</span>
                  <span id="card-on-file-desc" class="text-[13px] leading-snug text-ink-muted">
                    <template v-if="stripeReady">{{ t("Straight after booking, the patient saves a card on Stripe's own page (nothing is charged), so these fees can be charged to it. The booking page says so before they book.", 'Nada más reservar, el paciente guarda una tarjeta en la página de Stripe (sin cobrar nada), para poder cobrarle estas tarifas. La página de reserva lo avisa antes.') }}</template>
                    <NuxtLink v-else to="/settings/payments" class="text-ink-700 underline decoration-line-control underline-offset-[3px] hover:text-ink-900" data-cy="card-on-file-payments">{{ t('Needs online payments set up in Settings › Payments.', 'Necesita los pagos online configurados en Ajustes › Pagos.') }}</NuxtLink>
                  </span>
                </div>
                <span v-if="savedFlash === 'card'" role="status" class="text-[12px] text-ink-muted">{{ t('Saved', 'Guardado') }}</span>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="cardOnFile && stripeReady"
                  aria-labelledby="card-on-file-title"
                  aria-describedby="card-on-file-desc"
                  :disabled="!stripeReady"
                  class="relative h-[26px] w-11 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                  :class="cardOnFile && stripeReady ? 'bg-ink-900' : 'bg-toggle-off'"
                  data-cy="card-on-file-toggle"
                  @click="toggleCardOnFile"
                >
                  <span class="absolute left-[3px] top-[3px] h-5 w-5 rounded-full bg-surface shadow-card transition-transform" :class="cardOnFile && stripeReady ? 'translate-x-[18px]' : 'translate-x-0'" />
                </button>
              </div>
            </div>
          </section>

          <section aria-labelledby="h-reasons" class="mt-10">
            <h3 id="h-reasons" class="text-[15px] font-semibold text-ink-900">{{ t(`Reschedule reasons · ${reasons.length}`, `Motivos de reprogramación · ${reasons.length}`) }}</h3>
            <p class="mt-0.5 text-[13px] text-ink-muted">{{ t('Picked when an appointment is dragged to a new time.', 'Se eligen al arrastrar una cita a otra hora.') }}</p>

            <div class="mt-3 border-t border-line-row">
              <p v-if="!loading && reasons.length === 0" class="border-b border-line-row py-3 text-[13.5px] text-ink-muted">
                {{ t('No reasons yet. Add the first one below.', 'Aún no hay motivos. Añade el primero abajo.') }}
              </p>
              <div v-for="r in reasons" :key="r.id" data-cy="reason-row" class="group border-b border-line-row py-1.5">
                <form v-if="renamingId === r.id" class="flex min-h-[34px] min-w-0 items-center gap-1" @submit.prevent="saveRename(r)">
                  <input
                    v-model="renameValue"
                    data-cy="reason-rename"
                    type="text"
                    :aria-label="t('Reason', 'Motivo')"
                    :aria-invalid="renameError ? 'true' : undefined"
                    :class="[inputClass, 'mr-1 min-w-0 flex-1', renameError ? '!border-danger-text' : '']"
                    @keydown.esc="cancelRename"
                  />
                  <button type="submit" data-cy="reason-rename-save" :class="iconBtn" :aria-label="t('Save', 'Guardar')" :title="t('Save', 'Guardar')">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
                  </button>
                  <button type="button" data-cy="reason-rename-cancel" :class="iconBtn" :aria-label="t('Cancel', 'Cancelar')" :title="t('Cancel', 'Cancelar')" @click="cancelRename">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                  </button>
                </form>
                <p v-if="renamingId === r.id && renameError" class="mt-1 text-[12.5px] font-normal text-danger-text" data-cy="reason-rename-error">{{ renameError }}</p>
                <div v-if="renamingId !== r.id" class="flex min-h-[34px] items-center gap-3">
                  <span class="min-w-0 flex-1 truncate text-[13.5px] text-ink-900" data-cy="reason-name">{{ r.name }}</span>
                  <span class="text-[12.5px] text-ink-muted" data-cy="reason-uses">{{ usesLabel(r.id) }}</span>
                  <span class="flex items-center gap-0.5">
                    <button type="button" data-cy="reason-rename-start" :class="[iconBtn, hoverOnly]" :aria-label="t(`Rename ${r.name}`, `Renombrar ${r.name}`)" :title="t(`Rename ${r.name}`, `Renombrar ${r.name}`)" @click="startRename(r)">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>
                    </button>
                    <button type="button" data-cy="reason-delete" :class="[iconBtn, hoverOnly]" :aria-label="t(`Delete ${r.name}`, `Eliminar ${r.name}`)" :title="t(`Delete ${r.name}`, `Eliminar ${r.name}`)" @click="deleting = r">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                    </button>
                  </span>
                </div>
              </div>
              <form class="flex flex-wrap items-center gap-2 py-3" @submit.prevent="addReason">
                <input
                  v-model="newReason"
                  data-cy="reason-new-name"
                  type="text"
                  :placeholder="t('Add a reason, e.g. Practitioner off sick', 'Añade un motivo, ej. Profesional de baja')"
                  :aria-label="t('New reason', 'Nuevo motivo')"
                  :class="[inputClass, 'min-w-0 flex-1']"
                />
                <UiBtn type="submit" data-cy="reason-new-save" :disabled="adding || !newReason.trim()">{{ adding ? t('Adding…', 'Añadiendo…') : t('Add reason', 'Añadir motivo') }}</UiBtn>
                <p v-if="reasonError" class="w-full text-[12.5px] font-normal text-danger-text">{{ reasonError }}</p>
              </form>
            </div>
          </section>
        </div>
      </div>
    </div>

    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :title="t(`Delete “${deleting.name}”?`, `¿Eliminar «${deleting.name}»?`)"
      :confirm-label="t('Delete reason', 'Eliminar motivo')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">
        {{ t('Appointments already moved with it keep their move; they just show no reason. It stops being offered from now on.', 'Las citas ya movidas con este motivo conservan el cambio; simplemente quedan sin motivo. Deja de ofrecerse a partir de ahora.') }}
      </p>
    </UiConfirmDialog>
  </div>
</template>

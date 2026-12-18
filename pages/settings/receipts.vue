<script setup lang="ts">
import type { TablesUpdate } from '~/types/database.types'
// Settings > Recibos: the justificante handed over when a visit is paid. Not a
// factura -- it has no fiscal value and never goes to VeriFactu -- which is
// why it left Facturación (canvas 2, 11 Dec 2026): one series, what the PDF
// shows, and the email that sends it.
//
// Saved as it is changed: a switch at once, a number or a text when the field
// is left.
const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const loading = ref(true)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

// The real counter behind next_invoice_number() (get/set_receipt_numbering).
const receiptCurrent = ref<number | null>(null)
const nextReceipt = ref<string | number>('')
const receiptNext = computed(() => String(nextReceipt.value ?? '').trim())
function receiptNumberPreview(next: string) {
  const n = parseInt(next, 10)
  return `INV-${String(Number.isFinite(n) ? n : (receiptCurrent.value ?? 1)).padStart(4, '0')}`
}
const receiptError = computed(() => {
  if (receiptCurrent.value === null) return ''
  const r = parseInt(receiptNext.value, 10)
  if (!Number.isInteger(r) || r < 1) return t('The next receipt number must be 1 or more.', 'El próximo número de recibo debe ser 1 o más.')
  if (r < receiptCurrent.value) {
    return t(`The next receipt number can only move forward: numbers below ${receiptCurrent.value} are already used.`, `El próximo número de recibo solo puede avanzar: los números por debajo de ${receiptCurrent.value} ya se han usado.`)
  }
  return ''
})

const sendAutomatically = ref(false)
const showDob = ref(false)
const showSsn = ref(false)
const showTaxes = ref(false)
const hideInvoiceBalance = ref(false)
const hideAccountBalance = ref(false)
const hidePayments = ref(false)
const hideProvider = ref(false)
const hideNextVisit = ref(false)
const hideLogo = ref(false)
const emailSubject = ref('')
const emailBody = ref('')
const saved = ref({ subject: '', body: '' })

async function load() {
  loading.value = true
  const [{ data }, { data: receipts }] = await Promise.all([
    supabase
      .from('accounts')
      .select(
        'send_invoices_automatically_default, show_dob_on_invoices, show_ssn_on_invoices, show_taxes_on_invoices, hide_invoice_balance, hide_account_balance, hide_payments_on_invoices, hide_provider_on_invoices, hide_next_visit_on_invoices, hide_logo_on_invoices, invoice_email_subject, invoice_email_body',
      )
      .eq('id', store.accountId!)
      .maybeSingle(),
    supabase.rpc('get_receipt_numbering', { p_account_id: store.accountId! }),
  ])
  if (data) {
    sendAutomatically.value = data.send_invoices_automatically_default
    showDob.value = data.show_dob_on_invoices
    showSsn.value = data.show_ssn_on_invoices
    showTaxes.value = data.show_taxes_on_invoices
    hideInvoiceBalance.value = data.hide_invoice_balance
    hideAccountBalance.value = data.hide_account_balance
    hidePayments.value = data.hide_payments_on_invoices
    hideProvider.value = data.hide_provider_on_invoices
    hideNextVisit.value = data.hide_next_visit_on_invoices
    hideLogo.value = data.hide_logo_on_invoices
    emailSubject.value = data.invoice_email_subject ?? ''
    emailBody.value = data.invoice_email_body ?? ''
    saved.value = { subject: emailSubject.value, body: emailBody.value }
  }
  const row = receipts as unknown as { next_receipt: number } | null
  receiptCurrent.value = row?.next_receipt ?? null
  nextReceipt.value = row ? String(row.next_receipt) : ''
  loading.value = false
}
onMounted(load)

async function writeAccount(update: TablesUpdate<'accounts'>) {
  saveState.value = 'saving'
  // Read back: an update a policy refuses is not an error, it changes nothing.
  const { data, error } = await supabase.from('accounts').update(update).eq('id', store.accountId!).select('id')
  if (error || !data?.length) {
    saveState.value = 'error'
    showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
    return false
  }
  saveState.value = 'saved'
  return true
}

async function saveReceiptNumber() {
  if (receiptError.value || receiptCurrent.value === null) return
  const r = parseInt(receiptNext.value, 10)
  if (r === receiptCurrent.value) return
  saveState.value = 'saving'
  const { error } = await supabase.rpc('set_receipt_numbering', { p_account_id: store.accountId!, p_next_receipt: r })
  if (error) {
    saveState.value = 'error'
    showToast(error.message, 'error')
    return
  }
  receiptCurrent.value = r
  saveState.value = 'saved'
}

async function saveEmailText() {
  if (emailSubject.value === saved.value.subject && emailBody.value === saved.value.body) return
  if (await writeAccount({ invoice_email_subject: emailSubject.value || null, invoice_email_body: emailBody.value || null })) {
    saved.value = { subject: emailSubject.value, body: emailBody.value }
  }
}

async function setAutomatic(on: boolean) {
  sendAutomatically.value = on
  if (!(await writeAccount({ send_invoices_automatically_default: on }))) sendAutomatically.value = !on
}

// --- what a receipt shows ---------------------------------------------------
// The columns are a mix of show_* and hide_* flags. On screen every one is a
// "show" switch -- on means it is on the receipt -- so a person never has to
// read "hide ... : off" twice to know what prints. The hide_* ones are
// flipped here and nowhere else.
interface ReceiptOption {
  key: string
  label: string
  on: boolean
  column: string
  /** The column stores the opposite: hide_* rather than show_*. */
  inverted: boolean
  local: Ref<boolean>
}
// A US receipt prints neither a national ID nor IVA (server/utils/invoiceData.ts),
// so it offers no switch for them.
const us = computed(() => store.region === 'us')
const receiptGroups = computed<{ label: string; options: ReceiptOption[] }[]>(() => [
  {
    label: t('Patient', 'Paciente'),
    options: [
      { key: 'dob', label: t('Date of birth', 'Fecha de nacimiento'), on: showDob.value, column: 'show_dob_on_invoices', inverted: false, local: showDob },
      ...(us.value ? [] : [{ key: 'ssn', label: t('National ID / social security number', 'DNI/NIE / número de la seguridad social'), on: showSsn.value, column: 'show_ssn_on_invoices', inverted: false, local: showSsn }]),
    ],
  },
  {
    label: t('Amounts', 'Importes'),
    options: [
      ...(us.value ? [] : [{ key: 'taxes', label: t('Taxes (IVA, or the exemption)', 'Impuestos (IVA, o la exención)'), on: showTaxes.value, column: 'show_taxes_on_invoices', inverted: false, local: showTaxes }]),
      { key: 'payments', label: t('Payments made', 'Pagos realizados'), on: !hidePayments.value, column: 'hide_payments_on_invoices', inverted: true, local: hidePayments },
      { key: 'balance', label: t('Outstanding on this receipt', 'Pendiente de este recibo'), on: !hideInvoiceBalance.value, column: 'hide_invoice_balance', inverted: true, local: hideInvoiceBalance },
      { key: 'account', label: t('Account balance', 'Saldo de la cuenta'), on: !hideAccountBalance.value, column: 'hide_account_balance', inverted: true, local: hideAccountBalance },
    ],
  },
  {
    label: t('Other', 'Otros'),
    options: [
      { key: 'provider', label: t('Practitioner', 'Profesional'), on: !hideProvider.value, column: 'hide_provider_on_invoices', inverted: true, local: hideProvider },
      { key: 'next', label: t('"Your next visit"', '"Tu próxima visita"'), on: !hideNextVisit.value, column: 'hide_next_visit_on_invoices', inverted: true, local: hideNextVisit },
      { key: 'logo', label: t('Logo', 'Logotipo'), on: !hideLogo.value, column: 'hide_logo_on_invoices', inverted: true, local: hideLogo },
    ],
  },
])

async function setOption(o: ReceiptOption, on: boolean) {
  const stored = o.inverted ? !on : on
  const before = o.local.value
  o.local.value = stored
  if (!(await writeAccount({ [o.column]: stored } as TablesUpdate<'accounts'>))) o.local.value = before
}

const CLINIC_VAR = '{{clinic_name}}'
const PATIENT_VAR = '{{patient_name}}'

const inputClass = UI_CONTROL_CLASS
const hint = 'text-[13px] leading-snug text-ink-500'
const h2 = 'text-[16px] font-medium text-ink-900'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Receipts', 'Recibos')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col gap-10" data-cy="receipt-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex flex-col gap-1.5">
            <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Receipts', 'Recibos') }}</h2>
            <p :class="hint">{{ us ? t('What is handed over when a visit is paid. For insurance, patients get a superbill (Settings › Superbills).', 'El justificante que se da al cobrar una visita. Para el seguro, el paciente recibe un superbill (Ajustes › Superbills).') : t('What is handed over when a visit is paid. It is not a factura: it does not go to VeriFactu.', 'El justificante que se da al cobrar una visita. No es una factura: no va a VeriFactu.') }}</p>
          </header>

          <template v-if="loading">
            <UiSkeleton class="h-24 w-full rounded-ctl" />
            <UiSkeleton class="h-64 w-full rounded-ctl" />
          </template>
          <template v-else>
            <!-- Numbering -->
            <section aria-labelledby="h-rnum">
              <h3 id="h-rnum" :class="[h2, 'pb-3']">{{ t('Numbering', 'Numeración') }}</h3>
              <label class="flex min-h-[56px] items-center gap-4 border-y border-line-row py-2">
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="text-[14.5px] text-ink-900">{{ t('Next receipt', 'Próximo recibo') }}</span>
                  <span v-if="receiptError" class="text-[13px] text-danger-text" data-cy="receipt-numbering-error">{{ receiptError }}</span>
                  <span v-else :class="hint">{{ t('One series, INV- and the number. It can move forward, never back.', 'Una sola serie, INV- y el número. Puede avanzar, nunca retroceder.') }}</span>
                </span>
                <input v-model="nextReceipt" type="number" :min="receiptCurrent ?? 1" data-cy="receipt-next" :aria-label="t('Next receipt number', 'Próximo número de recibo')" :class="[inputClass, 'w-[110px] text-right', receiptError ? 'border-danger-text' : '']" @change="saveReceiptNumber" />
                <code class="w-[90px] font-mono text-[13.5px] text-ink-500" data-cy="receipt-preview">{{ receiptNumberPreview(receiptNext) }}</code>
              </label>
            </section>

            <!-- What receipts show, beside the receipt -->
            <section aria-labelledby="h-rec">
              <div class="flex flex-col gap-1 pb-1">
                <h3 id="h-rec" :class="h2">{{ t('What receipts show', 'Qué muestran los recibos') }}</h3>
                <p :class="hint">{{ t('On the PDF patients download or are emailed.', 'En el PDF que el paciente descarga o recibe por correo.') }}</p>
              </div>
              <div class="flex flex-col gap-8 md:flex-row md:items-start">
                <div class="flex min-w-0 flex-1 flex-col">
                  <div v-for="g in receiptGroups" :key="g.label" class="flex flex-col pt-4">
                    <span class="pb-1 text-[13px] text-ink-500">{{ g.label }}</span>
                    <SettingsSwitchRow
                      v-for="o in g.options"
                      :key="o.key"
                      :model-value="o.on"
                      :title="o.label"
                      tone="ink"
                      :data-cy="`receipt-show-${o.key}`"
                      @update:model-value="setOption(o, $event)"
                    />
                  </div>
                </div>

                <!-- An illustration of the switches, not the real receipt
                     template: it follows each switch as it changes. -->
                <figure class="flex w-full shrink-0 flex-col gap-2 pt-4 md:w-[300px]" aria-hidden="true">
                  <figcaption class="text-[13px] text-ink-500">{{ t('Preview', 'Vista previa') }}</figcaption>
                  <div class="flex flex-col gap-3 rounded-ctl border border-line bg-white p-5 text-[12px] text-ink-900" data-theme="light">
                    <div class="flex items-start justify-between">
                      <span v-if="!hideLogo" class="flex h-10 w-10 items-center justify-center rounded-ctl border border-line text-[10px] text-ink-500">LOGO</span>
                      <span v-else />
                      <span class="text-right leading-snug"><strong class="text-[13px] font-medium">{{ t('Receipt', 'Recibo') }} {{ receiptNumberPreview(receiptNext) }}</strong><br />{{ new Date().toLocaleDateString('es-ES') }}</span>
                    </div>
                    <div class="leading-snug">
                      <strong class="font-medium">{{ t('Patient name', 'Nombre del paciente') }}</strong>
                      <template v-if="showDob"><br />{{ t('Born', 'Nacimiento') }} 14/03/1987</template>
                      <template v-if="showSsn"><br />DNI 00000000T</template>
                    </div>
                    <div class="flex flex-col gap-1 border-y border-line-row py-2">
                      <div class="flex justify-between"><span>{{ t('Visit', 'Visita') }}</span><span>{{ formatMoney(4000) }}</span></div>
                      <div v-if="!hideProvider" class="text-ink-500">{{ t('Practitioner', 'Profesional') }}: …</div>
                      <div v-if="showTaxes" class="flex justify-between text-ink-500"><span>{{ t('Tax', 'Impuestos') }}</span><span>{{ formatMoney(0) }}</span></div>
                    </div>
                    <div class="flex justify-between text-[13px] font-medium"><span>Total</span><span>{{ formatMoney(4000) }}</span></div>
                    <div v-if="!hidePayments" class="flex justify-between"><span>{{ t('Paid', 'Pagado') }}</span><span>{{ formatMoney(4000) }}</span></div>
                    <div v-if="!hideInvoiceBalance" class="flex justify-between"><span>{{ t('Outstanding', 'Pendiente') }}</span><span>{{ formatMoney(0) }}</span></div>
                    <div v-if="!hideAccountBalance" class="flex justify-between"><span>{{ t('Account balance', 'Saldo de la cuenta') }}</span><span>{{ formatMoney(0) }}</span></div>
                    <div v-if="!hideNextVisit" class="border-t border-line-row pt-2 text-ink-500">{{ t('Your next visit: …', 'Tu próxima visita: …') }}</div>
                  </div>
                </figure>
              </div>
            </section>

            <!-- Receipt email -->
            <section aria-labelledby="h-email" class="flex flex-col">
              <h3 id="h-email" :class="[h2, 'pb-1']">{{ t('Receipt email', 'Correo del recibo') }}</h3>
              <SettingsSwitchRow
                :model-value="sendAutomatically"
                tone="ink"
                data-cy="receipt-send-automatically"
                :title="t('Email the receipt when the visit is paid', 'Enviar el recibo por correo al cobrar')"
                :description="t('What new patients start with; it can be changed on each patient.', 'Lo que tienen los pacientes nuevos; se cambia en cada paciente.')"
                @update:model-value="setAutomatic"
              />
              <label class="flex flex-col gap-1.5 border-t border-line-row py-3 text-[14.5px] text-ink-900">
                {{ t('Subject', 'Asunto') }}
                <input v-model="emailSubject" type="text" data-cy="receipt-email-subject" :placeholder="us ? t('Empty: “Receipt” and its number', 'Vacío: «Receipt» y su número') : t('Empty: “Recibo” and its number', 'Vacío: «Recibo» y su número')" :class="[inputClass, 'w-full']" @change="saveEmailText" />
              </label>
              <label class="flex flex-col gap-1.5 border-t border-line-row py-3 text-[14.5px] text-ink-900">
                {{ t('Message', 'Mensaje') }}
                <textarea v-model="emailBody" rows="4" data-cy="receipt-email-body" :placeholder="t('Copy for automatic receipt emails sent to patients', 'Texto para los correos automáticos de recibo enviados a los pacientes')" class="rounded-ctl border border-line-control bg-surface px-3 py-2 text-[14px] leading-snug text-ink-900 focus:border-ink-500 focus:outline-none" @change="saveEmailText" />
                <span :class="hint">{{ t(`Write ${CLINIC_VAR} for the clinic’s name and ${PATIENT_VAR} for the patient’s first name.`, `Escribe ${CLINIC_VAR} para el nombre de la clínica y ${PATIENT_VAR} para el nombre del paciente.`) }}</span>
              </label>
            </section>
          </template>
        </div>
      </div>
    </div>
    <SettingsSaveState :state="saveState" />
  </div>
</template>

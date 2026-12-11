<script setup lang="ts">
import type { Ref } from 'vue'
import type { TablesUpdate } from '~/types/database.types'
import type { EditedTemplateResult, ExistingTemplate } from '~/utils/whatsappTemplateDraft'
import { languageServes } from '~/utils/whatsappTemplateBody'
import { DEFAULT_TEMPLATES, type DefaultTemplate, type DefaultTemplateKey } from '~/utils/whatsappDefaultTemplates'

// The number is connected, reconnected and set up by hand in Settings ›
// Integraciones (canvas 3): what was the Conexión tab sends there.
if (useRoute().query.tab === 'conexion') await navigateTo('/settings/integrations', { replace: true })

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()

const confirmationTemplateName = ref('')
const confirmationTemplateLanguage = ref('es')
const recallTemplateName = ref('')
const recallTemplateLanguage = ref('es')
const reminderTemplateName = ref('')
const reminderTemplateLanguage = ref('es')
const invoiceTemplateName = ref('')
const invoiceTemplateLanguage = ref('es')
const staffNotifyTemplateName = ref('')
const newLeadNotifyTemplateName = ref('')
const newLeadNotifyTemplateLanguage = ref('es')
const staffNotifyTemplateLanguage = ref('es')
// Whether Settings > Messages sends the confirmation and the reminder by
// WhatsApp (switched on, WhatsApp ticked). Then an empty template here is not
// a choice but a gap: the sender skips WhatsApp without a word, and the cron
// claims every visit anyway, so nothing is ever retried.
const sentByWhatsApp = ref<Record<string, boolean>>({})
// What the first-time list ticks to begin with: a deposit template only for a
// clinic whose visit types take one, an alert only where there is a number to send it to.
const usesDeposits = ref(false)
const hasBookingNotify = ref(false)
const hasLeadNotify = ref(false)

const hasStoredToken = ref(false)
const businessAccountId = ref('')
const phoneNumberId = ref('')

const route = useRoute()
const router = useRouter()
type View = 'quiroflow' | 'tuyas'
const view = computed<View>(() => (route.query.view === 'tuyas' ? 'tuyas' : 'quiroflow'))
function go(query: { view?: View }) {
  router.replace({ query: { ...route.query, ...query } })
}

const { showToast } = useToast()
const loading = ref(true)
const saving = ref(false)

// What Meta lists, with what an edit needs (templateEditBlocker, the dialog).
type Template = ExistingTemplate & { rejectedReason?: string | null }
const templates = ref<Template[]>([])
// Submitted and not approved: pending, rejected or paused at Meta.
const inReview = ref<Template[]>([])
const loadingTemplates = ref(false)
const templatesError = ref('')
// Meta's list has been read at least once, so "not in it" means something.
// Before that -- not connected yet, or the load failed -- the names are typed
// by hand and nothing can be said about whether Meta has them.
const templatesLoaded = ref(false)
const creatingTemplate = ref(false)
const justCreated = ref('')
function templateCreated(created: { name: string }) {
  creatingTemplate.value = false
  justEdited.value = ''
  justDeleted.value = ''
  justCreated.value = created.name
  loadTemplates()
}
// Editing one: the same dialog, opened on a template Meta already has.
const editingTemplate = ref<Template | null>(null)
const justEdited = ref('')
function templateEdited(edited: EditedTemplateResult) {
  const changed = editingTemplate.value
  editingTemplate.value = null
  justCreated.value = ''
  justDeleted.value = ''
  justEdited.value = edited.name
  // Meta reviews it again from now on. Shown so at once, rather than offering
  // a second edit Meta would refuse while its list catches up.
  if (changed) {
    templates.value = templates.value.filter((x) => x !== changed)
    inReview.value = [...inReview.value.filter((x) => x !== changed), { ...changed, status: 'PENDING', rejectedReason: null }]
  }
  loadTemplates()
}
const editBlocker = (tpl: Template) => templateEditBlocker(tpl)

// Deleting one, at Meta, after a confirmation. The server refuses while
// something still sends it, and names what; that list shows in the dialog.
const deletingTemplate = ref<Template | null>(null)
const deleteBusy = ref(false)
const deleteError = ref('')
const deleteUses = ref<{ en: string; es: string }[]>([])
const justDeleted = ref('')
function askDelete(tpl: Template) {
  deleteError.value = ''
  deleteUses.value = []
  deletingTemplate.value = tpl
}
async function confirmDelete() {
  const tpl = deletingTemplate.value
  if (!tpl?.id || deleteBusy.value) return
  deleteBusy.value = true
  deleteError.value = ''
  deleteUses.value = []
  try {
    await useStaffFetch(`/api/whatsapp/templates/${encodeURIComponent(tpl.id)}`, { method: 'DELETE' })
    deletingTemplate.value = null
    justCreated.value = ''
    justEdited.value = ''
    justDeleted.value = tpl.name
    loadTemplates()
  } catch (err: any) {
    const uses = err?.data?.data?.uses
    if (Array.isArray(uses) && uses.length) deleteUses.value = uses
    else deleteError.value = withServerDetail(t('Could not delete the template.', 'No se pudo eliminar la plantilla.'), err, t('Detail:', 'Detalle:'))
  } finally {
    deleteBusy.value = false
  }
}
function reviewLabel(status: string | undefined) {
  if (status === 'REJECTED') return t('Rejected', 'Rechazada')
  if (status === 'PAUSED') return t('Paused by Meta', 'Pausada por Meta')
  if (status === 'DISABLED') return t('Disabled by Meta', 'Desactivada por Meta')
  return t('In review', 'En revisión')
}

async function load() {
  loading.value = true
  // The tokens live in account_secrets; the page only learns which are
  // stored. Asked for beside the account row rather than after it: each is a
  // round trip of its own, and in a row they kept the page blank ~1 s.
  const tokenRead = useStaffFetch<{ whatsapp: boolean }>('/api/whatsapp/tokens').then(
    (tokens) => tokens.whatsapp,
    () => false,
  )
  const depositsRead = supabase
    .from('appointment_types')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', store.accountId!)
    .eq('online_payment_required', true)
    .then(({ count }) => (count ?? 0) > 0)
  const { data } = await supabase
    .from('accounts')
    .select(
      'whatsapp_phone_number_id, whatsapp_business_account_id, whatsapp_confirmation_template_name, whatsapp_confirmation_template_language, whatsapp_recall_template_name, whatsapp_recall_template_language, whatsapp_reminder_template_name, whatsapp_reminder_template_language, whatsapp_invoice_template_name, whatsapp_invoice_template_language, online_booking_notify_whatsapp_template_name, online_booking_notify_whatsapp_template_language, new_lead_notify_whatsapp_template_name, new_lead_notify_whatsapp_template_language, appointment_confirmation_enabled, appointment_confirmation_channels, appointment_reminder_enabled, appointment_reminder_channels, online_booking_notify_whatsapp, new_lead_notify_whatsapp',
    )
    .eq('id', store.accountId!)
    .maybeSingle()
  phoneNumberId.value = data?.whatsapp_phone_number_id ?? ''
  businessAccountId.value = data?.whatsapp_business_account_id ?? ''
  // Templates come from Meta and take the longest, so they are asked for as
  // soon as there is a business account to ask about -- beside the token
  // read, not after it. Without a token the answer is only used to be
  // discarded: the list is shown when the token read says one is stored.
  const earlyTemplates = businessAccountId.value ? settle(fetchTemplates()) : null
  hasStoredToken.value = await tokenRead
  applyTemplateColumns(data)
  hasBookingNotify.value = !!data?.online_booking_notify_whatsapp?.trim()
  hasLeadNotify.value = !!data?.new_lead_notify_whatsapp?.trim()
  usesDeposits.value = await depositsRead.then(
    (yes) => yes,
    () => false,
  )
  sentByWhatsApp.value = {
    confirmation: !!data?.appointment_confirmation_enabled && (data?.appointment_confirmation_channels ?? []).includes('whatsapp'),
    reminder: !!data?.appointment_reminder_enabled && (data?.appointment_reminder_channels ?? []).includes('whatsapp'),
  }
  loading.value = false

  if (hasStoredToken.value && businessAccountId.value) loadTemplates(earlyTemplates ?? undefined)
}
onMounted(load)

type TemplateColumns = { [K in TemplateColumn]?: string | null } | null | undefined
type TemplateColumn =
  | 'whatsapp_confirmation_template_name'
  | 'whatsapp_confirmation_template_language'
  | 'whatsapp_recall_template_name'
  | 'whatsapp_recall_template_language'
  | 'whatsapp_reminder_template_name'
  | 'whatsapp_reminder_template_language'
  | 'whatsapp_invoice_template_name'
  | 'whatsapp_invoice_template_language'
  | 'online_booking_notify_whatsapp_template_name'
  | 'online_booking_notify_whatsapp_template_language'
  | 'new_lead_notify_whatsapp_template_name'
  | 'new_lead_notify_whatsapp_template_language'
function applyTemplateColumns(data: TemplateColumns) {
  confirmationTemplateName.value = data?.whatsapp_confirmation_template_name ?? ''
  confirmationTemplateLanguage.value = data?.whatsapp_confirmation_template_language ?? 'es'
  recallTemplateName.value = data?.whatsapp_recall_template_name ?? ''
  recallTemplateLanguage.value = data?.whatsapp_recall_template_language ?? 'es'
  reminderTemplateName.value = data?.whatsapp_reminder_template_name ?? ''
  reminderTemplateLanguage.value = data?.whatsapp_reminder_template_language ?? 'es'
  invoiceTemplateName.value = data?.whatsapp_invoice_template_name ?? ''
  invoiceTemplateLanguage.value = data?.whatsapp_invoice_template_language ?? 'es'
  staffNotifyTemplateName.value = data?.online_booking_notify_whatsapp_template_name ?? ''
  newLeadNotifyTemplateName.value = data?.new_lead_notify_whatsapp_template_name ?? ''
  newLeadNotifyTemplateLanguage.value = data?.new_lead_notify_whatsapp_template_language ?? 'es'
  staffNotifyTemplateLanguage.value = data?.online_booking_notify_whatsapp_template_language ?? 'es'
}

// Sending QuiroFlow's own templates puts them in these columns server-side:
// read them again, or the next "Save changes" would write the old, empty
// choice back over them. Only these, so nothing else typed on the page is lost.
async function defaultsChanged() {
  const { data } = await supabase.from('accounts').select('whatsapp_confirmation_template_name, whatsapp_confirmation_template_language, whatsapp_recall_template_name, whatsapp_recall_template_language, whatsapp_reminder_template_name, whatsapp_reminder_template_language, whatsapp_invoice_template_name, whatsapp_invoice_template_language, online_booking_notify_whatsapp_template_name, online_booking_notify_whatsapp_template_language, new_lead_notify_whatsapp_template_name, new_lead_notify_whatsapp_template_language').eq('id', store.accountId!).maybeSingle()
  applyTemplateColumns(data)
  loadTemplates()
}

type TemplateList = { templates: Template[]; inReview?: Template[] }

function fetchTemplates() {
  return useStaffFetch<TemplateList>('/api/whatsapp/templates')
}

/** A request that never rejects, so one started early and never used does not report an unhandled rejection. */
function settle<T>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  return p.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  )
}

/** `pending`: a request load() already started, used instead of asking again. */
async function loadTemplates(pending?: ReturnType<typeof settle<TemplateList>>) {
  loadingTemplates.value = true
  templatesError.value = ''
  try {
    // Only a request load() started: bound straight to @click this gets the event.
    const result = await (pending instanceof Promise ? pending : settle(fetchTemplates()))
    if (!result.ok) throw result.error
    const { templates: list, inReview: underReview } = result.value
    templates.value = list
    inReview.value = underReview ?? []
    templatesLoaded.value = true
    loadTemplateFields(list)
  } catch (err: any) {
    templatesError.value = err?.data?.statusMessage ?? t('Failed to load templates', 'Error al cargar las plantillas')
  } finally {
    loadingTemplates.value = false
  }
}

// --- the six messages, one table ---
// Each message QuiroFlow can start a WhatsApp conversation with, and the
// approved template it uses. This replaces a name/language pair of text
// fields per message plus a row of "Use for …" buttons on each template --
// which had no button for the new-lead alert at all.
interface TemplateUse {
  key: string
  title: string
  when: string
  name: Ref<string>
  lang: Ref<string>
}
const USES = computed<TemplateUse[]>(() => [
  { key: 'confirmation', title: t('Appointment confirmation', 'Confirmación de cita'), when: t('When an appointment is booked. A patient’s own language is used when it has an approved variant.', 'Al reservar una cita. Se usa el idioma del paciente si tiene una variante aprobada.'), name: confirmationTemplateName, lang: confirmationTemplateLanguage },
  { key: 'reminder', title: t('Appointment reminder', 'Recordatorio de cita'), when: t('Before the appointment, as set in Messages.', 'Antes de la cita, según Mensajes.'), name: reminderTemplateName, lang: reminderTemplateLanguage },
  { key: 'recall', title: t('Recall', 'Revisión'), when: t('Pre-selected when staff send a recall; they can switch it each time.', 'Preseleccionada al enviar una revisión; se puede cambiar cada vez.'), name: recallTemplateName, lang: recallTemplateLanguage },
  // The one template here that must carry a file: the send attaches the PDF
  // to its document header, and Meta refuses a template without one.
  { key: 'invoice', title: t('Receipts and invoices', 'Recibos y facturas'), when: t('When staff press “Send by WhatsApp” on a receipt or an invoice. It needs a document header: the PDF goes there.', 'Cuando el personal pulsa «Enviar por WhatsApp» en un recibo o una factura. Necesita una cabecera de documento: ahí va el PDF.'), name: invoiceTemplateName, lang: invoiceTemplateLanguage },
  { key: 'staff-booking', title: t('New booking alert (to staff)', 'Aviso de reserva (al personal)'), when: t('To Online Booking’s notify number, when it has not written to the clinic in 24 h.', 'Al número de aviso de Reserva online, si no ha escrito a la clínica en 24 h.'), name: staffNotifyTemplateName, lang: staffNotifyTemplateLanguage },
  { key: 'staff-lead', title: t('New lead alert (to staff)', 'Aviso de lead (al personal)'), when: t('To the notify number in Leads. Fills name, phone, email, source.', 'Al número de aviso de Leads. Rellena nombre, teléfono, email y origen.'), name: newLeadNotifyTemplateName, lang: newLeadNotifyTemplateLanguage },
])

// QuiroFlow's own templates (utils/whatsappDefaultTemplates.ts) by the
// message they are for: what each has chosen now, and its controls.
const USE_OF_DEFAULT: Partial<Record<DefaultTemplateKey, string>> = {
  confirmation: 'confirmation',
  reminder: 'reminder',
  recall: 'recall',
  invoice: 'invoice',
  staff_booking: 'staff-booking',
  staff_lead: 'staff-lead',
}
const useOf = (d: DefaultTemplate) => USES.value.find((u) => u.key === USE_OF_DEFAULT[d.key]) ?? null
const chosenByDefault = computed(() => Object.fromEntries(DEFAULT_TEMPLATES.filter((d) => useOf(d)).map((d) => [d.key, useOf(d)!.name.value])))
// The controls open by themselves when there is something to say there, or
// when Meta's list could not be read and a name has to be typed.
// "Could not be read" is not "still being read": a row opened by itself stays
// open, so opening every row while the list was on its way left them all
// open after it arrived -- and a click on "···" in that moment closed the
// row it was meant to open.
const templatesUnavailable = computed(() => !templatesLoaded.value && !loading.value && !loadingTemplates.value)
function needsAttention(u: TemplateUse) {
  return (
    (sentByWhatsApp.value[u.key] && !u.name.value.trim()) ||
    invalidTemplateName(u) ||
    chosenMissingAtMeta(u) ||
    !!chosenInReview(u) ||
    lacksDocumentHeader(u)
  )
}
const autoOpenByDefault = computed(() =>
  Object.fromEntries(
    DEFAULT_TEMPLATES.filter((d) => useOf(d)).map((d) => {
      const u = useOf(d)!
      return [d.key, templatesUnavailable.value || needsAttention(u)]
    }),
  ),
)
// One of QuiroFlow's own names already at Meta (sent earlier, or by hand)
// but not chosen for its message: choosing it is one click, saved with the page.
function useDefaultAtMeta(d: DefaultTemplate) {
  const u = useOf(d)
  if (!u) return
  const variants = templates.value.filter((x) => x.name === d.name)
  const pick = variants.find((x) => x.language === 'es') ?? variants[0]
  u.name.value = d.name
  u.lang.value = pick?.language ?? 'es'
}
// "Your templates": everything at Meta that is not one of QuiroFlow's own.
const defaultNames = new Set(DEFAULT_TEMPLATES.map((d) => d.name))
const ownTemplates = computed(() => templates.value.filter((x) => !defaultNames.has(x.name)))
const ownInReview = computed(() => inReview.value.filter((x) => !defaultNames.has(x.name)))
const ownCount = computed(() => new Set([...ownTemplates.value, ...ownInReview.value].map((x) => x.name)).size)
const defaultsReady = computed(() => DEFAULT_TEMPLATES.filter((d) => templates.value.some((x) => x.name === (useOf(d) ? useOf(d)!.name.value : d.name))).length)

function useKey(name: string, lang: string) {
  return name ? `${name}|${lang}` : ''
}
function pickTemplate(use: TemplateUse, value: string) {
  const [name = '', lang = 'es'] = value.split('|')
  use.name.value = name
  use.lang.value = name ? lang : 'es'
}
// What the chosen template actually says, from Meta's list -- so a clinic
// picks by the words a patient will read, not by an internal name.
function templateBody(name: string, lang: string) {
  return templates.value.find((x) => x.name === name && x.language === lang)?.bodyText ?? ''
}
// A template stored before it was renamed or deleted at Meta still shows,
// flagged, rather than silently vanishing from the picker.
function isKnownTemplate(name: string, lang: string) {
  return templates.value.some((x) => x.name === name && x.language === lang)
}
// The chosen one when Meta has it but not approved -- in review after an
// edit, rejected, paused: still there, but not sendable until approved.
function chosenInReview(use: TemplateUse) {
  return use.name.value ? (inReview.value.find((x) => x.name === use.name.value && x.language === use.lang.value) ?? null) : null
}
// The chosen one when Meta has no template of that name and language at all,
// approved or otherwise. Every send of it is refused (#132001) and nothing
// else says so: one clinic had its names typed in before WhatsApp was
// connected, and a week of reminders failed while the picker showed them
// only as an option labelled "not in Meta's list".
function chosenMissingAtMeta(use: TemplateUse) {
  const name = use.name.value.trim()
  return templatesLoaded.value && !!name && !isKnownTemplate(name, use.lang.value) && !chosenInReview(use)
}
// Meta names a template with lowercase letters, digits and underscores only,
// so a name outside that can never be approved -- "confirmación_cita" was
// one. Said while it is typed, before there is a list to check it against.
function invalidTemplateName(use: TemplateUse) {
  const name = use.name.value.trim()
  return !!name && !/^[a-z0-9_]+$/.test(name)
}
// A name typed by hand is made one Meta can accept as it is typed:
// "Confirmación cita" becomes confirmacion_cita, so an accent cannot be
// saved at all. Not templateNameFrom (the dialog's title-to-name): that trims
// underscores at the ends, which would eat each "_" the moment it is typed.
// Idempotent on a valid name, so save() runs it on every name it writes.
function cleanTemplateName(raw: string) {
  return raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
}
function typeTemplateName(use: TemplateUse, event: Event) {
  const input = event.target as HTMLInputElement
  const cleaned = cleanTemplateName(input.value)
  use.name.value = cleaned
  // Vue leaves the field alone when the ref did not change (an "é" typed over
  // the "e" it becomes), so put the cleaned text back in it here as well.
  if (input.value !== cleaned) input.value = cleaned
}
// The chosen one, when it can be edited from here: Edit sits beside the
// message it changes, not only in the list further up.
function editableChoice(use: TemplateUse) {
  if (!use.name.value) return null
  const tpl = templates.value.find((x) => x.name === use.name.value && x.language === use.lang.value) ?? chosenInReview(use)
  return tpl && !editBlocker(tpl) ? tpl : null
}
// The receipt goes in the template's document header, so one without it is
// refused at send time. Said here, where it is chosen, rather than only then.
function lacksDocumentHeader(use: TemplateUse) {
  if (use.key !== 'invoice' || !use.name.value) return false
  const tpl = templates.value.find((x) => x.name === use.name.value && x.language === use.lang.value)
  return !!tpl && tpl.mediaHeaderFormat !== 'DOCUMENT'
}

// --- what fills each blank, and the same message in other languages ---
// For the two messages QuiroFlow fills from an appointment. Meta numbers a
// template's blanks and keeps nothing about what they mean, so each one is
// said here (utils/whatsappTemplateBody.ts). Kept per template, beside it,
// and saved with the page.
type Link = { name: string; language: string }
const templateKey = (name: string, language: string) => `${name}.${language}`
const fieldsByTemplate = ref<Record<string, (string | null)[]>>({})
const linksByTemplate = ref<Record<string, Link[]>>({})
// As last read, so Save writes only the templates whose choices changed.
const storedFields = ref<Record<string, string>>({})
const storedLinks = ref<Record<string, string>>({})
function loadTemplateFields(list: Template[]) {
  const fields: Record<string, (string | null)[]> = {}
  const links: Record<string, Link[]> = {}
  for (const tpl of list) {
    const k = templateKey(tpl.name, tpl.language)
    fields[k] = [...(tpl.sendValues?.body ?? [])]
    links[k] = [...(tpl.sendValues?.translations ?? [])]
  }
  fieldsByTemplate.value = fields
  linksByTemplate.value = links
  storedFields.value = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, JSON.stringify(v)]))
  storedLinks.value = Object.fromEntries(Object.entries(links).map(([k, v]) => [k, JSON.stringify(v)]))
}
const fillsFromAppointment = (use: TemplateUse) => use.key === 'confirmation' || use.key === 'reminder'
function chosenTemplate(use: TemplateUse) {
  return use.name.value ? (templates.value.find((x) => x.name === use.name.value && x.language === use.lang.value) ?? null) : null
}
function fieldsModel(tpl: Pick<Template, 'name' | 'language'>) {
  return fieldsByTemplate.value[templateKey(tpl.name, tpl.language)] ?? []
}
function setFields(tpl: Pick<Template, 'name' | 'language'>, value: (string | null)[]) {
  fieldsByTemplate.value = { ...fieldsByTemplate.value, [templateKey(tpl.name, tpl.language)]: value }
}
// Templates of another name and a language the chosen one has no variant in:
// a variant under the same name is already picked by the patient's language.
function otherLanguageTemplates(use: TemplateUse) {
  const chosen = chosenTemplate(use)
  if (!chosen) return []
  const covered = templates.value.filter((x) => x.name === chosen.name).map((x) => x.language)
  return templates.value.filter((x) => x.name !== chosen.name && !covered.some((l) => languageServes(x.language, l) || languageServes(l, x.language)))
}
function linksFor(use: TemplateUse): Link[] {
  const chosen = chosenTemplate(use)
  return chosen ? (linksByTemplate.value[templateKey(chosen.name, chosen.language)] ?? []) : []
}
function isLinked(use: TemplateUse, tpl: Template) {
  return linksFor(use).some((l) => l.name === tpl.name && l.language === tpl.language)
}
function toggleLink(use: TemplateUse, tpl: Template, on: boolean) {
  const chosen = chosenTemplate(use)
  if (!chosen) return
  // One template per language: ticking another in a language replaces it.
  const rest = linksFor(use).filter((l) => !(l.name === tpl.name && l.language === tpl.language) && l.language !== tpl.language)
  linksByTemplate.value = { ...linksByTemplate.value, [templateKey(chosen.name, chosen.language)]: on ? [...rest, { name: tpl.name, language: tpl.language }] : rest }
}
function linkedTemplates(use: TemplateUse) {
  return linksFor(use)
    .map((l) => templates.value.find((x) => x.name === l.name && x.language === l.language))
    .filter((x): x is Template => !!x)
}
async function saveTemplateFields(): Promise<boolean> {
  const keys = new Set([...Object.keys(fieldsByTemplate.value), ...Object.keys(linksByTemplate.value)])
  for (const k of keys) {
    const fields = fieldsByTemplate.value[k] ?? []
    const links = linksByTemplate.value[k] ?? []
    const fieldsChanged = JSON.stringify(fields) !== (storedFields.value[k] ?? '[]')
    const linksChanged = JSON.stringify(links) !== (storedLinks.value[k] ?? '[]')
    if (!fieldsChanged && !linksChanged) continue
    const tpl = templates.value.find((x) => templateKey(x.name, x.language) === k)
    if (!tpl) continue
    try {
      await useStaffFetch('/api/whatsapp/template-fields', {
        method: 'PUT',
        body: { name: tpl.name, language: tpl.language, ...(fieldsChanged ? { body: fields } : {}), ...(linksChanged ? { translations: links } : {}) },
      })
      if (fieldsChanged) storedFields.value = { ...storedFields.value, [k]: JSON.stringify(fields) }
      if (linksChanged) storedLinks.value = { ...storedLinks.value, [k]: JSON.stringify(links) }
    } catch (e: any) {
      showToast(withServerDetail(t(`Could not save what fills “${tpl.name}”.`, `No se pudo guardar qué rellena «${tpl.name}».`), e, t('Detail:', 'Detalle:')), 'error')
      return false
    }
  }
  return true
}

const connected = computed(() => !!(phoneNumberId.value && businessAccountId.value && hasStoredToken.value))

const inputClass = 'h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 placeholder:text-ink-faint2 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand'

async function save() {
  saving.value = true
  const update: TablesUpdate<'accounts'> = {
    whatsapp_confirmation_template_name: cleanTemplateName(confirmationTemplateName.value.trim()) || null,
    whatsapp_confirmation_template_language: confirmationTemplateLanguage.value.trim() || 'es',
    whatsapp_recall_template_name: cleanTemplateName(recallTemplateName.value.trim()) || null,
    whatsapp_recall_template_language: recallTemplateLanguage.value.trim() || 'es',
    whatsapp_reminder_template_name: cleanTemplateName(reminderTemplateName.value.trim()) || null,
    whatsapp_reminder_template_language: reminderTemplateLanguage.value.trim() || 'es',
    whatsapp_invoice_template_name: cleanTemplateName(invoiceTemplateName.value.trim()) || null,
    whatsapp_invoice_template_language: invoiceTemplateLanguage.value.trim() || 'es',
    online_booking_notify_whatsapp_template_name: cleanTemplateName(staffNotifyTemplateName.value.trim()) || null,
    new_lead_notify_whatsapp_template_name: cleanTemplateName(newLeadNotifyTemplateName.value.trim()) || null,
    new_lead_notify_whatsapp_template_language: newLeadNotifyTemplateLanguage.value.trim() || 'es',
    online_booking_notify_whatsapp_template_language: staffNotifyTemplateLanguage.value.trim() || 'es',
  }
  const { error: updateError } = await supabase.from('accounts').update(update).eq('id', store.accountId!)
  saving.value = false
  if (updateError) {
    showToast(updateError.message, 'error')
    return
  }
  if (!(await saveTemplateFields())) return

  showToast(t('Saved', 'Guardado'))
  if (hasStoredToken.value && businessAccountId.value) loadTemplates()
}
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('WhatsApp', 'WhatsApp')">
      <UiBtn variant="primary" data-cy="whatsapp-save" :disabled="saving || loading" @click="save">{{ saving ? t('Saving…', 'Guardando…') : t('Save changes', 'Guardar cambios') }}</UiBtn>
    </PageHeader>
    <div class="flex-1 overflow-y-auto">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[940px] flex-1 flex-col gap-4" data-cy="whatsapp-settings" :data-ready="loading ? undefined : 'true'">
          <p class="text-[13.5px] text-ink-muted">
            {{ t('The approved templates QuiroFlow starts each conversation with. The number itself is connected in Integrations.', 'Las plantillas aprobadas con las que QuiroFlow inicia cada conversación. El número se conecta en Integraciones.') }}
          </p>

          <template v-if="loading">
            <UiSkeleton class="h-24 w-full rounded-card" />
            <UiSkeleton class="h-72 w-full rounded-card" />
          </template>
          <template v-else>
              <p v-if="!connected" class="text-[13.5px] text-ink-500" data-cy="whatsapp-templates-connect-first">
                {{ t('Connect WhatsApp first: templates are sent to Meta from your own number.', 'Conecta WhatsApp primero: las plantillas se envían a Meta desde tu número.') }}
                <NuxtLink to="/settings/integrations" class="font-medium text-ink-900 hover:text-brand">{{ t('Connect in Integrations', 'Conectar en Integraciones') }}</NuxtLink>
              </p>
              <div role="tablist" :aria-label="t('Which templates', 'Qué plantillas')" class="flex gap-1 self-start rounded-[10px] bg-surface-subtle p-1">
                <button
                  type="button"
                  role="tab"
                  :aria-selected="view === 'quiroflow'"
                  data-cy="whatsapp-view-quiroflow"
                  class="min-h-[36px] rounded-[7px] px-3.5 text-[14px]"
                  :class="view === 'quiroflow' ? 'bg-surface font-semibold text-ink-900 shadow-sm' : 'text-ink-500'"
                  @click="go({ view: 'quiroflow' })"
                >
                  {{ t('QuiroFlow’s', 'Las de QuiroFlow') }}
                  <span v-if="templatesLoaded" class="ml-1 font-normal text-ink-muted">{{ t(`${defaultsReady} of ${DEFAULT_TEMPLATES.length}`, `${defaultsReady} de ${DEFAULT_TEMPLATES.length}`) }}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  :aria-selected="view === 'tuyas'"
                  data-cy="whatsapp-view-mine"
                  class="min-h-[36px] rounded-[7px] px-3.5 text-[14px]"
                  :class="view === 'tuyas' ? 'bg-surface font-semibold text-ink-900 shadow-sm' : 'text-ink-500'"
                  @click="go({ view: 'tuyas' })"
                >
                  {{ t('Your templates', 'Tus plantillas') }}
                  <span v-if="templatesLoaded" class="ml-1 font-normal text-ink-muted">{{ ownCount }}</span>
                </button>
              </div>

              <p v-if="templatesError" class="border-t border-line-row px-[18px] py-2.5 text-[13px] font-normal text-danger-text">{{ templatesError }}</p>
              <p v-if="justCreated" class="border-t border-line-row bg-success-bg px-[18px] py-2.5 text-[13px] text-success-text" data-cy="whatsapp-template-created">
                {{ t(`"${justCreated}" was sent to Meta. Once it is approved you can choose it here and in your automations.`, `«${justCreated}» se ha enviado a Meta. Cuando la aprueben podrás elegirla aquí y en tus automatizaciones.`) }}
              </p>
              <p v-if="justEdited" class="border-t border-line-row bg-success-bg px-[18px] py-2.5 text-[13px] text-success-text" data-cy="whatsapp-template-edited">
                {{ t(`The change to "${justEdited}" was sent to Meta. It reviews it again, usually within minutes.`, `El cambio en «${justEdited}» se ha enviado a Meta. La vuelve a revisar, normalmente en unos minutos.`) }}
              </p>
              <p v-if="justDeleted" class="border-t border-line-row bg-success-bg px-[18px] py-2.5 text-[13px] text-success-text" data-cy="whatsapp-template-deleted">
                {{ t(`"${justDeleted}" was deleted at Meta.`, `«${justDeleted}» se ha eliminado en Meta.`) }}
              </p>

              <SettingsWhatsAppDefaultTemplates
                v-if="view === 'quiroflow'"
                :templates="templates"
                :in-review="inReview"
                :loaded="templatesLoaded"
                :connected="connected"
                :chosen="chosenByDefault"
                :auto-open="autoOpenByDefault"
                :account-id="store.accountId ?? ''"
                :uses-deposits="usesDeposits"
                :has-booking-notify="hasBookingNotify"
                :has-lead-notify="hasLeadNotify"
                :open-key="typeof route.query.open === 'string' ? route.query.open : null"
                @changed="defaultsChanged"
                @edit="editingTemplate = $event"
                @use="useDefaultAtMeta"
              >
                <!-- Another template for this message, and what fills its blanks. -->
                <template #use="{ template: d }">
                  <template v-for="u in useOf(d) ? [useOf(d)!] : []" :key="u.key">
                    <div :data-template-use="u.key" class="flex min-w-0 flex-col gap-1.5 rounded-card border border-line-row px-4 py-3">
                        <!-- Picked from Meta's list once it has loaded; typed by hand when it cannot be. -->
                        <select
                          v-if="templates.length > 0"
                          :value="useKey(u.name.value, u.lang.value)"
                          :aria-labelledby="`use-${u.key}`"
                          data-cy="whatsapp-template-select"
                          :class="[inputClass, 'w-full']"
                          @change="pickTemplate(u, ($event.target as HTMLSelectElement).value)"
                        >
                          <option value="">{{ t('None — not sent', 'Ninguna — no se envía') }}</option>
                          <option v-if="u.name.value && !isKnownTemplate(u.name.value, u.lang.value)" :value="useKey(u.name.value, u.lang.value)">
                            {{ u.name.value }} · {{ u.lang.value }} · {{ chosenInReview(u) ? reviewLabel(chosenInReview(u)!.status) : t('not in Meta’s list', 'no está en Meta') }}
                          </option>
                          <option v-for="tpl in templates" :key="tpl.name + tpl.language" :value="useKey(tpl.name, tpl.language)">{{ tpl.name }} · {{ tpl.language }} · {{ tpl.category }}</option>
                        </select>
                        <div v-else class="flex gap-2">
                          <input :value="u.name.value" type="text" placeholder="template_name" autocapitalize="off" spellcheck="false" @input="typeTemplateName(u, $event)" :aria-label="t(`${u.title}: template name`, `${u.title}: nombre de la plantilla`)" data-cy="whatsapp-template-name" :class="[inputClass, 'min-w-0 flex-1 tabular-nums text-[13px]']" />
                          <input v-model="u.lang.value" type="text" placeholder="es" :aria-label="t(`${u.title}: language`, `${u.title}: idioma`)" :class="[inputClass, 'w-16 text-center']" />
                        </div>
                        <p v-if="sentByWhatsApp[u.key] && !u.name.value.trim()" role="alert" class="text-[12.5px] font-normal leading-snug text-warning-text" data-cy="whatsapp-use-needed">
                          {{ t('Messages sends this by WhatsApp, so until a template is chosen here it is not sent by WhatsApp at all.', 'En Mensajes se envía por WhatsApp, así que hasta que elijas aquí una plantilla no se envía por WhatsApp.') }}
                        </p>
                        <p v-if="templateBody(u.name.value, u.lang.value)" class="line-clamp-2 text-[12.5px] leading-snug text-ink-500">“{{ templateBody(u.name.value, u.lang.value) }}”</p>
                        <template v-if="fillsFromAppointment(u) && chosenTemplate(u)">
                          <SettingsWhatsAppTemplateFields
                            :name="chosenTemplate(u)!.name"
                            :language="chosenTemplate(u)!.language"
                            :body-text="chosenTemplate(u)!.bodyText"
                            :model-value="fieldsModel(chosenTemplate(u)!)"
                            @update:model-value="setFields(chosenTemplate(u)!, $event)"
                          />
                          <!-- Made as separate templates per language: say which are the
                          same message, so each patient gets theirs. -->
                          <div v-if="otherLanguageTemplates(u).length" class="flex flex-col gap-1.5" data-cy="whatsapp-template-languages">
                            <span class="text-[12.5px] font-normal text-ink-700">{{ t('The same message in other languages', 'El mismo mensaje en otros idiomas') }}</span>
                            <span class="text-[12px] leading-snug text-ink-muted">{{ t('A patient whose language this template is not in gets the one ticked for their language.', 'Un paciente cuyo idioma no tiene esta plantilla recibe la marcada para su idioma.') }}</span>
                            <label v-for="tpl in otherLanguageTemplates(u)" :key="tpl.name + tpl.language" class="flex items-center gap-2 text-[13px] text-ink-900">
                              <input
                                type="checkbox"
                                class="h-4 w-4 accent-brand"
                                :checked="isLinked(u, tpl)"
                                :data-link-template="`${tpl.name}.${tpl.language}`"
                                data-cy="whatsapp-template-language-link"
                                @change="toggleLink(u, tpl, ($event.target as HTMLInputElement).checked)"
                              />
                              <span class="tabular-nums">{{ tpl.name }}</span>
                              <span class="text-ink-muted">· {{ tpl.language }}</span>
                            </label>
                            <SettingsWhatsAppTemplateFields
                              v-for="linked in linkedTemplates(u)"
                              :key="`fields-${linked.name}.${linked.language}`"
                              :name="linked.name"
                              :language="linked.language"
                              :body-text="linked.bodyText"
                              :model-value="fieldsModel(linked)"
                              @update:model-value="setFields(linked, $event)"
                            />
                          </div>
                        </template>
                        <p v-if="chosenInReview(u)" class="text-[12.5px] font-normal leading-snug text-warning-text" data-cy="whatsapp-use-in-review">
                          {{ t(`This template is not approved at Meta right now (${reviewLabel(chosenInReview(u)!.status)}), so this message may not be sent until it is.`, `Esta plantilla no está aprobada en Meta ahora mismo (${reviewLabel(chosenInReview(u)!.status)}), así que puede que este mensaje no se envíe hasta que lo esté.`) }}
                        </p>
                        <p v-if="invalidTemplateName(u)" class="text-[12.5px] font-normal leading-snug text-danger-text" data-cy="whatsapp-use-invalid-name">
                          {{ t('Meta only allows lowercase letters, numbers and _ in a template name (no accents or spaces), so this one can never be approved and this message will not be sent.', 'Meta solo admite minúsculas, números y _ en el nombre de una plantilla (sin tildes ni espacios), así que esta nunca se podrá aprobar y este mensaje no se enviará.') }}
                        </p>
                        <p v-else-if="chosenMissingAtMeta(u)" class="text-[12.5px] font-normal leading-snug text-danger-text" data-cy="whatsapp-use-missing-at-meta">
                          {{ t(`Meta has no template called “${u.name.value.trim()}” in “${u.lang.value}”, so this message is not being sent. Choose an approved one, or create it with this name and wait for Meta to approve it.`, `Meta no tiene ninguna plantilla «${u.name.value.trim()}» en «${u.lang.value}», así que este mensaje no se está enviando. Elige una aprobada, o créala con este nombre y espera a que Meta la apruebe.`) }}
                        </p>
                        <button v-if="editableChoice(u)" type="button" class="self-start text-[12.5px] font-normal text-brand hover:underline" data-cy="whatsapp-use-edit" @click="editingTemplate = editableChoice(u)">
                          {{ t('Edit this template', 'Editar esta plantilla') }}
                        </button>
                        <p v-if="lacksDocumentHeader(u)" class="text-[12.5px] font-normal leading-snug text-warning-text" data-cy="whatsapp-invoice-template-no-document">
                          {{ t('This template has no document header, so the PDF cannot be attached. Choose one whose header is a document.', 'Esta plantilla no tiene cabecera de documento, así que no se puede adjuntar el PDF. Elige una cuya cabecera sea un documento.') }}
                        </p>
                    </div>
                  </template>
                </template>
              </SettingsWhatsAppDefaultTemplates>

              <section v-else aria-labelledby="h-templates" class="flex flex-col" data-cy="whatsapp-own-templates">
              <div class="flex flex-wrap items-start gap-3 pb-3">
                <div class="min-w-[240px] flex-1">
                  <h2 id="h-templates" class="text-[18px] font-semibold text-ink-900">{{ t('Your templates', 'Tus plantillas') }}</h2>
                  <p class="mt-1 text-[13.5px] leading-snug text-ink-muted">{{ t('The ones you made yourself: for automations, campaigns and what the team sends by hand.', 'Las que has creado tú: para automatizaciones, campañas y lo que envíe el equipo a mano.') }}</p>
                </div>
                <div class="flex flex-wrap gap-2">
                  <UiBtn :disabled="loadingTemplates || !hasStoredToken || !businessAccountId" data-cy="whatsapp-templates-refresh" @click="loadTemplates()">
                    {{ loadingTemplates ? t('Loading…', 'Cargando…') : t('Refresh from Meta', 'Actualizar desde Meta') }}
                  </UiBtn>
                  <UiBtn variant="primary" :disabled="!hasStoredToken || !businessAccountId" data-cy="whatsapp-template-create" @click="creatingTemplate = true">
                    {{ t('New template', 'Nueva plantilla') }}
                  </UiBtn>
                </div>
              </div>
              <!-- Submitted but not usable yet: a template does not vanish
              between creating it and Meta approving it, and a rejection says
              why. -->
              <div v-if="ownInReview.length" class="flex flex-col gap-1.5 border-t border-line-row px-[18px] py-3" data-cy="whatsapp-templates-in-review">
                <span class="text-[12.5px] font-normal text-ink-700">{{ t('Waiting on Meta', 'Pendientes de Meta') }}</span>
                <div v-for="tpl in ownInReview" :key="tpl.name + tpl.language" class="flex flex-wrap items-center gap-2 text-[13px]" :data-template-row="tpl.name">
                  <span class="tabular-nums text-ink-900">{{ tpl.name }}</span>
                  <span class="text-ink-muted">· {{ tpl.language }}</span>
                  <UiPill :tone="tpl.status === 'REJECTED' || tpl.status === 'DISABLED' ? 'danger' : 'warning'" dot>{{ reviewLabel(tpl.status) }}</UiPill>
                  <span v-if="tpl.rejectedReason" class="text-[12px] text-ink-muted">{{ t(templateRejectionReason(tpl.rejectedReason).en, templateRejectionReason(tpl.rejectedReason).es) }}</span>
                  <!-- A rejection is fixed by changing it, not by starting again under a new name.
                  When it cannot be changed (Meta is still reviewing it), say why rather than only hide Edit. -->
                  <span v-if="editBlocker(tpl)" class="text-[12px] text-ink-muted" data-cy="whatsapp-template-edit-blocked">{{ t(editBlocker(tpl)!.en, editBlocker(tpl)!.es) }}</span>
                  <button v-if="!editBlocker(tpl)" type="button" class="text-[12.5px] font-normal text-brand hover:underline" :data-template-edit="tpl.name" data-cy="whatsapp-template-edit" @click="editingTemplate = tpl">
                    {{ t('Edit', 'Editar') }}
                  </button>
                  <button v-if="tpl.id" type="button" class="text-[12.5px] font-normal text-danger-text hover:underline" :data-template-delete="tpl.name" data-cy="whatsapp-template-delete" @click="askDelete(tpl)">
                    {{ t('Delete', 'Eliminar') }}
                  </button>
                </div>
              </div>
              <!-- Every approved template, to change one: the table below only
              shows the five QuiroFlow sends itself, not the guides and offers
              the automations send. -->
              <details v-if="ownTemplates.length" class="group border-t border-line-row" data-cy="whatsapp-templates-all">
                <summary class="flex min-h-[44px] cursor-pointer list-none items-center gap-2 px-[18px] text-[13px] font-normal text-ink-700 hover:bg-surface-subtle">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="transition-transform group-open:rotate-90"><path d="M9 6l6 6-6 6" /></svg>
                  {{ t(`Approved (${ownTemplates.length}): edit or delete`, `Aprobadas (${ownTemplates.length}): editar o eliminar`) }}
                </summary>
                <ul class="flex flex-col pb-1">
                  <li v-for="tpl in ownTemplates" :key="tpl.name + tpl.language" class="flex flex-wrap items-start gap-x-3 gap-y-1 border-t border-line-row px-[18px] py-2.5 text-[13px]" :data-template-row="tpl.name">
                    <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span><span class="tabular-nums text-ink-900">{{ tpl.name }}</span> <span class="text-ink-muted">· {{ tpl.language }} · {{ tpl.category === 'MARKETING' ? t('Marketing', 'Marketing') : tpl.category === 'UTILITY' ? t('Service', 'Servicio') : tpl.category }}</span></span>
                      <span class="line-clamp-2 text-[12.5px] leading-snug text-ink-500">“{{ tpl.bodyText }}”</span>
                      <span v-if="editBlocker(tpl)" class="text-[12px] text-ink-muted" data-cy="whatsapp-template-edit-blocked">{{ t(editBlocker(tpl)!.en, editBlocker(tpl)!.es) }}</span>
                    </div>
                    <div class="flex shrink-0 gap-2">
                      <UiBtn v-if="!editBlocker(tpl)" :data-template-edit="tpl.name" data-cy="whatsapp-template-edit" @click="editingTemplate = tpl">{{ t('Edit', 'Editar') }}</UiBtn>
                      <UiBtn v-if="tpl.id" class="!text-danger-text" :data-template-delete="tpl.name" data-cy="whatsapp-template-delete" @click="askDelete(tpl)">{{ t('Delete', 'Eliminar') }}</UiBtn>
                    </div>
                  </li>
                </ul>
              </details>
              </section>

              <SettingsWhatsAppTemplateDialog v-if="creatingTemplate" @close="creatingTemplate = false" @created="templateCreated" />
              <SettingsWhatsAppTemplateDialog v-if="editingTemplate" :template="editingTemplate" @close="editingTemplate = null" @edited="templateEdited" />
              <UiConfirmDialog
                v-if="deletingTemplate"
                tone="danger"
                :title="t(`Delete “${deletingTemplate.name}” (${deletingTemplate.language})?`, `¿Eliminar «${deletingTemplate.name}» (${deletingTemplate.language})?`)"
                :confirm-label="deleteBusy ? t('Deleting…', 'Eliminando…') : t('Delete template', 'Eliminar plantilla')"
                :cancel-label="t('Cancel', 'Cancelar')"
                :busy="deleteBusy"
                :disabled="deleteUses.length > 0"
                @confirm="confirmDelete"
                @cancel="deletingTemplate = null"
              >
                <p class="text-[14px] leading-snug text-ink-700">
                  {{ t('It is deleted at Meta, in this language only, and cannot be recovered. Meta may not let the same name be used for a new template for up to 30 days.', 'Se elimina en Meta, solo en este idioma, y no se puede recuperar. Meta puede no dejar usar el mismo nombre en una plantilla nueva durante hasta 30 días.') }}
                </p>
                <div v-if="deleteUses.length" class="flex flex-col gap-1 rounded-ctl bg-warning-bg px-3 py-2.5 text-[13px] text-warning-text" data-cy="whatsapp-template-delete-in-use">
                  <strong>{{ t('It is still being sent from here. Choose another template there first:', 'Todavía se envía desde aquí. Elige otra plantilla ahí primero:') }}</strong>
                  <span v-for="u in deleteUses" :key="u.en">· {{ t(u.en, u.es) }}</span>
                </div>
                <p v-if="deleteError" class="text-[13px] font-normal text-danger-text" data-cy="whatsapp-template-delete-error">{{ deleteError }}</p>
              </UiConfirmDialog>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

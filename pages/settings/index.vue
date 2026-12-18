<script setup lang="ts">
// The Settings home, as index C of the «lujo y simplicidad» canvas (9hPF9UaL…,
// chosen 9 Dec 2026): every page at a glance in a grid of small groups, a
// search above it, and no menu down the side. Inside a page its own group
// shows across the top (components/settings/Nav.vue), and "Ajustes" in the
// top bar comes back here.
//
// The groups, labels, order inside a group and who sees what come from
// useSettingsNavItems, the same definition the pages' tabs and the command
// palette read; this page only chooses the order of the groups, with the
// ones used every week first.

// 16px line icons, one per group, from the canvas.
const GROUP_ICONS: Record<string, string> = {
  scheduling: 'M2.5 4h11v9.5h-11zM2.5 7h11M5.5 2.5v3M10.5 2.5v3',
  billing: 'M2 4.5h12v7H2zM2 7h12M4.5 9.5h2',
  communication: 'M2.5 3.5h11v7H7L4 13v-2.5H2.5z',
  clinic: 'M3 13.5V4.5L8 2l5 2.5v9M2 13.5h12M6.5 13.5v-3h3v3',
  sell: 'M2.5 8.5V2.5h6l5 5-6 6zM5.5 5.5h.01',
  record: 'M8 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3 14c.5-3 2.5-4.5 5-4.5s4.5 1.5 5 4.5',
  patients: 'M4.5 1.5h7v13h-7zM7.5 12.5h1',
  clinical: 'M4 1.5h5.5L12 4v10.5H4zM6.5 8h3.5M6.5 10.5h3.5',
  acquisition: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 10.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  connections: 'M6.5 9.5l3-3M7 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 0 1 4.5 9l1-1',
  data: 'M8 1.5l5 2v4c0 3-2.2 5.3-5 6.5-2.8-1.2-5-3.5-5-6.5v-4z',
  developers: 'M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5',
}
const HOME_ORDER = ['scheduling', 'billing', 'communication', 'clinic', 'sell', 'record', 'patients', 'clinical', 'acquisition', 'connections', 'data', 'developers']

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const router = useRouter()

// What each page is for, in a few words: shown when the pointer rests on it
// and searched, with the words people type for it (untranslated on purpose:
// they only have to match). A page with no entry is still listed.
const DETAILS = computed<Record<string, { description: string; words?: string }>>(() => ({
  '/settings/integrations': { description: t('WhatsApp, Instagram, Stripe and Meta', 'WhatsApp, Instagram, Stripe y Meta'), words: 'google conectar connect numero number facebook messenger dm anuncio ads pixel conversiones conversions formulario' },
  '/settings/clinics': { description: t('Locations, hours and holidays', 'Sedes, horarios y festivos'), words: 'horario hours festivo holiday direccion address' },
  '/settings/clinic-type': { description: t('Your profession, its words and what you use', 'Tu profesión, sus palabras y lo que usas'), words: 'fisioterapia physio osteopatia podologia psicologia nutricion quiropractica modulo module listados postura ejercicios dolor' },
  '/settings/team': { description: t('Who signs in and what they do', 'Quién entra y qué hace'), words: 'usuario user profesional practitioner invitar invite' },
  '/settings/roles': { description: t('What each role can see and do', 'Qué puede ver y hacer cada rol'), words: 'permiso permission' },
  '/settings/appointment-types': { description: t('Duration, colour and price', 'Duración, color y precio'), words: 'visita visit servicio duracion' },
  '/settings/reschedule-reasons': { description: t('What moving or cancelling costs', 'Lo que cuesta mover o cancelar'), words: 'cancelar cancel mover reprogramar reschedule motivo reason' },
  '/settings/rooms': { description: t('Where each visit is booked', 'Dónde se reserva cada cita'), words: 'sala room cabina box' },
  '/settings/online-booking': { description: t('What can be booked online, and when', 'Qué se reserva online y cuándo'), words: 'web widget enlace link reservar book' },
  '/settings/app': { description: t('Join code, what it shows, notices and your brand', 'Código, qué muestra, avisos y tu marca'), words: 'movil mobile qr app aviso banner resena review logo color colour marca brand white label' },
  '/settings/patient-types': { description: t('Groups such as Young or Over 65', 'Grupos como Joven o Mayor de 65') },
  '/settings/referral-sources': { description: t('How patients found you', 'Cómo te conocieron'), words: 'origen origin fuente referencia referral source' },
  '/settings/tags': { description: t('Rename and delete', 'Renombrar y borrar'), words: 'tag' },
  '/settings/fields': { description: t('What the record holds and Add patient asks for', 'Qué tiene la ficha y qué pide Añadir paciente'), words: 'campo field personalizado custom nuevo paciente new patient telefono phone pais country' },
  '/settings/care-plans': { description: t('Review, maintenance and discharge', 'Revisión, mantenimiento y alta'), words: 'plan tratamiento treatment' },
  '/settings/note-templates': { description: t('The note for each kind of visit', 'La nota según el tipo de visita'), words: 'nota note soap' },
  '/settings/docs': { description: t('Templates with the patient’s details', 'Plantillas con los datos del paciente'), words: 'consentimiento consent formulario form' },
  '/settings/letters': { description: t('Printed on your letterhead', 'Con vuestro membrete'), words: 'informe report membrete letterhead' },
  '/settings/education': { description: t('Readings and videos for patients', 'Lecturas y vídeos para pacientes'), words: 'video ejercicio exercise' },
  '/settings/services': { description: t('What you bill for', 'Lo que facturas'), words: 'precio price' },
  '/settings/products': { description: t('Counter sales, stock and margin', 'Mostrador, stock y margen'), words: 'producto product inventario inventory' },
  '/settings/packages': { description: t('Session bundles', 'Bonos de sesiones'), words: 'bono package' },
  '/settings/gift-vouchers': { description: t('What you sell as a gift', 'Lo que vendes para regalar'), words: 'regalo gift' },
  '/settings/memberships': { description: t('Recurring plans', 'Planes recurrentes'), words: 'suscripcion subscription cuota' },
  '/settings/payments': { description: t('Methods and automatic charges', 'Métodos y cobros automáticos'), words: 'stripe tarjeta card efectivo cash bizum metodo method' },
  '/settings/invoicing': { description: t('Fiscal data and numbering', 'Datos fiscales y numeración'), words: 'iva vat impuesto tax irpf serie numeracion nif cif factura invoice' },
  '/settings/superbills': { description: t('Codes and NPI for insurance statements', 'Códigos y NPI para los extractos del seguro'), words: 'superbill cpt icd npi ein insurance seguro reembolso' },
  '/settings/receipts': { description: t('Numbering, what they show and their email', 'Numeración, lo que muestran y su correo'), words: 'recibo receipt justificante inv correo email' },
  '/settings/verifactu': { description: t('Records sent to the AEAT', 'Envío de registros a la AEAT'), words: 'aeat hacienda certificado certificate' },
  '/settings/third-parties': { description: t('Insurers and companies', 'Mutuas y empresas'), words: 'mutua aseguradora insurer' },
  '/settings/messages': { description: t('What is sent on its own, and the WhatsApp templates', 'Lo que se envía solo y las plantillas de WhatsApp'), words: 'recordatorio reminder confirmacion confirmation sms email correo whatsapp plantilla template aviso alert equipo team' },
  '/settings/webchat': { description: t('A chat button on your website', 'Un botón de chat en tu web'), words: 'chat web' },
  '/settings/saved-replies': { description: t('Ready-made answers for the Inbox', 'Respuestas listas para la Bandeja'), words: 'respuesta reply' },
  '/settings/leads': { description: t('Pipeline and where leads come from', 'Embudo y de dónde llegan'), words: 'embudo pipeline anuncio ads meta facebook' },
  '/settings/recalls': { description: t('Who follows up, and why patients stop', 'Quién llama y por qué dejan de venir'), words: 'recuperar recall' },
  '/settings/reviews': { description: t('Your Google review link', 'Tu enlace de reseñas de Google'), words: 'resena review google' },
  '/settings/import': { description: t('From PracticeHub or a CSV file', 'Desde PracticeHub o un archivo CSV'), words: 'importar import csv practicehub' },
  '/settings/files': { description: t('Missing files and their size', 'Archivos que faltan y su tamaño'), words: 'archivo file' },
  '/settings/activity': { description: t('Who changed and opened what', 'Quién cambió y abrió qué'), words: 'auditoria audit log registro' },
  '/settings/privacy': { description: t('How long records are kept', 'Cuánto se conservan las historias'), words: 'rgpd gdpr retencion retention anonimizar' },
  '/settings/developers': { description: t('Tokens and documentation', 'Tokens y documentación'), words: 'api token' },
  '/settings/webhooks': { description: t('Tell another system about changes', 'Avisar a otro sistema de los cambios'), words: 'webhook' },
}))

const { groups: navGroups } = useSettingsNavItems()
const visible = computed(() => new Set(navGroups.value.flatMap((g) => g.items.map((i) => i.to))))

// A grey figure beside a page (how many types, rooms, people; that bookings
// are closed), and a line under one that needs looking at. Each costs one
// small read, only for pages this person can open; a read that fails says
// nothing rather than something wrong.
const hints = ref<Record<string, string>>({})
const attention = ref<Record<string, string>>({})

async function loadHints() {
  const found: Record<string, string> = {}
  const warn: Record<string, string> = {}
  const checks: Promise<void>[] = []
  const count = (to: string, run: () => PromiseLike<{ count: number | null; error: unknown }>) => {
    if (!visible.value.has(to)) return
    checks.push(
      (async () => {
        const { count: n, error } = await run()
        if (!error && n) found[to] = String(n)
      })(),
    )
  }
  count('/settings/appointment-types', () => supabase.from('appointment_types').select('id', { count: 'exact', head: true }).is('archived_at', null))
  count('/settings/rooms', () => supabase.from('calendar_resources').select('id', { count: 'exact', head: true }))
  count('/settings/team', () => supabase.from('team_members').select('id', { count: 'exact', head: true }).eq('account_id', store.accountId!).is('deleted_at', null))
  if (visible.value.has('/settings/online-booking')) {
    checks.push(
      (async () => {
        const { data, error } = await supabase.from('clinics').select('online_booking_enabled').is('archived_at', null)
        if (error || !data?.length) return
        if (!data.some((c) => c.online_booking_enabled)) found['/settings/online-booking'] = t('Closed', 'Cerrada')
      })(),
    )
  }
  if (visible.value.has('/settings/messages')) {
    checks.push(
      (async () => {
        const { data, error } = await supabase
          .from('accounts')
          .select('appointment_confirmation_enabled, appointment_confirmation_channels, appointment_reminder_enabled, appointment_reminder_channels, whatsapp_confirmation_template_name, whatsapp_reminder_template_name')
          .eq('id', store.accountId!)
          .maybeSingle()
        if (error || !data) return
        // The same defaults and the same rule as the Messages page's own warning.
        const missing = (enabled: boolean | null, channels: string[] | null, template: string | null) => (enabled ?? true) && (channels ?? ['whatsapp']).includes('whatsapp') && !template?.trim()
        if (missing(data.appointment_confirmation_enabled, data.appointment_confirmation_channels, data.whatsapp_confirmation_template_name) || missing(data.appointment_reminder_enabled, data.appointment_reminder_channels, data.whatsapp_reminder_template_name)) {
          warn['/settings/messages'] = t('No WhatsApp template chosen', 'Falta elegir la plantilla de WhatsApp')
        }
      })(),
    )
  }
  if (visible.value.has('/settings/products')) {
    checks.push(
      (async () => {
        const { data, error } = await supabase.from('services_products').select('stock_units, min_stock').eq('kind', 'product')
        if (error || !data) return
        const low = data.filter((p) => ['low', 'out'].includes(stockStatus(p.stock_units, p.min_stock))).length
        if (low > 0) warn['/settings/products'] = low === 1 ? t('1 product low on stock', '1 producto con poco stock') : t(`${low} products low on stock`, `${low} productos con poco stock`)
      })(),
    )
  }
  await Promise.allSettled(checks)
  hints.value = found
  attention.value = warn
}
onMounted(loadHints)

// The search: a page matches on its name, its group's name, its line and its
// words, ignoring case and accents, from the start of a word: "iva" finds
// Facturación (IVA), not Privacidad.
const query = ref('')
const fold = (s: string) => ` ${s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')}`

const groups = computed(() => {
  const q = fold(query.value).trimEnd()
  const rank = (key: string) => {
    const i = HOME_ORDER.indexOf(key)
    return i === -1 ? HOME_ORDER.length : i
  }
  return [...navGroups.value]
    .sort((a, b) => rank(a.key) - rank(b.key))
    .map((g) => ({
      key: g.key,
      label: g.label,
      icon: GROUP_ICONS[g.key] ?? GROUP_ICONS.clinic!,
      items: g.items
        .map((item) => ({ to: item.to, label: item.label, description: DETAILS.value[item.to]?.description ?? '', words: DETAILS.value[item.to]?.words ?? '', hint: hints.value[item.to] ?? '', attention: attention.value[item.to] ?? '' }))
        .filter((item) => !q.trim() || fold(`${item.label} ${g.label} ${item.description} ${item.words}`).includes(q)),
    }))
    .filter((g) => g.items.length > 0)
})

function openFirst() {
  const first = groups.value[0]?.items[0]
  if (query.value.trim() && first) router.push(first.to)
}
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Settings', 'Ajustes')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="mx-auto max-w-[1240px] px-4 pb-16 pt-6 sm:px-8 sm:pt-9">
        <label class="flex h-9 w-full items-center gap-2 rounded-ctl border border-line px-3 text-ink-muted focus-within:border-ink-500 sm:w-[340px] touch:h-11">
          <svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" stroke-linecap="round" /></svg>
          <span class="sr-only">{{ t('Search settings', 'Buscar en ajustes') }}</span>
          <input
            v-model="query"
            type="search"
            :placeholder="t('Search: “VAT”, “reminder”, “room”…', 'Buscar: «iva», «recordatorio», «sala»…')"
            class="min-w-0 flex-1 border-0 bg-transparent p-0 text-[14px] text-ink-900 outline-none placeholder:text-ink-muted focus:ring-0"
            data-cy="settings-search"
            @keydown.enter.prevent="openFirst"
            @keydown.esc="query = ''"
          >
        </label>

        <div v-if="groups.length" class="mt-8 grid grid-cols-1 gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-cy="settings-home">
          <section v-for="group in groups" :key="group.key" :aria-labelledby="`settings-group-${group.key}`" :data-group="group.key">
            <h2 :id="`settings-group-${group.key}`" class="mb-1 flex items-center gap-2.5 border-b border-line-divider pb-2 text-[14.5px] font-medium text-ink-900">
              <svg class="h-4 w-4 shrink-0 text-ink-500" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="group.icon" /></svg>
              {{ group.label }}
            </h2>
            <ul>
              <li v-for="item in group.items" :key="item.to">
                <NuxtLink
                  :to="item.to"
                  :title="item.description || undefined"
                  class="flex h-8 items-center justify-between gap-3 text-[14px] text-ink-700 transition-colors hover:text-ink-900 touch:h-11"
                  :data-cy="`settings-home-link-${item.to.split('/').pop()}`"
                >
                  <span class="truncate">{{ item.label }}</span>
                  <span v-if="item.hint" class="shrink-0 text-[12.5px] text-ink-faint" :data-cy="`settings-home-hint-${item.to.split('/').pop()}`">{{ item.hint }}</span>
                </NuxtLink>
                <p v-if="item.attention" class="-mt-1 mb-1.5 flex items-center gap-1.5 text-[12.5px] leading-snug text-ink-700" :data-cy="`settings-home-attention-${item.to.split('/').pop()}`">
                  <svg class="h-3 w-3 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 5v3.5M8 11h.01" stroke-linecap="round" /></svg>
                  {{ item.attention }}
                </p>
              </li>
            </ul>
          </section>
        </div>
        <p v-else class="mt-8 text-[14px] text-ink-muted" data-cy="settings-search-empty">{{ t('Nothing in Settings matches that.', 'Nada en Ajustes coincide con eso.') }}</p>
      </div>
    </div>
  </div>
</template>

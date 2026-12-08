<script setup lang="ts">
const ICONS = {
  swatch:
    'M4.098 19.902a3.75 3.75 0 005.304 0l6.401-6.402M6.75 21A3.75 3.75 0 013 17.25V4.125C3 3.504 3.504 3 4.125 3h5.25c.621 0 1.125.504 1.125 1.125v4.072M6.75 21a3.75 3.75 0 003.75-3.75V8.197M6.75 21h13.125c.621 0 1.125-.504 1.125-1.125v-5.25c0-.621-.504-1.125-1.125-1.125h-4.072M10.5 8.197l2.88-2.88c.438-.439 1.15-.439 1.59 0l3.712 3.713c.44.44.44 1.152 0 1.59l-2.879 2.88M6.75 17.25h.008v.008H6.75v-.008z',
  building: 'M2.25 21h19.5m-18-18v18m10.5-18v18m6-13.5V21M6.75 6.75h.75m-.75 3h.75m-.75 3h.75m3-6h.75m-.75 3h.75m-.75 3h.75M6.75 21v-3.375c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21',
  users:
    'M18 18.72a9.094 9.094 0 003.741-.479 3 3 0 00-4.682-2.72m.94 3.198l.001.031c0 .225-.012.447-.037.666A11.944 11.944 0 0112 21c-2.17 0-4.207-.576-5.963-1.584A6.062 6.062 0 016 18.719m12 0a5.971 5.971 0 00-.941-3.197m0 0A5.995 5.995 0 0012 12.75a5.995 5.995 0 00-5.058 2.772m0 0a3 3 0 00-4.681 2.72 8.986 8.986 0 003.74.477m.94-3.197a5.971 5.971 0 00-.94 3.197M15 6.75a3 3 0 11-6 0 3 3 0 016 0zm6 3a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0zm-13.5 0a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0z',
  userCircle:
    'M17.982 18.725A7.488 7.488 0 0012 15.75a7.488 7.488 0 00-5.982 2.975m11.963 0a9 9 0 10-11.963 0m11.963 0A8.966 8.966 0 0112 21a8.966 8.966 0 01-5.982-2.275M15 9.75a3 3 0 11-6 0 3 3 0 016 0z',
  tag: 'M9.568 3H5.25A2.25 2.25 0 003 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 005.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 009.568 3zM6 6h.008v.008H6V6z',
  calendar: 'M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z',
  shoppingBag:
    'M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007z',
  gift: 'M21 11.25v8.25a1.5 1.5 0 01-1.5 1.5H4.5a1.5 1.5 0 01-1.5-1.5v-8.25M12 4.875A2.625 2.625 0 109.375 7.5H12m0-2.625V7.5m0-2.625A2.625 2.625 0 1114.625 7.5H12m0 0V21m-8.25-13.5h16.5a1.125 1.125 0 011.125 1.125v1.5a1.125 1.125 0 01-1.125 1.125H3.75a1.125 1.125 0 01-1.125-1.125v-1.5A1.125 1.125 0 013.75 7.5z',
  badgeCheck:
    'M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z',
  creditCard:
    'M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5z',
  chatBubble:
    'M8.625 12a.375.375 0 11-.75 0 .375.375 0 01.75 0zM12.375 12a.375.375 0 11-.75 0 .375.375 0 01.75 0zM16.125 12a.375.375 0 11-.75 0 .375.375 0 01.75 0zM21 12c0 4.556-4.03 8.25-9 8.25-1.09 0-2.134-.175-3.107-.497l-4.418 1.259a.75.75 0 01-.927-.928l1.26-4.418A8.987 8.987 0 013 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25z',
  documentText:
    'M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m6.75 12l-3-3m0 0l-3 3m3-3v6m-1.5-15H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z',
  arrowDownTray: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3',
  paperClip:
    'M18.375 12.739l-7.693 7.693a4.5 4.5 0 01-6.364-6.364l10.94-10.94A3 3 0 1119.5 7.372L8.552 18.32m.009-.01l-.01.01m5.699-9.941l-7.81 7.81a1.5 1.5 0 002.112 2.13',
  bolt: 'M3.75 13.5l10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z',
  lockClosed:
    'M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z',
  codeBracket: 'M17.25 6.75L22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3l-4.5 16.5',
  globe:
    'M12 21a9.004 9.004 0 008.716-6.747M12 21a9.004 9.004 0 01-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 017.843 4.582M12 3a8.997 8.997 0 00-7.843 4.582m15.686 0A11.953 11.953 0 0112 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0121 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0112 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 013 12c0-1.605.42-3.113 1.157-4.418',
  bookmark: 'M17.593 3.322c1.1.128 1.907 1.077 1.907 2.185V21L12 17.25 4.5 21V5.507c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0111.186 0z',
  link: 'M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244',
  devicePhoneMobile: 'M10.5 1.5H8.25A2.25 2.25 0 006 3.75v16.5a2.25 2.25 0 002.25 2.25h7.5A2.25 2.25 0 0018 20.25V3.75a2.25 2.25 0 00-2.25-2.25H13.5m-3 0V3h3V1.5m-3 0h3m-3 18.75h3',
}

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()

// The Settings menu, with a short line under each page: the groups, labels,
// order and who sees what come from useSettingsNavItems, the same definition
// the menu and the command palette read. This page used to keep a list of
// its own, and had fallen four pages behind the menu. A page with no entry
// here is still listed, without a line.
//
// Laid out as the owner chose on 7 Dec 2026 ("Ajustes — lujo y simplicidad",
// option C): no cards, the group's name on the left, a plain line icon. The
// lines say what a page is for in a few words; what used to be a paragraph
// here belongs on the page itself.
const DETAILS = computed<Record<string, { description: string; icon: string }>>(() => ({
  '/settings/integrations': { description: t('WhatsApp, Instagram, Stripe and Meta', 'WhatsApp, Instagram, Stripe y Meta'), icon: ICONS.link },
  '/settings/clinics': { description: t('Locations, hours and holidays', 'Sedes, horarios y festivos'), icon: ICONS.building },
  '/settings/team': { description: t('Who signs in and what they do', 'Quién entra y qué hace'), icon: ICONS.users },
  '/settings/roles': { description: t('What each role can see and do', 'Qué puede ver y hacer cada rol'), icon: ICONS.lockClosed },
  '/settings/appointment-types': { description: t('Duration, colour and price', 'Duración, color y precio'), icon: ICONS.tag },
  '/settings/reschedule-reasons': { description: t('What moving or cancelling costs', 'Lo que cuesta mover o cancelar'), icon: ICONS.calendar },
  '/settings/rooms': { description: t('Where each visit is booked', 'Dónde se reserva cada cita'), icon: ICONS.calendar },
  '/settings/online-booking': { description: t('What can be booked online, and when', 'Qué se reserva online y cuándo'), icon: ICONS.globe },
  '/settings/app': { description: t('Join code, QR and announcements', 'Código, QR y avisos'), icon: ICONS.devicePhoneMobile },
  '/settings/branding': { description: t('Your logo and colour in the app', 'Tu logo y tu color en la app'), icon: ICONS.swatch },
  '/settings/patient-types': { description: t('Groups such as Young or Over 65', 'Grupos como Joven o Mayor de 65'), icon: ICONS.tag },
  '/settings/referral-sources': { description: t('How patients found you', 'Cómo te conocieron'), icon: ICONS.tag },
  '/settings/tags': { description: t('Rename, merge and delete', 'Renombrar, unir y borrar'), icon: ICONS.tag },
  '/settings/new-patient-fields': { description: t('What Add patient asks for', 'Qué pide Añadir paciente'), icon: ICONS.userCircle },
  '/settings/custom-fields': { description: t('Your own fields on the record', 'Tus propios campos en la ficha'), icon: ICONS.tag },
  '/settings/care-plans': { description: t('Review, maintenance and discharge', 'Revisión, mantenimiento y alta'), icon: ICONS.calendar },
  '/settings/note-templates': { description: t('The note for each kind of visit', 'La nota según el tipo de visita'), icon: ICONS.documentText },
  '/settings/docs': { description: t('Templates with the patient’s details', 'Plantillas con los datos del paciente'), icon: ICONS.documentText },
  '/settings/letters': { description: t('Printed on your letterhead', 'Con vuestro membrete'), icon: ICONS.documentText },
  '/settings/education': { description: t('Readings and videos for patients', 'Lecturas y vídeos para pacientes'), icon: ICONS.documentText },
  '/settings/services': { description: t('What you bill for', 'Lo que facturas'), icon: ICONS.shoppingBag },
  '/settings/products': { description: t('Counter sales, stock and margin', 'Mostrador, stock y margen'), icon: ICONS.shoppingBag },
  '/settings/packages': { description: t('Session bundles', 'Bonos de sesiones'), icon: ICONS.gift },
  '/settings/gift-vouchers': { description: t('What you sell as a gift', 'Lo que vendes para regalar'), icon: ICONS.gift },
  '/settings/memberships': { description: t('Recurring plans', 'Planes recurrentes'), icon: ICONS.badgeCheck },
  '/settings/payments': { description: t('Methods, and cards through Stripe', 'Métodos y tarjeta con Stripe'), icon: ICONS.creditCard },
  '/settings/invoicing': { description: t('Fiscal data and numbering', 'Datos fiscales y numeración'), icon: ICONS.documentText },
  '/settings/verifactu': { description: t('Records sent to the AEAT', 'Envío de registros a la AEAT'), icon: ICONS.lockClosed },
  '/settings/third-parties': { description: t('Insurers and companies', 'Mutuas y empresas'), icon: ICONS.building },
  '/settings/messages': { description: t('Confirmation and reminder', 'Confirmación y recordatorio'), icon: ICONS.bolt },
  '/settings/whatsapp': { description: t('Your number and templates', 'Tu número y las plantillas'), icon: ICONS.chatBubble },
  '/settings/instagram': { description: t('Direct messages in the Inbox', 'Mensajes directos en la Bandeja'), icon: ICONS.chatBubble },
  '/settings/webchat': { description: t('A chat button on your website', 'Un botón de chat en tu web'), icon: ICONS.chatBubble },
  '/settings/saved-replies': { description: t('Ready-made answers for the Inbox', 'Respuestas listas para la Bandeja'), icon: ICONS.bookmark },
  '/settings/team-alerts': { description: t('Who hears about bookings and leads', 'A quién avisar de reservas y leads'), icon: ICONS.bolt },
  '/settings/leads': { description: t('Pipeline and ads', 'Embudo y anuncios'), icon: ICONS.bolt },
  '/settings/recalls': { description: t('Who follows up, and why patients stop', 'Quién llama y por qué dejan de venir'), icon: ICONS.bookmark },
  '/settings/reviews': { description: t('Your Google review link', 'Tu enlace de reseñas de Google'), icon: ICONS.badgeCheck },
  '/settings/import': { description: t('From PracticeHub or a CSV file', 'Desde PracticeHub o un archivo CSV'), icon: ICONS.arrowDownTray },
  '/settings/files': { description: t('Missing files and their size', 'Archivos que faltan y su tamaño'), icon: ICONS.paperClip },
  '/settings/activity': { description: t('Who changed and opened what', 'Quién cambió y abrió qué'), icon: ICONS.lockClosed },
  '/settings/privacy': { description: t('How long records are kept', 'Cuánto se conservan las historias'), icon: ICONS.lockClosed },
  '/settings/developers': { description: t('Tokens and documentation', 'Tokens y documentación'), icon: ICONS.codeBracket },
  '/settings/webhooks': { description: t('Tell another system about changes', 'Avisar a otro sistema de los cambios'), icon: ICONS.bolt },
}))

// A page that needs looking at says so under its line, the way the owner
// asked when choosing option C. Only checks that cost one small read each,
// and only for pages this person can open; a check that fails says nothing
// rather than putting a wrong warning on the page.
const attention = ref<Record<string, string>>({})
const { groups: navGroups } = useSettingsNavItems()
const visible = computed(() => new Set(navGroups.value.flatMap((g) => g.items.map((i) => i.to))))

async function loadAttention() {
  const found: Record<string, string> = {}
  const checks: Promise<void>[] = []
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
          found['/settings/messages'] = t('No WhatsApp template chosen', 'Falta elegir la plantilla de WhatsApp')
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
        if (low > 0) found['/settings/products'] = low === 1 ? t('1 product low on stock', '1 producto con poco stock') : t(`${low} products low on stock`, `${low} productos con poco stock`)
      })(),
    )
  }
  await Promise.allSettled(checks)
  attention.value = found
}
onMounted(loadAttention)

const groups = computed(() =>
  navGroups.value.map((g) => ({
    label: g.label,
    items: g.items.map((item) => ({ to: item.to, label: item.label, description: DETAILS.value[item.to]?.description ?? '', icon: DETAILS.value[item.to]?.icon ?? ICONS.tag, attention: attention.value[item.to] ?? '' })),
  })),
)
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Settings', 'Ajustes')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="mx-auto max-w-[1180px] px-4 pb-16 pt-6 sm:px-8 sm:pt-10">
        <p class="text-[14px] text-ink-muted2">{{ t('Manage how your clinic runs in QuiroFlow.', 'Gestiona cómo funciona tu clínica en QuiroFlow.') }}</p>
        <div class="mt-6 sm:mt-8" data-cy="settings-home">
          <section v-for="(group, gi) in groups" :key="group.label" :aria-labelledby="`settings-group-${gi}`" class="flex flex-col gap-x-8 gap-y-1 border-t border-line-divider py-5 lg:flex-row lg:py-6">
            <h2 :id="`settings-group-${gi}`" class="px-3.5 text-[14px] font-medium text-ink-900 lg:w-[200px] lg:shrink-0 lg:px-0 lg:pt-3.5">{{ group.label }}</h2>
            <div class="grid min-w-0 flex-1 grid-cols-1 gap-x-4 gap-y-0.5 sm:grid-cols-2 xl:grid-cols-3">
              <NuxtLink v-for="item in group.items" :key="item.to" :to="item.to" class="flex items-start gap-3.5 rounded-[10px] p-3.5 transition-colors hover:bg-surface-sidebarHover" :data-cy="`settings-home-link-${item.to.split('/').pop()}`">
                <svg class="mt-px h-5 w-5 shrink-0 text-ink-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" :d="item.icon" />
                </svg>
                <span class="min-w-0">
                  <span class="block text-[14px] text-ink-900">{{ item.label }}</span>
                  <span v-if="item.description" class="mt-0.5 block text-[13px] leading-snug text-ink-muted2">{{ item.description }}</span>
                  <span v-if="item.attention" class="mt-1 flex items-center gap-1.5 text-[13px] leading-snug text-ink-700" :data-cy="`settings-home-attention-${item.to.split('/').pop()}`">
                    <svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 5v3.5M8 11h.01" stroke-linecap="round" /></svg>
                    {{ item.attention }}
                  </span>
                </span>
              </NuxtLink>
            </div>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>

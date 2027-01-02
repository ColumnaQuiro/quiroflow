<script setup lang="ts">
import { newBlockId, pageTemplates } from '~/utils/reportBlocks'

const ICONS = {
  bell: 'M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0',
  calendar: 'M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z',
  squares:
    'M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z',
  chartBar:
    'M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z',
  trendingUp: 'M2.25 18L9 11.25l4.306 4.306a11.95 11.95 0 015.814-5.518l2.74-1.22m0 0l-5.94-2.28m5.94 2.28l-2.28 5.941',
  billing: 'M3 10h18M7 15h1m4 0h1m-7 4h12a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z',
  exclamationTriangle:
    'M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z',
  badgeCheck:
    'M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z',
  arrowDownTray: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3',
  // A page of figures: a sheet with a folded corner.
  page: 'M6 3h8l4 4v14H6zM14 3v4h4',
  // A cake with one candle, as the calendar's birthday chip.
  // A box: what a clinic keeps on its shelves.
  box: 'M21 7.5l-9-4.5-9 4.5m18 0v9l-9 4.5m9-13.5l-9 4.5m0 9l-9-4.5v-9m9 13.5v-9m-9-4.5l9 4.5',
  // A ticket: a bono's sessions.
  ticket: 'M16.5 6v.75m0 3v.75m0 3v.75m0 3V18m-9-5.25h5.25M7.5 15h3M3.375 5.25c-.621 0-1.125.504-1.125 1.125v3.026a2.999 2.999 0 010 5.198v3.026c0 .621.504 1.125 1.125 1.125h17.25c.621 0 1.125-.504 1.125-1.125v-3.026a2.999 2.999 0 010-5.198V6.375c0-.621-.504-1.125-1.125-1.125H3.375z',
  cake: 'M12 3c.7.8 1 1.4 1 1.9a1 1 0 01-2 0c0-.5.3-1.1 1-1.9zM12 7.5v4M5 11.5h14a1.5 1.5 0 011.5 1.5v7.5h-17V13A1.5 1.5 0 015 11.5zM3.5 16c1.4 1 2.8 1 4.2 0s2.8-1 4.3 0 2.8 1 4.3 0 2.8-1 4.2 0',
}
const t = useT()
const { formatShortDate } = useDates()
// Grouped as Settings home C (lujo y simplicidad, 7 Dec 2026): the group on
// the left, one line per report with its icon and a short sentence.
const allGroups = computed(() => [
  {
    label: t('Money', 'Dinero'),
    items: [
      { to: '/reports/income', label: t('Income & Payments', 'Ingresos y pagos'), description: t('Revenue over time, by method, practitioner, and service', 'Ingresos a lo largo del tiempo, por método, profesional y servicio'), icon: ICONS.billing },
      { to: '/reports/daily-transactions', label: t('Daily Transactions', 'Transacciones del día'), description: t('Every payment and refund on a given day, for end-of-day cash reconciliation.', 'Todos los pagos y reembolsos de un día, para el cuadre de caja.'), icon: ICONS.calendar },
      { to: '/reports/debtors', label: t('Debtors', 'Deudores'), description: t('Package/bono purchases with no paid receipt', 'Compras de bonos/paquetes sin recibo pagado'), icon: ICONS.exclamationTriangle },
      { to: '/billing/third-parties', label: t('Third parties owed', 'Pendiente de terceros'), description: t('What insurers, mutuas and companies owe, aged, and the payments received from them.', 'Lo que deben aseguradoras, mutuas y empresas, por antigüedad, y los cobros recibidos.'), icon: ICONS.billing },
      { to: '/reports/facturas', label: t('Issued facturas', 'Facturas emitidas'), description: taxName.value === 'IVA' ? t('Every factura issued in the period, with its IVA', 'Todas las facturas emitidas en el periodo, con su IVA') : t('Every factura issued in the period, with its IGIC', 'Todas las facturas emitidas en el periodo, con su IGIC'), icon: ICONS.billing },
      { to: '/reports/gestoria', label: t('Accountant', 'Gestoría'), description: taxName.value === 'IVA' ? t('Facturas, IVA and visits for the quarter, in one download', 'Facturas, IVA y visitas del trimestre, en una descarga') : t('Facturas, IGIC and visits for the quarter, in one download', 'Facturas, IGIC y visitas del trimestre, en una descarga'), icon: ICONS.arrowDownTray },
      { to: '/reports/my-month', label: t('My month', 'Mi mes'), description: t('What you did, what you collected and what you will be paid', 'Lo que has hecho, lo que has cobrado y lo que vas a cobrar'), icon: ICONS.billing },
      { to: '/reports/collections', label: t('Collections', 'Cobros'), description: t('Each payment, its commission, the clinic’s part and its receipt', 'Cada cobro, su comisión, la parte del centro y su justificante'), icon: ICONS.billing },
      { to: '/reports/accounts', label: t('Month accounts', 'Cuentas del mes'), description: t('What is left for the clinic and how much you can take out', 'Lo que queda para el centro y cuánto puedes retirar'), icon: ICONS.billing },
      { to: '/reports/bono-reserve', label: t('Bono reserve', 'Reserva de bonos'), description: t('Money of bonos whose sessions are still to be done', 'El dinero de los bonos con sesiones por hacer'), icon: ICONS.ticket },
      { to: '/reports/taxes', label: t('Taxes', 'Impuestos'), description: t('What you set aside each quarter and what was really paid', 'Lo que apartas cada trimestre y lo que se paga de verdad'), icon: ICONS.billing },
      { to: '/reports/year', label: t('Year', 'Año'), description: t('The accounts of every month of the year', 'Las cuentas de todos los meses del año'), icon: ICONS.chartBar },
      { to: '/reports/commissions', label: t('Commissions', 'Comisiones'), description: t('What each person earned, from their pay plan', 'Lo que ha generado cada persona, según su retribución'), icon: ICONS.billing },
      { to: '/reports/profitability', label: t('Profitability by practitioner', 'Rentabilidad por profesional'), description: t('What each practitioner brings in, beside what they cost', 'Lo que aporta cada profesional, frente a lo que cuesta'), icon: ICONS.billing },
      { to: '/reports/income-performance', label: t('Income Performance', 'Rendimiento de ingresos'), description: t('Compare practitioners month over month', 'Compara profesionales mes a mes'), icon: ICONS.trendingUp },
      { to: '/reports/memberships', label: t('Memberships', 'Membresías'), description: t('Active count, monthly revenue, and failed payments', 'Recuento activo, ingresos mensuales y pagos fallidos'), icon: ICONS.badgeCheck },
      { to: '/reports/bonos', label: t('Bonos', 'Bonos'), description: t('Bonos sold in the period, and the sessions still to use', 'Bonos vendidos en el periodo y las sesiones que quedan por usar'), icon: ICONS.ticket },
      { to: '/reports/stock', label: t('Stock', 'Stock'), description: t('Sales, deliveries and adjustments of each product', 'Ventas, entradas y ajustes de cada producto'), icon: ICONS.box },
    ],
  },
  {
    label: t('Schedule & patients', 'Agenda y pacientes'),
    items: [
      { to: '/reports/statistics', label: t('Statistics', 'Estadísticas'), description: t('Visit-type counts, conversion, and retention', 'Recuentos por tipo de visita, conversión y retención'), icon: ICONS.chartBar },
      { to: '/reports/exams', label: t('Exams', 'Exámenes'), description: t('Each exam and the adjustments since', 'Cada examen y los ajustes desde entonces'), icon: ICONS.badgeCheck },
      { to: '/reports/upcoming-visits', label: t('Upcoming Visits', 'Próximas visitas'), description: t('Appointment distribution across the month', 'Distribución de citas a lo largo del mes'), icon: ICONS.calendar },
      { to: '/reports/appointment-distribution', label: t('Appointment Distribution', 'Distribución de citas'), description: t('Volume and show-up rate by shift and time of day', 'Volumen y tasa de asistencia por turno y hora del día'), icon: ICONS.squares },
      { to: '/reports/patient-flow', label: t('Patient Flow', 'Flujo de pacientes'), description: t('Time in the clinic and punctuality', 'Tiempo en la clínica y puntualidad'), icon: ICONS.squares },
      { to: '/reports/retention', label: t('Retention', 'Retención'), description: t('Who comes back, and who finishes their plan', 'Quién vuelve y quién termina su plan'), icon: ICONS.trendingUp },
      { to: '/reports/birthdays', label: t('Birthdays', 'Cumpleaños'), description: t('Whose birthday is coming up', 'A quién le toca cumplir años'), icon: ICONS.cake },
      { to: '/reports/referrals', label: t('Referrals', 'Recomendaciones'), description: t('Who brought whom, and who is owed a thank-you', 'Quién trajo a quién, y a quién le debemos un detalle'), icon: ICONS.trendingUp },
    ],
  },
  {
    label: t('Messages & growth', 'Mensajes y crecimiento'),
    items: [
      { to: '/reports/scheduled-reminders', label: t('Scheduled Reminders', 'Recordatorios programados'), description: t('WhatsApp delivery and confirmation status', 'Estado de entrega y confirmación de WhatsApp'), icon: ICONS.bell },
      { to: '/reports/communications', label: t('Communications', 'Comunicaciones'), description: t('Every message sent to patients and leads', 'Todos los mensajes enviados a pacientes y leads'), icon: ICONS.bell },
      { to: '/reports/leads', label: t('Leads', 'Leads'), description: t('How many came in, from where, what they cost and how many became patients', 'Cuántos entran, de dónde, cuánto cuestan y cuántos acaban siendo pacientes'), icon: ICONS.trendingUp },
      { to: '/reports/recalls', label: t('Recalls', 'Recuperaciones'), description: t('What the recall automations brought back', 'Lo que han recuperado las automatizaciones'), icon: ICONS.trendingUp },
      { to: '/reports/sent-forms', label: t('Sent forms', 'Formularios enviados'), description: t('Who was sent each form, and whether they have filled it in', 'A quién se ha enviado cada formulario y si lo ha rellenado'), icon: ICONS.page },
      { to: '/reports/clinical-content', label: t('Documents and readings', 'Documentos y lecturas'), description: t('How many patients each form and each reading reached', 'A cuántos pacientes ha llegado cada formulario y cada lectura'), icon: ICONS.page },
    ],
  },
  {
    label: t('Data', 'Datos'),
    items: [
      { to: '/reports/data-exports', label: t('Data Exports', 'Exportaciones de datos'), description: t('Patients and appointments as a spreadsheet; patients missing an email, phone or a form.', 'Pacientes y citas en hoja de cálculo; pacientes sin correo, teléfono o formulario.'), icon: ICONS.arrowDownTray },
    ],
  },
])

// Only the reports this person can open. With "only their own figures" the
// clinic-wide ones are refused by the route guard (CLINIC_WIDE_REPORTS), so
// offering them here would only lead to "you don't have access".
const store = useAccountStore()
const { taxName } = useFacturaTaxType(() => store.accountId)
const { reportsPractitionerId } = useOwnScope()
const groups = computed(() =>
  allGroups.value.map((g) => ({ ...g, items: g.items.filter((i) => isRouteAllowed(store, i.to)) })).filter((g) => g.items.length > 0),
)

// Somebody who only comes for «Mi mes» has no pages of the clinic to look at.
const hasPages = computed(() => isRouteAllowed(store, '/reports/pages/any'))

// ---- Report pages -----------------------------------------------------------
// The clinic's own dashboards, above the standard reports. Row-level security
// already hides someone else's private page.
interface PageCard {
  id: string
  name: string
  visibility: string
  blocks: unknown
  updated_at: string
  created_by: string | null
}
const supabase = useSupabaseClient()
const teamDir = useTeamDirectory()
const router = useRouter()
const toast = useToast()
const pages = ref<PageCard[]>([])
const pagesLoading = ref(true)
const memberNames = ref(new Map<string, string>())
onMounted(async () => {
  const [{ data }, { data: members }] = await Promise.all([
    supabase.from('report_pages').select('id, name, visibility, blocks, updated_at, created_by').order('updated_at', { ascending: false }),
    teamDir.read(),
  ])
  pages.value = (data ?? []) as PageCard[]
  memberNames.value = new Map((members ?? []).map((m) => [m.id, m.full_name]))
  pagesLoading.value = false
})
const cards = computed(() =>
  pages.value.map((p) => {
    const who = p.visibility === 'clinic' ? t('Whole clinic', 'Toda la clínica') : t('Only me', 'Solo yo')
    const by = p.created_by ? memberNames.value.get(p.created_by) : null
    const when = formatShortDate(p.updated_at)
    return {
      ...p,
      meta: [who, by, t(`edited ${when}`, `editada el ${when}`)].filter(Boolean).join(' · '),
    }
  }),
)

const templates = computed(() => pageTemplates(t))
const creating = ref(false)
const newName = ref('')
const newVisibility = ref<'clinic' | 'private'>('clinic')
const newTemplate = ref<string>('')
watch(newTemplate, (key) => {
  const tpl = templates.value.find((x) => x.key === key)
  if (tpl && (!newName.value || templates.value.some((x) => x.name === newName.value))) newName.value = tpl.name
})
function openCreate(templateKey = '') {
  newTemplate.value = templateKey
  newName.value = templates.value.find((x) => x.key === templateKey)?.name ?? ''
  newVisibility.value = 'clinic'
  creating.value = true
}
async function createPage() {
  const name = newName.value.trim()
  if (!name || !store.accountId) return
  const tpl = templates.value.find((x) => x.key === newTemplate.value)
  const { data, error } = await supabase
    .from('report_pages')
    .insert({
      account_id: store.accountId,
      name,
      visibility: newVisibility.value,
      blocks: (tpl?.blocks ?? []).map((b) => ({ ...b, id: newBlockId() })) as never,
      settings: { period: 'this_month', compare: 'previous_period' } as never,
      created_by: store.teamMember?.id ?? null,
    })
    .select('id')
    .single()
  if (error || !data) {
    toast.showToast(t('The page was not created: ', 'La página no se ha creado: ') + (error?.message ?? ''), 'error')
    return
  }
  creating.value = false
  router.push({ path: `/reports/pages/${data.id}`, query: tpl ? {} : { edit: '1' } })
}
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Reports', 'Informes')">
      <!-- A plain text button: the page-with-a-plus icon alone was too faint
        to be found. -->
      <UiBtn v-if="hasPages" data-cy="report-page-new" class="outline-none focus-visible:shadow-focus" @click="openCreate()">
        {{ t('New report page', 'Nueva página de informes') }}
      </UiBtn>
    </UiPageHeader>
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="mx-auto max-w-[1180px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
        <p v-if="reportsPractitionerId" class="mb-5 flex items-center gap-2 text-[13px] text-ink-700" data-cy="reports-own-only-note">
          <svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 5v3.5M8 11h.01" stroke-linecap="round" /></svg>
          {{ t('Your role shows you only your own figures: your appointments, your takings and your patients.', 'Tu rol te enseña solo tus datos: tus citas, tus cobros y tus pacientes.') }}
        </p>

        <!-- The clinic's own pages first, then the standard reports. -->
        <section v-if="hasPages" aria-labelledby="reports-group-pages" class="flex flex-col gap-x-8 gap-y-1 border-t border-line-divider py-5 lg:flex-row lg:py-6" data-cy="report-pages">
          <h2 id="reports-group-pages" class="px-3.5 text-[14px] font-medium text-ink-900 lg:w-[200px] lg:shrink-0 lg:px-0 lg:pt-3.5">{{ t('Your pages', 'Tus páginas') }}</h2>
          <div v-if="pagesLoading" class="grid min-w-0 flex-1 grid-cols-1 gap-x-4 sm:grid-cols-2">
            <UiSkeleton v-for="i in 2" :key="i" class="m-3.5 h-9 rounded-ctl" />
          </div>
          <p v-else-if="cards.length === 0" class="min-w-0 flex-1 px-3.5 text-[13.5px] leading-relaxed text-ink-muted2 lg:px-0 lg:pt-3.5">
            {{ t('The numbers you look at together, on one page. Start with', 'Las cifras que miras juntas, en una página. Empieza con') }}
            <template v-for="(tpl, i) in templates" :key="tpl.key">
              <span v-if="i > 0">{{ i === templates.length - 1 ? ` ${t('or', 'o')} ` : ', ' }}</span>
              <UiBtn variant="link" tone="ink" inline :data-cy="`report-template-${tpl.key}`" @click="openCreate(tpl.key)">{{ tpl.name }}</UiBtn>
            </template>.
          </p>
          <div v-else class="grid min-w-0 flex-1 grid-cols-1 gap-x-4 gap-y-0.5 sm:grid-cols-2">
            <NuxtLink v-for="p in cards" :key="p.id" :to="`/reports/pages/${p.id}`" class="flex items-start gap-3.5 rounded-[10px] p-3.5 transition-colors hover:bg-surface-sidebarHover" data-cy="report-page-card">
              <svg class="mt-px h-5 w-5 shrink-0 text-ink-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" :d="ICONS.page" /></svg>
              <span class="min-w-0">
                <span class="block text-[14px] text-ink-900">{{ p.name }}</span>
                <span class="mt-0.5 block truncate text-[13px] leading-snug text-ink-muted2">{{ p.meta }}</span>
              </span>
            </NuxtLink>
          </div>
        </section>

        <section v-for="(group, gi) in groups" :key="group.label" :aria-labelledby="`reports-group-${gi}`" class="flex flex-col gap-x-8 gap-y-1 border-t border-line-divider py-5 lg:flex-row lg:py-6">
          <h2 :id="`reports-group-${gi}`" class="px-3.5 text-[14px] font-medium text-ink-900 lg:w-[200px] lg:shrink-0 lg:px-0 lg:pt-3.5">{{ group.label }}</h2>
          <div class="grid min-w-0 flex-1 grid-cols-1 gap-x-4 gap-y-0.5 sm:grid-cols-2">
            <NuxtLink v-for="item in group.items" :key="item.to" :to="item.to" class="flex items-start gap-3.5 rounded-[10px] p-3.5 transition-colors hover:bg-surface-sidebarHover" :data-cy="`reports-link-${item.to.split('/').pop()}`">
              <svg class="mt-px h-5 w-5 shrink-0 text-ink-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" :d="item.icon" />
              </svg>
              <span class="min-w-0">
                <span class="block text-[14px] text-ink-900">{{ item.label }}</span>
                <span class="mt-0.5 block text-[13px] leading-snug text-ink-muted2">{{ item.description }}</span>
              </span>
            </NuxtLink>
          </div>
        </section>
      </div>
    </div>

    <UiConfirmDialog
      v-if="creating"
      :title="t('New report page', 'Nueva página de informes')"
      :confirm-label="t('Create', 'Crear')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :disabled="!newName.trim()"
      @confirm="createPage"
      @cancel="creating = false"
    >
      <div class="space-y-3 text-left" data-cy="report-page-create">
        <label class="block text-[12.5px] font-normal text-ink-700">
          {{ t('Name', 'Nombre') }}
          <UiInput v-model="newName" type="text" maxlength="120" data-cy="report-page-create-name" class="mt-1 w-full" />
        </label>
        <label class="block text-[12.5px] font-normal text-ink-700">
          {{ t('Start from', 'Empezar desde') }}
          <UiSelect v-model="newTemplate" data-cy="report-page-create-template" class="mt-1 w-full">
            <option value="">{{ t('An empty page', 'Una página vacía') }}</option>
            <option v-for="tpl in templates" :key="tpl.key" :value="tpl.key">{{ tpl.name }} — {{ tpl.description }}</option>
          </UiSelect>
        </label>
        <fieldset class="space-y-1.5 text-[13px] text-ink-700">
          <legend class="mb-1 text-[12.5px] font-normal">{{ t('Who can see it', 'Quién puede verla') }}</legend>
          <label class="flex items-center gap-2"><input v-model="newVisibility" type="radio" value="clinic" class="accent-brand" /> {{ t('Everyone in the clinic with access to reports', 'Todos en la clínica con acceso a informes') }}</label>
          <label class="flex items-center gap-2"><input v-model="newVisibility" type="radio" value="private" class="accent-brand" data-cy="report-page-create-private" /> {{ t('Only me', 'Solo yo') }}</label>
        </fieldset>
      </div>
    </UiConfirmDialog>
  </div>
</template>

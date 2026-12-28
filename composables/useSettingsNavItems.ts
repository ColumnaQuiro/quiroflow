import { isRouteAllowed } from '../utils/routePermissions'

// The Settings pages, grouped as the Settings menu shows them. One
// definition, read by that menu (components/settings/Nav.vue) and by the
// command palette (components/AppCommandPalette.vue), which offers each as
// "Settings › WhatsApp" to exactly the people the menu shows it to.
//
// A relative import, not `~`: the mobile app scans this directory too, and
// there `~` is mobile/.

export interface SettingsNavItem {
  label: string
  to: string
  perm?: string
  /** Shown to anyone with at least one of these (Integrations, whose cards each have their own). */
  anyPerm?: string[]
  /** The company's own settings (VeriFactu): owners only, whatever the role grants. */
  ownerOnly?: boolean
}
export interface SettingsNavGroup {
  /** Stable name for the group, whatever the language (its icon on the Settings home). */
  key: string
  label: string
  items: SettingsNavItem[]
}

export function useSettingsNavItems() {
  const { can } = usePermission()
  const store = useAccountStore()
  const t = useT()
  const { plansWord } = useClinicType()

  const allGroups = computed<SettingsNavGroup[]>(() => [
    // Eleven short groups where there were seven long ones: Communication and
    // Billing had nine pages each, mixing channels with templates and lead
    // handling, and what is sold with how it is charged. No group has more
    // than six now, and every page sits beside the ones it is used with.
    {
      key: 'connections',
      label: t('Connections', 'Conexiones'),
      items: [{ label: t('Integrations', 'Integraciones'), to: '/settings/integrations', anyPerm: ['billing_config', 'communication_config'] }],
    },
    {
      key: 'clinic',
      label: t('Clinic', 'Clínica'),
      items: [
        { label: t('Clinics', 'Clínicas'), to: '/settings/clinics', perm: 'clinic_config' },
        { label: t('Clinic type', 'Tipo de clínica'), to: '/settings/clinic-type', ownerOnly: true },
        { label: t('Team', 'Equipo'), to: '/settings/team', perm: 'team_admin' },
        { label: t('Roles & Permissions', 'Roles y permisos'), to: '/settings/roles', perm: 'roles_admin' },
        { label: t('Accounts and collaborators', 'Cuentas y colaboradores'), to: '/settings/collaborators', ownerOnly: true },
      ],
    },
    {
      key: 'scheduling',
      label: t('Scheduling', 'Agenda'),
      items: [
        { label: t('Appointment Types', 'Tipos de cita'), to: '/settings/appointment-types', perm: 'clinic_config' },
        { label: t('Changes & cancellations', 'Cambios y cancelaciones'), to: '/settings/reschedule-reasons', perm: 'clinic_config' },
        { label: t('Rooms', 'Salas'), to: '/settings/rooms', perm: 'clinic_config' },
      ],
    },
    // Everything a patient sees of the clinic outside it: the booking page
    // and the app (whose Marca tab is the clinic's look in the app).
    {
      key: 'patients',
      label: t('For your patients', 'Para tus pacientes'),
      items: [
        { label: t('Online Booking', 'Reserva online'), to: '/settings/online-booking', perm: 'clinic_config' },
        { label: t('Patient app', 'App de pacientes'), to: '/settings/app', perm: 'clinic_config' },
      ],
    },
    {
      key: 'record',
      label: t('Patient record', 'Ficha del paciente'),
      items: [
        { label: t('Patient types', 'Tipos de paciente'), to: '/settings/patient-types', perm: 'clinic_config' },
        // «Origen», as the field on the record is called (it was «Fuentes de
        // referencia»). New Patient Fields and Custom Fields are one page,
        // Fields, since canvas «Ajustes 6» (11 Dec 2026); both old addresses
        // redirect to it.
        { label: t('Origin', 'Origen'), to: '/settings/referral-sources', perm: 'clinic_config' },
        { label: t('Tags', 'Etiquetas'), to: '/settings/tags', perm: 'clinic_config' },
        { label: t('Fields', 'Campos'), to: '/settings/fields', perm: 'clinic_config' },
      ],
    },
    // What the clinic hands a patient during their care.
    {
      key: 'clinical',
      label: t('Clinical content', 'Contenido clínico'),
      items: [
        { label: plansWord.value, to: '/settings/care-plans', perm: 'clinic_config' },
        { label: t('Note templates', 'Plantillas de nota'), to: '/settings/note-templates', perm: 'clinic_config' },
        { label: t('Quick text', 'Frases rápidas'), to: '/settings/note-phrases', perm: 'clinic_config' },
        { label: t('Docs', 'Documentos'), to: '/settings/docs', perm: 'communication_config' },
        { label: t('Clinical reports', 'Informes clínicos'), to: '/settings/letters', perm: 'communication_config' },
        { label: t('Readings', 'Lecturas'), to: '/settings/education', perm: 'clinic_config' },
      ],
    },
    {
      key: 'sell',
      label: t('What you sell', 'Lo que vendes'),
      items: [
        { label: t('Services', 'Servicios'), to: '/settings/services', perm: 'billing_config' },
        { label: t('Products & stock', 'Productos y stock'), to: '/settings/products', perm: 'billing_config' },
        { label: t('Bonos', 'Bonos'), to: '/settings/packages', perm: 'billing_config' },
        { label: t('Gift vouchers', 'Bonos regalo'), to: '/settings/gift-vouchers', perm: 'billing_config' },
        { label: t('Memberships', 'Membresías'), to: '/settings/memberships', perm: 'billing_config' },
      ],
    },
    {
      key: 'billing',
      label: store.region === 'us' ? t('Payments & superbills', 'Cobros y superbills') : t('Payments & invoices', 'Cobros y facturas'),
      // A clinic in the United States issues no facturas (utils/facturaRegion.ts):
      // no Invoicing or VeriFactu, and Superbills in their place.
      items:
        store.region === 'us'
          ? [
              { label: t('Payments', 'Pagos'), to: '/settings/payments', perm: 'billing_config' },
              { label: t('Receipts', 'Recibos'), to: '/settings/receipts', perm: 'billing_config' },
              { label: t('Superbills', 'Superbills'), to: '/settings/superbills', perm: 'billing_config' },
              { label: t('Third parties', 'Terceros'), to: '/settings/third-parties', perm: 'billing_config' },
            ]
          : [
              { label: t('Payments', 'Pagos'), to: '/settings/payments', perm: 'billing_config' },
              { label: t('Invoicing', 'Facturación'), to: '/settings/invoicing', perm: 'billing_config' },
              { label: t('Receipts', 'Recibos'), to: '/settings/receipts', perm: 'billing_config' },
              { label: 'VeriFactu', to: '/settings/verifactu', ownerOnly: true },
              { label: t('Third parties', 'Terceros'), to: '/settings/third-parties', perm: 'billing_config' },
            ],
    },
    {
      key: 'communication',
      label: t('Communication', 'Comunicación'),
      items: [
        { label: t('Messages', 'Mensajes'), to: '/settings/messages', perm: 'communication_config' },
        { label: t('Website chat', 'Chat en tu web'), to: '/settings/webchat', perm: 'communication_config' },
        { label: t('Saved Replies', 'Respuestas guardadas'), to: '/settings/saved-replies', perm: 'communication_config' },
      ],
    },
    // Bringing patients in and back: leads (and the Meta connections that
    // bring them), recalls, and where happy patients are sent to review.
    {
      key: 'acquisition',
      label: t('Acquisition', 'Captación'),
      items: [
        { label: t('Leads', 'Leads'), to: '/settings/leads', perm: 'communication_config' },
        { label: t('Recalls', 'Recuperaciones'), to: '/settings/recalls', perm: 'communication_config' },
        { label: t('Reviews', 'Reseñas'), to: '/settings/reviews', perm: 'communication_config' },
      ],
    },
    {
      key: 'data',
      label: t('Data & security', 'Datos y seguridad'),
      // Archivos left on 18 Dec 2026 (canvas «Ajustes 10», point 3): its
      // missing files are fetched from Importar, and compression is automatic.
      items: [
        { label: t('Import', 'Importar'), to: '/settings/import', perm: 'data_admin' },
        { label: t('Activity log', 'Registro de actividad'), to: '/settings/activity', ownerOnly: true },
        { label: t('Privacy', 'Privacidad'), to: '/settings/privacy', ownerOnly: true },
      ],
    },
    {
      key: 'developers',
      label: t('Developers', 'Desarrolladores'),
      items: [
        { label: t('API & Tokens', 'API y tokens'), to: '/settings/developers', perm: 'developers_access' },
        { label: t('Webhooks', 'Webhooks'), to: '/settings/webhooks', perm: 'developers_access' },
      ],
    },
  ])

  // The item's own permission, owner-only items, and the route guard, which
  // is what adds settings_access to every one of them.
  const groups = computed(() =>
    allGroups.value.map((group) => ({ ...group, items: group.items.filter((item) => (!item.perm || can(item.perm)) && (!item.anyPerm || item.anyPerm.some((p) => can(p))) && (!item.ownerOnly || store.isOwner) && isRouteAllowed(store, item.to)) })).filter((group) => group.items.length > 0),
  )

  return { allGroups, groups }
}

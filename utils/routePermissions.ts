import type { useAccountStore } from '~/stores/account'
import { blindSpotOnlyAllows } from './blindSpotPlan'
import { clinicModuleOn } from './clinicTypes'

type Store = ReturnType<typeof useAccountStore>

function can(store: Store, key: string) {
  return store.isOwner || store.permissions[key] === true
}
function scopeNotNone(store: Store, key: string) {
  if (store.isOwner) return true
  const value = store.permissions[key]
  return value === 'all' || value === 'own'
}

// A restriction-style key (true takes something away). Never applies to an
// owner, as has_restriction() in the database.
function restrictedTo(store: Store, key: string) {
  return !store.isOwner && store.permissions[key] === true
}

export const COLLAB_OWNER_REPORTS = ['/reports/collections', '/reports/accounts', '/reports/bono-reserve', '/reports/taxes', '/reports/year']
function seesOwnMonth(s: Store) {
  return !s.isOwner && !!s.collaborators?.enabled && s.collaborators.seeSummary && !!s.teamMember?.is_practitioner
}

export const CLINIC_WIDE_REPORTS = ['/reports/communications', '/reports/scheduled-reminders', '/reports/debtors', '/reports/memberships', '/reports/data-exports', '/reports/recalls', '/reports/facturas', '/reports/bonos', '/reports/stock', '/reports/clinical-content', '/reports/sent-forms']

interface Rule {
  test: (path: string) => boolean
  check: (store: Store) => boolean
}

// Checked in order, most specific first — the first matching rule wins.
const rules: Rule[] = [
  // /settings/team/<id> is one person's own page, under the same key as the list.
  { test: (p) => p === '/settings/team' || p.startsWith('/settings/team/') || p === '/settings/practitioners', check: (s) => can(s, 'settings_access') && can(s, 'team_admin') },
  { test: (p) => p === '/settings/roles' || p.startsWith('/settings/roles/'), check: (s) => can(s, 'settings_access') && can(s, 'roles_admin') },
  {
    // /settings/clinics/<id>, /settings/appointment-types/<id> and
    // /settings/education/<id> are one clinic's, type's or article's own
    // page, under the same key as their list.
    test: (p) =>
      // online-booking, reschedule-reasons and new-patient-fields were missing
      // until 30 Sep 2026 and fell through to plain settings_access, so a
      // role the menu hid them from could still open them by address.
      ['/settings/clinics', '/settings/appointment-types', '/settings/rooms', '/settings/referral-sources', '/settings/tags', '/settings/patient-types', '/settings/education', '/settings/care-plans', '/settings/note-templates', '/settings/note-phrases', '/settings/app', '/settings/branding', '/settings/online-booking', '/settings/reschedule-reasons', '/settings/new-patient-fields', '/settings/custom-fields', '/settings/fields'].includes(p) ||
      p.startsWith('/settings/clinics/') ||
      p.startsWith('/settings/appointment-types/') ||
      // /settings/education/<id>: one article's editor.
      p.startsWith('/settings/education/'),
    check: (s) => can(s, 'settings_access') && can(s, 'clinic_config'),
  },
  { test: (p) => p === '/settings/exercises', check: (s) => can(s, 'exercises_manage') },
  // Owners only, whatever the role: whether the clinic's records go to the
  // AEAT, and under whose certificate, is the company's own decision.
  { test: (p) => p === '/settings/verifactu', check: (s) => s.isOwner },
  // Owners only: what kind of clinic this is, and which modules it switches
  // off for everyone. accounts.clinic_types / hidden_modules are not in
  // accounts_settings_permission, so the database agrees.
  { test: (p) => p === '/settings/clinic-type', check: (s) => s.isOwner },
  // Owners only: what collaborators are paid and see is the owner's to set.
  { test: (p) => p === '/settings/collaborators', check: (s) => s.isOwner },
  // Owners only, for the same kind of reason: who opened which patient's
  // record, and every version of a clinical note, are questions for the
  // clinic as data controller. The database refuses anyone else too
  // (audit_require_owner, 20261008070424_audit_trail.sql).
  { test: (p) => p === '/settings/activity', check: (s) => s.isOwner },
  // Owners only: the setup checklist (pages/setup.vue) points at owner-only
  // pages (VeriFactu, the subscription) and reads the whole clinic's setup.
  { test: (p) => p === '/setup', check: (s) => s.isOwner },
  // Owners only: deciding how long clinical records are kept, and
  // anonymising them, is the data controller's call (20261017182107_record_retention.sql).
  { test: (p) => p === '/settings/privacy', check: (s) => s.isOwner },
  // Owners only: Novedades tells the clinic what changed in the product it
  // pays for, and that is the owner's to read and pass on to the team.
  { test: (p) => p === '/novedades', check: (s) => s.isOwner },
  {
    // payment-methods, invoice-settings and fiscal-data now redirect into
    // Payments and Invoicing; they keep the gate so a bookmark never lands
    // anywhere unguarded.
    test: (p) =>
      ['/settings/services', '/settings/products', '/settings/packages', '/settings/gift-vouchers', '/settings/memberships', '/settings/third-parties', '/settings/payments', '/settings/invoicing', '/settings/receipts', '/settings/superbills', '/settings/payment-methods', '/settings/invoice-settings', '/settings/fiscal-data'].includes(p),
    check: (s) => can(s, 'settings_access') && can(s, 'billing_config'),
  },
  {
    test: (p) => ['/settings/messages', '/settings/communications-general', '/settings/whatsapp', '/settings/instagram', '/settings/webchat', '/settings/saved-replies', '/settings/docs', '/settings/letters', '/settings/leads', '/settings/recalls', '/settings/team-alerts', '/settings/reviews'].includes(p),
    check: (s) => can(s, 'settings_access') && can(s, 'communication_config'),
  },
  // /campaigns and /growth/automations redirect here; the old prefix keeps its
  // gate so a bookmark never lands anywhere unguarded.
  { test: (p) => p === '/automations' || p.startsWith('/automations/') || p.startsWith('/campaigns'), check: (s) => can(s, 'communication_config') },
  // migrate-attachments and compress-files now redirect into Files; they keep
  // the gate so a bookmark never lands anywhere unguarded.
  {
    test: (p) => ['/settings/import', '/settings/files', '/settings/migrate-attachments', '/settings/compress-files'].includes(p),
    check: (s) => can(s, 'settings_access') && can(s, 'data_admin'),
  },
  // Its own gate rather than the generic settings one: an active token can
  // read patient data and book appointments as the clinic, which is a wider
  // grant than "can open Settings". Webhooks sit under it too: a webhook's
  // secret and its stream of patient events are the same kind of grant.
  { test: (p) => p === '/settings/developers' || p === '/settings/webhooks', check: (s) => can(s, 'settings_access') && can(s, 'developers_access') },
  // Every connection the clinic can make, on one page. Each card on it is
  // gated by the permission of the page that integration's settings live on,
  // so the page itself opens to anyone who can reach at least one of them.
  { test: (p) => p === '/settings/integrations', check: (s) => can(s, 'settings_access') && (can(s, 'billing_config') || can(s, 'communication_config')) },
  { test: (p) => p.startsWith('/settings'), check: (s) => can(s, 'settings_access') },
  // The Exercises section, and the old Settings address of its library, which
  // now redirects there.
  // A module the clinic switched off (Settings › Clinic type) is closed by
  // address too, not only left out of the menu.
  { test: (p) => p === '/exercises' || p.startsWith('/exercises/'), check: (s) => can(s, 'exercises_manage') && clinicModuleOn(s.hiddenModules, 'exercises') },
  { test: (p) => p.startsWith('/dashboard'), check: (s) => scopeNotNone(s, 'dashboard_scope') },
  { test: (p) => p.startsWith('/calendar'), check: (s) => scopeNotNone(s, 'calendar_scope') },
  { test: (p) => p.startsWith('/practitioner'), check: (s) => scopeNotNone(s, 'calendar_scope') },
  // A video visit is charted like one on Mi día (pages/videoconsulta); its
  // call is in a window of its own (pages/llamada).
  { test: (p) => p.startsWith('/videoconsulta') || p.startsWith('/llamada/'), check: (s) => scopeNotNone(s, 'calendar_scope') },
  // Importing into a list creates patient records in bulk, as Settings >
  // Import does, so it needs what that page needs besides seeing patients.
  { test: (p) => p === '/patients/import', check: (s) => scopeNotNone(s, 'patients_scope') && can(s, 'data_admin') },
  { test: (p) => p.startsWith('/patients/posture/'), check: (s) => scopeNotNone(s, 'patients_scope') && clinicModuleOn(s.hiddenModules, 'posture') },
  // Owners only: saying a patient is a practitioner's own changes what they are paid.
  { test: (p) => p === '/patients/own', check: (s) => s.isOwner },
  { test: (p) => p.startsWith('/patients'), check: (s) => scopeNotNone(s, 'patients_scope') },
  // The sidebar already hides this link without inbox_access, but hiding a
  // link is not a guard: /inbox was still reachable by typing the URL, by a
  // bookmark, or from the command palette, and it loaded real conversations.
  { test: (p) => p.startsWith('/inbox'), check: (s) => can(s, 'inbox_access') },
  { test: (p) => p.startsWith('/recalls'), check: (s) => can(s, 'recalls_access') },
  // The other two lists under "Recalls, waitlist and plan alerts". The sidebar
  // hid them without recalls_access, but nothing guarded the routes, so they
  // opened from an address or a bookmark. /waitlist/<token> is the patient's
  // public link and has no session to check.
  { test: (p) => p === '/waitlist' || p === '/care-plan-alerts', check: (s) => can(s, 'recalls_access') },
  { test: (p) => p.startsWith('/billing'), check: (s) => can(s, 'billing_access') },
  // Reports that are about the whole clinic and cannot be narrowed to one
  // practitioner -- money owed on bonos, membership revenue, reminder
  // delivery, bulk exports of the patient list. (Report pages are not among
  // them: every block on one is narrowed, or says it cannot be.)
  // "Only their own figures" (reports_own_only) cannot be honoured on them,
  // so they are not offered at all rather than shown whole.
  // What each person earns: between the clinic and them, so owners only (pay_plans' RLS agrees).
  { test: (p) => p === '/reports/commissions', check: (s) => s.isOwner },
  // The accounts with collaborators (Settings › Cuentas y colaboradores).
  { test: (p) => COLLAB_OWNER_REPORTS.includes(p), check: (s) => s.isOwner && !!s.collaborators?.enabled },
  // «Mi mes»: a practitioner's own, whatever their role says about reports.
  { test: (p) => p === '/reports/my-month' || p === '/reports/receipts', check: seesOwnMonth },
  // The list itself, for whoever only has that one on it.
  { test: (p) => p === '/reports' || p === '/reports/', check: (s) => can(s, 'reports_access') || seesOwnMonth(s) },
  // What each practitioner costs against what they bring in: owners only, as pay is.
  { test: (p) => p === '/reports/profitability', check: (s) => s.isOwner },
  // Owners only: the team's leave, hours, contracts and pay are between the
  // clinic and each person (pages/personal/, the list and each person's file).
  { test: (p) => p === '/personal' || p.startsWith('/personal/'), check: (s) => s.isOwner },
  // Leads and what the clinic spends on ads: whoever may work leads (the
  // Growth › Leads board: "See leads" or "Communication and Growth"), who
  // also sees reports. Not for a role limited to its own figures: ad spend
  // is the whole clinic's. requireGrowthReport says the same on the server.
  {
    test: (p) => p === '/reports/leads',
    check: (s) => can(s, 'reports_access') && !restrictedTo(s, 'reports_own_only') && (can(s, 'leads_access') || can(s, 'communication_config')),
  },
  { test: (p) => CLINIC_WIDE_REPORTS.includes(p), check: (s) => can(s, 'reports_access') && !restrictedTo(s, 'reports_own_only') },
  { test: (p) => p.startsWith('/reports'), check: (s) => can(s, 'reports_access') },
]

export function isRouteAllowed(store: Store, path: string): boolean {
  // An account that bought only Blind Spot sees only Blind Spot, whatever
  // its roles allow: the rest is a product it is not paying for.
  if (store.isBlindSpotOnly && !blindSpotOnlyAllows(path)) return false
  // The Blind Spot home is the standalone product's; a clinic opens tests
  // from the patient record.
  if (path === '/blind-spot' || path.startsWith('/blind-spot/')) return store.isBlindSpotOnly && scopeNotNone(store, 'patients_scope')
  const rule = rules.find((r) => r.test(path))
  return rule ? rule.check(store) : true
}

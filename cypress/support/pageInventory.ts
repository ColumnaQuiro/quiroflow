import { DEV_PORTAL_SLUGS } from '../../utils/devPortal'

// The single inventory of what the page sweeps cover, shared by every smoke
// spec. It lives here rather than in one spec because the sweep is split
// across several files -- one spec per slice, so no single spec sets the
// floor on how far CI can shard -- while the coverage guard in
// public-pages-smoke.cy.ts still has to see ALL of it at once. Splitting the
// lists along with the specs would have let a page fall between two of them
// with nothing noticing, which is the exact failure the guard exists to
// prevent.

// Everything under /settings, kept apart from the rest only so the two
// authenticated sweeps are roughly equal in runtime. Nothing behaves
// differently about them.
export const SETTINGS_PAGES = [
  '/settings/collaborators',
  '/settings',
  '/settings/activity',
  '/settings/app',
  '/settings/appointment-types',
  '/settings/clinics',
  '/settings/clinic-type',
  '/settings/messages',
  '/settings/developers',
  '/settings/docs',
  '/settings/patient-types',
  '/settings/education',
  '/settings/care-plans',
  '/settings/note-templates',
  '/settings/note-phrases',
  '/settings/fields',
  '/settings/gift-vouchers',
  '/settings/verifactu',
  '/settings/import',
  '/settings/invoicing',
  '/settings/receipts',
  '/settings/superbills',
  '/settings/leads',
  '/settings/letters',
  '/settings/memberships',
  '/settings/online-booking',
  '/settings/packages',
  '/settings/payments',
  '/settings/referral-sources',
  '/settings/reschedule-reasons',
  '/settings/roles',
  '/settings/rooms',
  '/settings/saved-replies',
  '/settings/services',
  '/settings/tags',
  '/settings/third-parties',
  '/settings/products',
  '/settings/privacy',
  '/settings/recalls',
  '/settings/team',
  '/settings/webhooks',
  '/settings/integrations',
  '/settings/webchat',
  '/settings/reviews',
]

export const APP_PAGES = [
  '/account',
  '/dashboard',
  '/calendar',
  '/automations',
  '/exercises',
  '/setup',
  // The sweep sees the locked/upgrade state, which is what an account
  // without the tier gets. Both states are asserted in growth/growth-dashboard.cy.ts.
  '/growth',
  '/growth/leads',
  '/growth/receptionist',
  '/growth/reputation',
  '/patients',
  '/patients/import',
  '/practitioner',
  '/jornada',
  '/novedades',
  '/personal',
  '/team-chat',
  '/recalls',
  '/waitlist',
  '/billing',
  '/billing/new',
  '/billing/third-parties',
  '/patients/own',
  '/reports',
  '/reports/appointment-distribution',
  '/reports/birthdays',
  '/reports/clinical-content',
  '/reports/bonos',
  '/reports/communications',
  '/reports/data-exports',
  '/reports/daily-transactions',
  '/reports/debtors',
  '/reports/income-performance',
  '/reports/income',
  '/reports/leads',
  '/reports/memberships',
  '/reports/patient-flow',
  '/reports/retention',
  '/reports/recalls',
  '/reports/exams',
  '/reports/facturas',
  '/reports/referrals',
  '/reports/commissions',
  '/reports/collections',
  '/reports/accounts',
  '/reports/bono-reserve',
  '/reports/taxes',
  '/reports/year',
  '/reports/profitability',
  '/reports/gestoria',
  '/reports/scheduled-reminders',
  '/reports/statistics',
  '/reports/sent-forms',
  '/reports/stock',
  '/reports/upcoming-visits',
]

export const STATIC_AUTHENTICATED_PAGES = [...APP_PAGES, ...SETTINGS_PAGES]

// The developer portal (pages/developers/*) is public documentation, so it
// sweeps unauthenticated. Derived from the same list that builds the portal's
// sidebar and its prefix-free alias routes, so a page added there is covered
// automatically rather than tripping the guard test.
export const DEV_PORTAL_PAGES = DEV_PORTAL_SLUGS.map((slug) => `/developers/${slug}`)

// The SIF declaración responsable is swept unauthenticated rather than
// parked in NOT_SWEPT_HERE beside the other legal pages, because its being
// reachable without an account is the requirement, not an incidental. RD
// 1007/2023 makes the producer publish it independently, available before
// purchase -- so a middleware change that quietly put it behind the login
// would breach the regulation while every other test still passed.
//
// /check-email is swept here for the same kind of reason. It is the page
// someone lands on immediately after signUp() when email confirmation is on,
// which is precisely when they have no session -- so it has to be in the
// Supabase module's redirect exclude list, and a sweep that visits it is the
// only thing that notices when it is not. It bounced to /login the first time
// it was written.
//
// /payment-done likewise: Stripe Checkout returns a patient there in the
// phone's browser, where they have no QuiroFlow session at all.
//
// /legal/security is what a clinic reads before it has an account, to decide
// whether to trust QuiroFlow with its patients; behind the login it would
// answer no one. Its content is checked in public/legal-security-pages.cy.ts.
export const UNAUTHENTICATED_PAGES = [
  '/login',
  '/signup',
  '/check-email',
  '/payment-done',
  // Where GoCardless's direct-debit sign-up returns a patient, who has no session.
  '/direct-debit-done',
  '/forgot-password',
  '/legal/declaracion-responsable',
  '/legal/security',
  ...DEV_PORTAL_PAGES,
]

// Routes no sweep visits, each for a reason the guard test re-checks.
// Anything not here and not in one of the lists above makes that test fail,
// so a newly added page can't quietly go uncovered the way 17 of them
// already had.
export const NOT_SWEPT_HERE: Record<string, string> = {
  '/': 'redirects to /login; asserted in the unauthenticated test',
  '/developers': 'section root; redirects to /developers/introduction, asserted in the developer portal test',
  '/inbox': 'covered by cypress/e2e/inbox/inbox.cy.ts',
  '/oauth/consent': 'needs an authorization_id Supabase issues to a registered OAuth client; covered by cypress/e2e/settings/ai-assistant-connect.cy.ts',
  '/campaigns': 'redirects to /automations; asserted in growth/growth-automations.cy.ts',
  '/growth/automations': 'redirects to /automations (keeping ?run links); asserted in growth/growth-automations.cy.ts',
  '/subscription': 'covered by cypress/e2e/subscription/billing.cy.ts',
  '/blind-spot': 'the home of an account that bought only Blind Spot; a clinic owner is sent away from it by design. Covered by cypress/e2e/patients/blind-spot.cy.ts',
  '/onboarding': 'covered by cypress/e2e/auth/signup-and-onboarding.cy.ts',
  '/confirm': 'the sign-up confirmation link; covered by cypress/e2e/auth/confirm-email-link.cy.ts',
  '/card-saved': 'Stripe redirect landing page, reached only after a real card setup',
  '/join': 'needs a live invite token; the invite flow is covered by rbac-roles.cy.ts',
  '/reset-password': 'needs a live password-recovery token from an email',
  '/two-factor': 'only shown to a session owing an authenticator code; covered by cypress/e2e/auth/two-factor.cy.ts',
  '/legal/privacy': 'static legal copy; its contents are checked in public/legal-security-pages.cy.ts',
  '/legal/terms': 'static legal copy; its contents are checked in public/legal-security-pages.cy.ts',
  '/legal/dpa': 'static legal copy; its contents are checked in public/legal-security-pages.cy.ts',
  '/settings/patient-app': 'redirects to /settings/app; asserted in settings/app-store-links.cy.ts',
  '/settings/branding': 'moved into /settings/app#marca, which it redirects to; asserted in settings/app-store-links.cy.ts',
  '/settings/payment-methods': 'redirects to /settings/payments; asserted in settings/billing-settings.cy.ts',
  '/settings/new-patient-fields': 'merged into /settings/fields, which it redirects to; asserted in patients/custom-patient-fields.cy.ts',
  '/settings/custom-fields': 'merged into /settings/fields, which it redirects to; asserted in patients/custom-patient-fields.cy.ts',
  '/settings/communications-general': 'renamed to /settings/messages and redirects there; asserted in settings/communication-settings.cy.ts',
  '/settings/whatsapp': 'the templates moved to /settings/messages, which this redirects to (keeping ?open=; ?tab=conexion goes to /settings/integrations); asserted in settings/messages-merged.cy.ts',
  '/settings/team-alerts': 'the two alerts are rows of /settings/messages, which this redirects to; asserted in settings/messages-merged.cy.ts',
  '/settings/instagram': 'Instagram and Messenger are managed from their row in /settings/integrations, which this redirects to; asserted in settings/instagram-connect.cy.ts',
  '/settings/modalities': 'redirects to /settings; nothing read modalities, so the page left the menu; asserted in settings/services-fields-policies.cy.ts',
  '/settings/invoice-settings': 'redirects to /settings/invoicing; asserted in settings/billing-settings.cy.ts',
  '/care-plan-alerts': 'became the «Planes con retraso» tab of Recalls and redirects to /recalls?tab=late-plans; asserted in patients/care-plan-cadence.cy.ts',
  '/settings/fiscal-data': 'redirects to /settings/invoicing; asserted in settings/billing-settings.cy.ts',
  '/settings/migrate-attachments': 'retired; redirects to /settings/import; asserted in settings/data-settings.cy.ts',
  '/settings/files': 'no longer a tab: its missing files are «Traer N» in /settings/import, which it redirects to; asserted in settings/data-settings.cy.ts',
  '/reports/my-month': 'a collaborator on commission, never the owner; covered by dashboard/collaborator-accounts.cy.ts',
  '/reports/receipts': 'a collaborator on commission, never the owner; covered by dashboard/collaborator-accounts.cy.ts',
  '/reports/custom': 'retired; redirects to /reports; asserted in dashboard/report-pages.cy.ts',
  '/reports/pages/[id]': 'one report page; covered by dashboard/report-pages.cy.ts',
  '/reports/no-access': 'where a report the role cannot open lands, read from ?report=; covered by dashboard/report-money-permission.cy.ts and settings/permissions-are-enforced.cy.ts',
  '/personal/[id]': "one person's file; covered by team/personal-file.cy.ts",
  '/settings/compress-files': 'compression is automatic now; redirects to /settings/import; asserted in settings/data-settings.cy.ts',
  '/print/desk-sign': 'printable sign opened from /settings/app, no app layout; asserted in settings/app-store-links.cy.ts',
  '/print/check-in-sign': 'printable check-in QR opened from /settings/app, no app layout; asserted in patients/self-check-in.cy.ts',
  '/settings/exercises': 'redirects to /exercises?section=library (keeping ?tab); asserted in exercises/exercises-section.cy.ts',
  '/settings/practitioners': 'redirects to /settings/team#importados; asserted in settings/team.cy.ts',
  '/settings/roles/compare': 'retired with the roles redesign; redirects to /settings/roles; asserted in settings/roles-and-permissions.cy.ts',
  '/portal': 'patient portal -- separate app with its own auth, not the staff sidebar',
  '/portal/login': 'patient portal -- separate app with its own auth',
  '/portal/signup': 'patient portal -- separate app with its own auth',
  '/portal/not-found': 'patient portal -- separate app with its own auth',
  '/portal/appointments': 'patient portal -- separate app with its own auth',
  '/portal/billing': 'patient portal -- separate app with its own auth',
  '/portal/documents': 'patient portal -- separate app with its own auth',
  '/portal/exercises': 'patient portal -- separate app with its own auth; covered by cypress/e2e/patients/home-exercises.cy.ts',
  '/portal/messages': 'patient portal -- separate app with its own auth',
  '/portal/progress': 'patient portal -- separate app with its own auth; covered by cypress/e2e/patients/posture.cy.ts',
  '/portal/check-in': 'patient portal -- separate app with its own auth; covered by cypress/e2e/patients/self-check-in.cy.ts',
}

// Every authenticated sweep asserts the same three things per page: it landed
// where it was asked, the permission guard didn't bounce it, and the shell
// rendered.
export function sweepAuthenticatedPages(paths: string[]) {
  for (const path of paths) {
    cy.visit(path)
    cy.location('pathname').should('eq', path)
    cy.location('search').should('not.eq', '?denied=1')
    // By its link, not its words: beside the calendar's months the sidebar is
    // folded to its icons.
    cy.get('[data-cy=nav-item][data-to="/dashboard"]').should('be.visible')
  }
}

import { createHash, createHmac, randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { seedReportDataset as seedReportDataset_, SMALL_SCALE } from '../../../scripts/lib/report-dataset.mjs'
import { WIDGET_REGISTRY } from '../../../utils/dashboardWidgets'

// Fixed local-dev defaults from `supabase start` — safe to keep here since
// they're the well-known Supabase CLI local demo credentials, not secrets.
const SUPABASE_URL = process.env.NUXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321'
const ANON_KEY =
  process.env.NUXT_PUBLIC_SUPABASE_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const SERVICE_ROLE_KEY =
  process.env.NUXT_SUPABASE_SECRET_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

// T is inferred from Supabase's actual response union (one branch has
// `data: Row`, the other `data: null`), so T itself already resolves to
// `Row | null` at the call site -- returning plain T would still carry the
// null-ness through. NonNullable<T> strips it from the return type, backed
// by a real runtime check right above the cast.
function unwrap<T>(result: { data: T; error: unknown }): NonNullable<T> {
  if (result.error) throw result.error
  if (result.data == null) throw new Error('Expected a row but got null')
  return result.data as NonNullable<T>
}

// For a plain .update()/.delete() with no trailing .select() -- Supabase
// returns `data: null` on a SUCCESSFUL call like that (PostgREST only
// returns affected rows when a .select() asks for them), so unlike
// unwrap() above, null here is the normal outcome, not a failure signal.
function assertOk(result: { error: unknown }): void {
  if (result.error) throw result.error
}

// The two passwords the specs use, hashed at bcrypt's lowest cost. Creating a
// person and signing them in hashes the password each time, and at the cost
// real accounts get that was a third of a second per test.
const QUICK_HASHES: Record<string, string> = {
  'Test1234!': '$2a$04$s/m5cln3e5KhJe7nZ5QsLO/fOnvbdJwWfXk2GzAomsAT4GezFCcyi',
  valencia2026: '$2a$04$WXMYWulXws1dylasTwFm3Ox5MQ6ViH4JguvTb650YLun4vHVKzFBC',
}
const withPassword = (password: string) => (QUICK_HASHES[password] ? { password_hash: QUICK_HASHES[password] } : { password })

/** Creates a fresh auth user + account + clinic + default roles via the same RPC onboarding uses. */
async function createStaffAccount(opts: {
  email: string
  password: string
  accountName: string
  clinicName: string
  ownerName?: string
}) {
  const { email, password, accountName, clinicName, ownerName } = opts

  const { data: userData, error: userErr } = await admin.auth.admin.createUser({
    email,
    ...withPassword(password),
    email_confirm: true,
  })
  if (userErr) throw userErr
  const userId = userData.user!.id

  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { error: signInErr } = await userClient.auth.signInWithPassword({ email, password })
  if (signInErr) throw signInErr

  const { data: rpcRows, error: rpcErr } = await userClient.rpc('create_account_with_owner', {
    p_account_name: accountName,
    p_clinic_name: clinicName,
    p_owner_name: ownerName ?? null,
  })
  if (rpcErr) throw rpcErr
  const { account_id: accountId, clinic_id: clinicId } = (rpcRows as { account_id: string; clinic_id: string }[])[0]

  const [account, teamMember, roles] = (await Promise.all([
    admin.from('accounts').select('id, slug, name').eq('id', accountId).single().then(unwrap),
    admin.from('team_members').select('id').eq('account_id', accountId).eq('user_id', userId).single().then(unwrap),
    admin.from('account_roles').select('id, name').eq('account_id', accountId).then(unwrap),
  ])) as [{ id: string; slug: string; name: string }, { id: string }, { id: string; name: string }[]]

  return {
    email,
    password,
    userId,
    accountId,
    accountSlug: account.slug,
    accountName: account.name,
    clinicId,
    teamMemberId: teamMember.id,
    roles,
  }
}

/** Adds a second team member to an existing account with a specific role (by role name), for RBAC tests. */
async function createTeamMemberWithRole(opts: {
  accountId: string
  clinicId: string
  roleName: string
  email: string
  password: string
  fullName?: string
  isPractitioner?: boolean
}) {
  const { accountId, clinicId, roleName, email, password, fullName, isPractitioner } = opts

  const { data: userData, error: userErr } = await admin.auth.admin.createUser({
    email,
    ...withPassword(password),
    email_confirm: true,
  })
  if (userErr) throw userErr
  const userId = userData.user!.id

  const role = unwrap(
    await admin.from('account_roles').select('id').eq('account_id', accountId).eq('name', roleName).single(),
  )

  const teamMember = unwrap(
    await admin
      .from('team_members')
      .insert({
        account_id: accountId,
        user_id: userId,
        full_name: fullName ?? email,
        role: 'practitioner',
        role_id: role.id,
        is_owner: false,
        // Still passes through enforce_practitioner_seats (0150) like any
        // other insert -- callers relying on this to seed practitioners past
        // an allowance need to raise it (e.g. db:setExtraProfessionals)
        // first, same as a real client would have to.
        is_practitioner: isPractitioner ?? false,
      })
      .select('id')
      .single(),
  )
  await admin.from('team_member_clinics').insert({ team_member_id: teamMember.id, clinic_id: clinicId })

  return { email, password, userId, teamMemberId: teamMember.id as string }
}

/**
 * Someone with a login and no practice yet -- the state an invited colleague
 * is in between signing up and accepting their invite.
 */
async function createLoneUser(opts: { email: string; password: string }) {
  const { data, error } = await admin.auth.admin.createUser({ email: opts.email, ...withPassword(opts.password), email_confirm: true })
  if (error) throw error
  return { email: opts.email, password: opts.password, userId: data.user!.id }
}

/** An invite to a practice, as Settings > Team writes one; returns its token. */
async function createInvite(opts: { accountId: string; email: string; roleName?: string; linkPractitionerName?: string }) {
  const roleName = opts.roleName ?? 'Practitioner'
  const role = unwrap(
    await admin.from('account_roles').select('id').eq('account_id', opts.accountId).eq('name', roleName).single(),
  )
  const invite = unwrap(
    await admin
      .from('account_invites')
      .insert({
        account_id: opts.accountId,
        email: opts.email,
        role: roleName === 'Front Desk' ? 'front_desk' : 'practitioner',
        role_id: role.id,
        link_practitioner_name: opts.linkPractitionerName ?? null,
      })
      .select('token')
      .single(),
  )
  return { token: invite.token as string }
}

/**
 * The auth user with this email, looked for on every page of users rather
 * than the first thousand. A miss names the newest addresses there are, so a
 * signup that saved a different address than the spec typed says so.
 */
async function authUserByEmail(email: string) {
  const perPage = 1000
  const seen: { email?: string; created_at: string }[] = []
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage })
    if (error) throw error
    const user = data.users.find((u) => u.email === email)
    if (user) return user
    seen.push(...data.users)
    if (data.users.length < perPage) break
  }
  const newest = seen
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 5)
    .map((u) => u.email)
  throw new Error(`No user ${email} among ${seen.length}; the newest are ${newest.join(', ')}`)
}

/** Whether the account owner signed up as this email is a practitioner. */
async function ownerIsPractitioner(opts: { email: string }) {
  const user = await authUserByEmail(opts.email)
  const member = unwrap(await admin.from('team_members').select('is_practitioner').eq('user_id', user.id).eq('is_owner', true).single())
  return member.is_practitioner as boolean
}

/** The first clinic of the account the owner signed up as this email made: what onboarding saved on it. */
async function ownerFirstClinic(opts: { email: string }) {
  const user = await authUserByEmail(opts.email)
  const member = unwrap(await admin.from('team_members').select('account_id').eq('user_id', user.id).eq('is_owner', true).single())
  return unwrap(
    await admin
      .from('clinics')
      .select('country, timezone, business_hours')
      .eq('account_id', member.account_id)
      .order('created_at')
      .limit(1)
      .single(),
  )
}

/** What kind of clinic onboarding stored for this owner's account, and the appointment types it started with. */
async function ownerClinicTypes(opts: { email: string }) {
  const user = await authUserByEmail(opts.email)
  const member = unwrap(await admin.from('team_members').select('account_id').eq('user_id', user.id).eq('is_owner', true).single())
  const account = unwrap(await admin.from('accounts').select('clinic_types, hidden_modules').eq('id', member.account_id).single())
  const types = unwrap(
    await admin.from('appointment_types').select('name, duration_minutes, stage').eq('account_id', member.account_id).is('archived_at', null).order('sort_order'),
  )
  return { clinicTypes: account.clinic_types as string[] | null, hiddenModules: account.hidden_modules as string[], appointmentTypes: types }
}

/** The attribution row a public booking recorded, if any -- keyed by account since the spec does not know the appointment id. */
async function bookingAttribution(opts: { accountId: string }) {
  const { data } = await admin
    .from('booking_attribution')
    .select('appointment_id, utm_source, utm_medium, utm_campaign, utm_content, utm_term, click_id, click_id_source, referrer, landing_path')
    .eq('account_id', opts.accountId)
    .order('created_at', { ascending: false })
  return { rows: data ?? [] }
}

/** A role's permissions exactly as seed_account_roles left them -- for asserting the seeded defaults. */
async function rolePermissions(opts: { accountId: string; roleName: string }) {
  const { accountId, roleName } = opts
  const role = unwrap(
    await admin.from('account_roles').select('id, name, is_system, permissions').eq('account_id', accountId).eq('name', roleName).single(),
  )
  return {
    roleId: role.id as string,
    isSystem: role.is_system as boolean,
    permissions: role.permissions as Record<string, unknown>,
  }
}

/** Merges a partial permissions patch into a role's permissions jsonb. */
async function setRolePermissions(opts: { accountId: string; roleName: string; patch: Record<string, unknown> }) {
  const { accountId, roleName, patch } = opts
  const role = unwrap(
    await admin
      .from('account_roles')
      .select('id, permissions')
      .eq('account_id', accountId)
      .eq('name', roleName)
      .single(),
  )
  const merged = { ...(role.permissions as Record<string, unknown>), ...patch }
  assertOk(await admin.from('account_roles').update({ permissions: merged }).eq('id', role.id))
  return { roleId: role.id as string, permissions: merged }
}

/** Directly sets a test account's billing status -- bypasses Stripe entirely, for exercising the banner/lock-screen UI. */
async function setSubscriptionStatus(opts: { accountId: string; status: 'trialing' | 'active' | 'past_due' | 'locked' | 'canceled' }) {
  const { accountId, status } = opts
  assertOk(await admin.from('subscriptions').update({ status }).eq('account_id', accountId))
  return { accountId, status }
}

/**
 * Marks a test account as comped -- complimentary access, priced at 0, the
 * shape QuiroFlow's own account has. Bypasses the admin panel that normally
 * grants it, for exercising the read-only plan view a comped account sees.
 */
async function setComped(opts: { accountId: string; comped: boolean }) {
  const { accountId, comped } = opts
  assertOk(await admin.from('subscriptions').update({ comped }).eq('account_id', accountId))
  return { accountId, comped }
}

/**
 * Directly sets a test account's extra-professional seat count -- bypasses
 * Stripe entirely (the real path is the platform-billing webhook reacting to
 * a Checkout/subscription-update event), for exercising
 * practitioner_seat_allowance()'s `included_professionals + extra_professionals`
 * math and the enforce_practitioner_seats trigger it feeds, without needing
 * live Stripe credentials in CI.
 */
async function setExtraProfessionals(opts: { accountId: string; extraProfessionals: number }) {
  const { accountId, extraProfessionals } = opts
  assertOk(await admin.from('subscriptions').update({ extra_professionals: extraProfessionals }).eq('account_id', accountId))
  return { accountId, extraProfessionals }
}

/**
 * The locations a Clinic account has bought on top of the plan's two, as the
 * platform-billing webhook would write them from the Stripe item's quantity.
 * Feeds clinic_location_allowance() and the cap trigger behind it.
 */
async function setExtraClinics(opts: { accountId: string; extraClinics: number }) {
  assertOk(await admin.from('subscriptions').update({ extra_clinics: opts.extraClinics }).eq('account_id', opts.accountId))
  return { ok: true }
}

/**
 * Directly sets a test account's Stripe customer/subscription ids -- bypasses
 * Stripe entirely, same as setSubscriptionStatus/setExtraProfessionals do,
 * for exercising UI that only renders once a "real" (non-trial) subscription
 * exists, without needing live Stripe credentials in CI.
 */
async function setSubscriptionStripeIds(opts: { accountId: string; stripeCustomerId: string; stripeSubscriptionId: string }) {
  const { accountId, stripeCustomerId, stripeSubscriptionId } = opts
  assertOk(
    await admin
      .from('subscriptions')
      .update({ stripe_customer_id: stripeCustomerId, stripe_subscription_id: stripeSubscriptionId })
      .eq('account_id', accountId),
  )
  return { accountId, stripeCustomerId, stripeSubscriptionId }
}

/**
 * A patient document with a chosen author -- `createdBy` is a team_members id,
 * or left unset to seed the unattributed shape every PracticeHub-imported
 * document has. That null case is the one worth seeding deliberately: it is
 * what docs_files_scope has to keep visible.
 */
async function createPatientDoc(opts: {
  accountId: string
  patientId: string
  title: string
  createdBy?: string
  /** Marks the form as returned, so the row reads Completed rather than
   *  Awaiting patient. */
  completed?: boolean
  /** Blocks of the form, in DocField shape. Left out, the document has none
   *  -- which is all the tabs that only list documents need. */
  fields?: unknown[]
  /** The template it was sent from, as the Docs tab records it. */
  templateId?: string
}) {
  const { accountId, patientId, title, createdBy } = opts
  const doc = unwrap(
    await admin
      .from('patient_docs')
      .insert({
        account_id: accountId,
        patient_id: patientId,
        title,
        fields: opts.fields ?? [],
        template_id: opts.templateId ?? null,
        created_by: createdBy ?? null,
        ...(opts.completed ? { completed_at: new Date().toISOString() } : {}),
      })
      // The token is what /doc/[token] is reached by, so a test of the
      // patient-facing page needs it back rather than the row id.
      .select('id, public_token')
      .single(),
  )
  return { docId: doc.id as string, publicToken: doc.public_token as string }
}

/**
 * Puts a diagram in the public `doc-images` bucket and hands back the object
 * key a `drawable_image` block stores. Seeded as a real upload rather than a
 * made-up path because the block takes its height from the rendered image,
 * so a 404 would leave the canvas the wrong size to test -- and because the
 * bucket being publicly readable is the thing that lets /doc/[token] show it
 * to a patient who isn't signed in.
 */
/** The blocks of a document as they were actually stored, for asserting that
 *  what the patient drew survived the round trip through
 *  save_public_patient_doc rather than only existing on the canvas. */
async function patientDocFields(opts: { docId: string }) {
  const doc = unwrap(await admin.from('patient_docs').select('fields, completed_at').eq('id', opts.docId).single())
  return { fields: (doc.fields ?? []) as any[], completedAt: doc.completed_at as string | null }
}

async function uploadDocImage(opts: { accountId: string; width?: number; height?: number }) {
  const path = `${opts.accountId}/${randomUUID()}-diagram.svg`
  // An SVG of a known size, so the box the canvas is stretched over is a
  // number the spec can assert stroke coordinates against.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${opts.width ?? 300}" height="${opts.height ?? 400}" viewBox="0 0 ${opts.width ?? 300} ${opts.height ?? 400}"><rect width="100%" height="100%" fill="#e5e7eb"/></svg>`
  const { error } = await admin.storage.from('doc-images').upload(path, Buffer.from(svg), { contentType: 'image/svg+xml' })
  if (error) throw error
  return path
}

async function createPatient(opts: {
  accountId: string
  clinicId: string
  firstName: string
  lastName?: string
  email?: string
  dateOfBirth?: string
  // Who the patient belongs to. Left unset by default, which is what most
  // specs want -- it is also how income attribution falls back for money with
  // no appointment behind it (see utils/incomeAttribution).
  defaultPractitionerId?: string
  /** Adds a contact number, which is what the lead-to-patient match reads. */
  phone?: string
  phoneCountryCode?: string
  /** Whether invoices are emailed to them. Off by default, as in the schema. */
  invoiceEmailEnabled?: boolean
  /** The "Referred by" value, which stores a referral source's name. */
  referralSource?: string
  /** As an import leaves it: the other system's patient number. */
  externalReference?: string
  /** DNI/NIE, which a protected document is locked with. */
  nationalId?: string
  /** The language forms and messages go to them in ('es' by default). */
  preferredLanguage?: string
}) {
  const { accountId, clinicId, firstName, lastName, email, dateOfBirth, defaultPractitionerId } = opts
  const patient = unwrap(
    await admin
      .from('patients')
      .insert({
        account_id: accountId,
        clinic_id: clinicId,
        first_name: firstName,
        last_name: lastName ?? null,
        email: email ?? null,
        date_of_birth: dateOfBirth ?? null,
        default_practitioner_id: defaultPractitionerId ?? null,
        ...(opts.invoiceEmailEnabled === undefined ? {} : { invoice_email_enabled: opts.invoiceEmailEnabled }),
        ...(opts.referralSource === undefined ? {} : { referral_source: opts.referralSource }),
        ...(opts.externalReference === undefined ? {} : { external_reference: opts.externalReference }),
        ...(opts.nationalId === undefined ? {} : { national_id: opts.nationalId }),
        ...(opts.preferredLanguage === undefined ? {} : { preferred_language: opts.preferredLanguage }),
      })
      .select('id, first_name, last_name')
      .single(),
  )

  if (opts.phone) {
    assertOk(
      await admin.from('patient_contact_numbers').insert({
        account_id: accountId,
        patient_id: (patient as { id: string }).id,
        number: opts.phone,
        country_code: opts.phoneCountryCode ?? 'ES',
        is_whatsapp: true,
      }),
    )
  }

  return patient as { id: string; first_name: string; last_name: string | null }
}

/** Another clinic in the same account, for anything that follows the clinic
 *  picked in the sidebar. */
async function addClinic(opts: { accountId: string; name: string }) {
  const row = unwrap(await admin.from('clinics').insert({ account_id: opts.accountId, name: opts.name }).select('id').single())
  return { id: row.id as string }
}

/** Has somebody work at one more of the account's clinics, as Settings -> Team -> <member> -> Clinics does. */
async function linkTeamMemberToClinic(opts: { teamMemberId: string; clinicId: string; businessHours?: Record<string, [string, string][]> | null }) {
  assertOk(await admin.from('team_member_clinics').insert({ team_member_id: opts.teamMemberId, clinic_id: opts.clinicId, business_hours: opts.businessHours ?? null }))
  return { ok: true }
}

/** The week somebody works at one clinic (team_member_clinics.business_hours), or null for their usual hours. */
async function teamMemberLocationHours(opts: { teamMemberId: string; clinicId: string }) {
  const row = unwrap(await admin.from('team_member_clinics').select('business_hours').eq('team_member_id', opts.teamMemberId).eq('clinic_id', opts.clinicId).single())
  return { businessHours: row.business_hours as Record<string, [string, string][]> | null }
}

/** A patient's place in the recall queue, set directly or read back. */
async function setRecallState(opts: { patientId: string; status?: 'active' | 'dismissed'; dismissedAt?: string | null; snoozedUntil?: string | null }) {
  assertOk(
    await admin
      .from('patients')
      .update({
        ...(opts.status ? { recall_status: opts.status } : {}),
        ...(opts.dismissedAt !== undefined ? { recall_dismissed_at: opts.dismissedAt } : {}),
        ...(opts.snoozedUntil !== undefined ? { recall_snoozed_until: opts.snoozedUntil } : {}),
      })
      .eq('id', opts.patientId),
  )
  return { ok: true }
}
async function recallState(opts: { patientId: string }) {
  const row = unwrap(await admin.from('patients').select('recall_status, recall_dismissed_at, recall_snoozed_until, recall_priority').eq('id', opts.patientId).single())
  return row as { recall_status: string; recall_dismissed_at: string | null; recall_snoozed_until: string | null; recall_priority: boolean }
}
// Who a recall is assigned to by hand (recall_assignments), or null.
async function recallAssignment(opts: { patientId: string }) {
  const { data } = await admin.from('recall_assignments').select('team_member_id, assigned_by, assigned_at').eq('patient_id', opts.patientId).maybeSingle()
  return data ?? null
}
async function setRecallAssignment(opts: { accountId: string; patientId: string; teamMemberId: string | null; assignedAt?: string }) {
  assertOk(
    await admin
      .from('recall_assignments')
      .upsert({ account_id: opts.accountId, patient_id: opts.patientId, team_member_id: opts.teamMemberId, ...(opts.assignedAt ? { assigned_at: opts.assignedAt } : {}) }, { onConflict: 'patient_id' }),
  )
  return { ok: true }
}
async function accountRecallAssignee(opts: { accountId: string }) {
  return unwrap(await admin.from('accounts').select('recall_assignee_default, recall_assignee_member_id').eq('id', opts.accountId).single())
}
// Settings > Recalls: who a recall nobody has assigned goes to.
async function setRecallAssigneeDefault(opts: { accountId: string; mode: 'practitioner' | 'nobody' | 'member'; memberId?: string | null }) {
  assertOk(await admin.from('accounts').update({ recall_assignee_default: opts.mode, recall_assignee_member_id: opts.memberId ?? null }).eq('id', opts.accountId))
  return { ok: true }
}

/**
 * A clinic's worth of patients in a handful of inserts, for the specs that need
 * a list longer than a URL can name by id (~215 uuids). Each gets a mobile
 * number; the first `creditCount` also get 10 EUR on account. Ids come back
 * in last-name order, which is `Crowd 000`, `Crowd 001`, ...
 */
async function seedManyPatients(opts: { accountId: string; clinicId: string; count: number; creditCount?: number }) {
  // In chunks: one statement inserting a thousand patients (each firing the
  // patients triggers) can outlast the local statement timeout when the
  // machine is busy, and the spec then fails before it has tested anything.
  const CHUNK = 250
  const rows = Array.from({ length: opts.count }, (_, i) => ({ account_id: opts.accountId, clinic_id: opts.clinicId, first_name: 'Crowd', last_name: String(i).padStart(3, '0') }))
  const patients: { id: string; last_name: string }[] = []
  for (let i = 0; i < rows.length; i += CHUNK) {
    patients.push(...(unwrap(await admin.from('patients').insert(rows.slice(i, i + CHUNK)).select('id, last_name')) as { id: string; last_name: string }[]))
  }
  patients.sort((a, b) => a.last_name.localeCompare(b.last_name))
  const numbers = patients.map((p, i) => ({ account_id: opts.accountId, patient_id: p.id, number: `6${String(i).padStart(8, '0')}`, country_code: 'ES' }))
  for (let i = 0; i < numbers.length; i += CHUNK) {
    assertOk(await admin.from('patient_contact_numbers').insert(numbers.slice(i, i + CHUNK)))
  }
  if (opts.creditCount) {
    assertOk(
      await admin
        .from('account_credits')
        .insert(patients.slice(0, opts.creditCount).map((p) => ({ account_id: opts.accountId, patient_id: p.id, amount_cents: 1000 }))),
    )
  }
  return { patientIds: patients.map((p) => p.id) }
}

async function createAppointmentType(opts: {
  accountId: string
  name: string
  durationMinutes?: number
  defaultPriceCents?: number
  onlineBookingEnabled?: boolean
  stage?: string | null
  /** Archived since this instant (Settings -> Appointment Types -> Archivar). */
  archivedAt?: string | null
  /** Left to the insert trigger (after the last one) when omitted. */
  sortOrder?: number
  /** Its calendar colour (Settings -> Appointment Types); the column's default when omitted. */
  color?: string
  /** 'online' for a videoconsulta. */
  visitMode?: 'in_clinic' | 'online'
}) {
  const { accountId, name, durationMinutes, defaultPriceCents, onlineBookingEnabled } = opts
  const row = unwrap(
    await admin
      .from('appointment_types')
      .insert({
        account_id: accountId,
        name,
        duration_minutes: durationMinutes ?? 30,
        default_price_cents: defaultPriceCents ?? 0,
        // true, although the column now defaults to false: every spec written
        // before that change books these types online without saying so.
        online_booking_enabled: onlineBookingEnabled ?? true,
        ...(opts.stage !== undefined ? { stage: opts.stage } : {}),
        ...(opts.archivedAt !== undefined ? { archived_at: opts.archivedAt } : {}),
        ...(opts.sortOrder !== undefined ? { sort_order: opts.sortOrder } : {}),
        ...(opts.color !== undefined ? { color: opts.color } : {}),
        ...(opts.visitMode !== undefined ? { visit_mode: opts.visitMode } : {}),
      })
      .select('id, name, duration_minutes')
      .single(),
  )
  return row as { id: string; name: string; duration_minutes: number }
}

/** Who does a type (Settings -> Appointment Types -> Profesionales); empty for everyone. */
async function setAppointmentTypePractitioners(opts: { id: string; practitionerIds: string[] }) {
  assertOk(await admin.from('appointment_types').update({ practitioner_ids: opts.practitionerIds }).eq('id', opts.id))
  return { ok: true }
}

/** One appointment type as stored, with its per-practitioner overrides. */
async function appointmentTypeRow(opts: { id: string }) {
  const { data, error } = await admin.from('appointment_types').select('*').eq('id', opts.id).maybeSingle()
  if (error) throw error
  const { data: overrides } = await admin
    .from('appointment_type_overrides')
    .select('team_member_id, duration_minutes, price_cents')
    .eq('appointment_type_id', opts.id)
  return { row: data, overrides: overrides ?? [] }
}

/** Deletes a type with the service role, so only the database's own guard stands in the way. */
async function deleteAppointmentType(opts: { id: string }) {
  const { error } = await admin.from('appointment_types').delete().eq('id', opts.id)
  return { error: error?.message ?? null }
}

/** Every appointment type of an account, in the order the app offers them. */
async function appointmentTypesFor(opts: { accountId: string }) {
  const { data } = await admin
    .from('appointment_types')
    .select('id, name, sort_order, archived_at, online_booking_enabled')
    .eq('account_id', opts.accountId)
    .order('sort_order', { nullsFirst: false })
    .order('name')
  return data ?? []
}

/** A practitioner's own duration/price for a type, as the type's page saves it. */
async function setAppointmentTypeOverride(opts: { accountId: string; appointmentTypeId: string; teamMemberId: string; durationMinutes?: number | null; priceCents?: number | null }) {
  assertOk(
    await admin.from('appointment_type_overrides').upsert(
      {
        account_id: opts.accountId,
        appointment_type_id: opts.appointmentTypeId,
        team_member_id: opts.teamMemberId,
        duration_minutes: opts.durationMinutes ?? null,
        price_cents: opts.priceCents ?? null,
      },
      { onConflict: 'appointment_type_id,team_member_id' },
    ),
  )
  return { ok: true }
}

/** The appointment types the Growth receptionist may book. */
async function setReceptionistTypes(opts: { accountId: string; appointmentTypeIds: string[] }) {
  assertOk(
    await admin
      .from('receptionist_config')
      .upsert({ account_id: opts.accountId, bookable_appointment_type_ids: opts.appointmentTypeIds }, { onConflict: 'account_id' }),
  )
  return { ok: true }
}

/** Connects Stripe as far as the settings pages check it: a publishable key. */
async function setStripePublishableKey(opts: { accountId: string; key: string | null }) {
  assertOk(await admin.from('accounts').update({ stripe_publishable_key: opts.key }).eq('id', opts.accountId))
  return { ok: true }
}

/** A receipt line charged under a service, which is what makes it "used". */
async function chargeService(opts: { accountId: string; invoiceId: string; serviceId: string; priceCents?: number }) {
  assertOk(
    await admin.from('invoice_line_items').insert({
      account_id: opts.accountId,
      invoice_id: opts.invoiceId,
      service_id: opts.serviceId,
      description: 'Servicio',
      quantity: 1,
      price_cents: opts.priceCents ?? 1000,
    }),
  )
  return null
}

/** A line on a receipt, with or without a service -- a visit's own line has none. */
async function addInvoiceLine(opts: { accountId: string; invoiceId: string; description: string; priceCents: number; serviceId?: string | null }) {
  assertOk(
    await admin.from('invoice_line_items').insert({
      account_id: opts.accountId,
      invoice_id: opts.invoiceId,
      service_id: opts.serviceId ?? null,
      description: opts.description,
      quantity: 1,
      price_cents: opts.priceCents,
    }),
  )
  return null
}

/** A receipt's total, as adding or removing a line leaves it. */
async function setInvoiceTotal(opts: { invoiceId: string; totalCents: number }) {
  assertOk(await admin.from('invoices').update({ total_cents: opts.totalCents }).eq('id', opts.invoiceId))
  return null
}

/** Every receipt raised against one appointment, with its lines, oldest first. */
async function invoicesForAppointment(opts: { appointmentId: string }) {
  const { data, error } = await admin
    .from('invoices')
    .select('id, invoice_number, status, total_cents, invoice_line_items(description, price_cents, service_id, package_purchase_id), payments!payments_invoice_id_fkey(amount_cents, method)')
    .eq('appointment_id', opts.appointmentId)
    .order('created_at')
  if (error) throw error
  return data
}

/**
 * Everything a booking with "Collect payment now" can leave behind for one
 * patient: their visits, and each receipt with its lines and its payments --
 * so a spec can say "no paid receipt without a payment behind it".
 */
async function bookingMoneyFor(opts: { patientId: string }) {
  const appointments = unwrap(await admin.from('appointments').select('id, status, starts_at').eq('patient_id', opts.patientId)) as { id: string; status: string; starts_at: string }[]
  const invoices = unwrap(
    await admin
      .from('invoices')
      .select('id, invoice_number, status, total_cents, appointment_id, invoice_line_items(description, price_cents), payments!payments_invoice_id_fkey(id, amount_cents, method)')
      .eq('patient_id', opts.patientId)
      .order('created_at'),
  ) as { id: string; invoice_number: string; status: string; total_cents: number; appointment_id: string | null; invoice_line_items: { description: string; price_cents: number }[]; payments: { id: string; amount_cents: number; method: string }[] }[]
  const payments = unwrap(await admin.from('payments').select('id, amount_cents, method, invoice_id').eq('patient_id', opts.patientId)) as { id: string; amount_cents: number; method: string; invoice_id: string | null }[]
  return { appointments, invoices, payments }
}

/** The balance the patient list shows: positive is credit. */
async function liveBalance(opts: { patientId: string }) {
  const row = unwrap(await admin.from('patients').select('live_balance_cents').eq('id', opts.patientId).single()) as unknown as { live_balance_cents: number }
  return row.live_balance_cents
}

/** Deletes a service as the database sees it -- every line, whoever can see it. */
async function deleteServiceProduct(opts: { serviceId: string }) {
  const { error } = await admin.from('services_products').delete().eq('id', opts.serviceId)
  return { code: error?.code ?? null }
}

/** Online Booking's text overrides, written as an older page might have left them. */
async function setBookingTextOverrides(opts: { accountId: string; overrides: Record<string, string> }) {
  assertOk(await admin.from('accounts').update({ online_booking_text_overrides: opts.overrides }).eq('id', opts.accountId))
  return null
}

async function bookingAndWhatsappSettingsOf(opts: { accountId: string }) {
  return unwrap(
    await admin
      .from('accounts')
      .select('online_booking_text_overrides, online_booking_practitioner_order, new_lead_notify_whatsapp_template_name, new_lead_notify_whatsapp_template_language, whatsapp_reminder_template_name')
      .eq('id', opts.accountId)
      .single(),
  )
}

async function createDocTemplate(opts: { accountId: string; title: string; category?: string; fields?: unknown[]; language?: string; translationOf?: string; translations?: Record<string, unknown> }) {
  return unwrap(
    await admin
      .from('doc_templates')
      .insert({
        account_id: opts.accountId,
        title: opts.title,
        fields: (opts.fields ?? []) as never,
        category: opts.category ?? null,
        language: opts.language ?? null,
        translation_of: opts.translationOf ?? null,
        translations: (opts.translations ?? {}) as never,
      })
      .select('id')
      .single(),
  ) as { id: string }
}

async function commsSettingsOf(opts: { accountId: string }) {
  return unwrap(
    await admin
      .from('accounts')
      .select('new_lead_notify_email, new_lead_notify_whatsapp, appointment_confirmation_channels, email_confirmation_subject, default_phone_country')
      .eq('id', opts.accountId)
      .single(),
  )
}

async function createServiceProduct(opts: { accountId: string; name: string; priceCents?: number }) {
  const { accountId, name, priceCents } = opts
  const row = unwrap(
    await admin
      .from('services_products')
      .insert({ account_id: accountId, name, price_cents: priceCents ?? 0 })
      .select('id, name, price_cents')
      .single(),
  )
  return row as { id: string; name: string; price_cents: number }
}

/** Enables online booking for a clinic with generous Mon-Fri business hours, for public booking specs. */
// everyDay: open 07:00-21:00 all week, for a spec that books by relative
// date through the booking functions and is not about opening hours. Those
// functions refuse a time outside the hours (20260930141539), and "three days
// from now" is a Saturday twice a week.
async function enableOnlineBooking(opts: { clinicId: string; everyDay?: boolean }) {
  const allDay = [['07:00', '21:00']]
  const businessHours = opts.everyDay
    ? { mon: allDay, tue: allDay, wed: allDay, thu: allDay, fri: allDay, sat: allDay, sun: allDay }
    : {
        mon: [['08:00', '19:00']],
        tue: [['08:00', '19:00']],
        wed: [['08:00', '19:00']],
        thu: [['08:00', '19:00']],
        fri: [['08:00', '19:00']],
        sat: [],
        sun: [],
      }
  assertOk(
    await admin
      .from('clinics')
      .update({ online_booking_enabled: true, business_hours: businessHours })
      .eq('id', opts.clinicId),
  )
  return { businessHours }
}

/** Adds 'email' to the account's confirmation channels -- accounts default to whatsapp-only. */
/**
 * Confirmations and reminders over WhatsApp, as Settings > Messages and
 * WhatsApp leave them, against the Meta Graph stub.
 */
async function setAutomaticMessages(opts: {
  accountId: string
  confirmation?: boolean
  reminder?: boolean
  channels?: string[]
  templateName?: string
  templateLanguage?: string
  reminderDaysBefore?: number
}) {
  assertOk(
    await admin
      .from('accounts')
      .update({
        appointment_confirmation_enabled: opts.confirmation ?? true,
        appointment_confirmation_channels: opts.channels ?? ['whatsapp'],
        whatsapp_confirmation_template_name: opts.templateName ?? 'confirmacion_cita',
        whatsapp_confirmation_template_language: opts.templateLanguage ?? 'es',
        appointment_reminder_enabled: opts.reminder ?? false,
        appointment_reminder_channels: opts.channels ?? ['whatsapp'],
        whatsapp_reminder_template_name: opts.templateName ?? 'confirmacion_cita',
        whatsapp_reminder_template_language: opts.templateLanguage ?? 'es',
        appointment_reminder_days_before: opts.reminderDaysBefore ?? 1,
        whatsapp_business_account_id: 'waba-stub',
        whatsapp_phone_number_id: `pnid-${Date.now()}-${Math.floor(Math.random() * 1e9)}`,
        whatsapp_access_token: 'stub-token',
      })
      .eq('id', opts.accountId),
  )
  return null
}

/** What was recorded about an appointment's automatic messages. */
async function appointmentMessageState(opts: { appointmentId: string }) {
  const { data, error } = await admin
    .from('appointments')
    .select('confirmation_sent_at, reminder_sent_at, auto_confirmation_claimed_at')
    .eq('id', opts.appointmentId)
    .single()
  if (error) throw error
  return data
}

async function enableEmailConfirmations(opts: { accountId: string }) {
  assertOk(
    await admin
      .from('accounts')
      // Email alone: with WhatsApp on too, a booker with a mobile (now always)
      // is confirmed by WhatsApp, and the booking page no longer promises an email.
      .update({ appointment_confirmation_enabled: true, appointment_confirmation_channels: ['email'] })
      .eq('id', opts.accountId),
  )
  return null
}

async function createInvoice(opts: {
  accountId: string
  patientId: string
  invoiceNumber?: string
  totalCents?: number
  status?: string
  /** The visit this charge is for. Most invoices have one; the ledger and
   *  the appointment row both read it. */
  appointmentId?: string
}) {
  const { accountId, patientId, invoiceNumber, totalCents, status } = opts
  const row = unwrap(
    await admin
      .from('invoices')
      .insert({
        account_id: accountId,
        patient_id: patientId,
        invoice_number: invoiceNumber ?? `INV-${Date.now()}`,
        ...(totalCents !== undefined ? { total_cents: totalCents } : {}),
        ...(status !== undefined ? { status } : {}),
        ...(opts.appointmentId !== undefined ? { appointment_id: opts.appointmentId } : {}),
      })
      .select('id, invoice_number')
      .single(),
  )
  return row as { id: string; invoice_number: string }
}

async function nextInvoiceNumber(opts: { accountId: string; prefix?: string }) {
  const { accountId, prefix } = opts
  const { data, error } = await admin.rpc('next_invoice_number', {
    p_account_id: accountId,
    ...(prefix ? { p_prefix: prefix } : {}),
  })
  if (error) throw error
  return data as string
}

async function deleteInvoice(opts: { invoiceId: string }) {
  const { error } = await admin.from('invoices').delete().eq('id', opts.invoiceId)
  if (error) throw error
  return null
}

async function createPayment(opts: {
  accountId: string
  amountCents: number
  method: string
  // A payment names its own patient since 0170. invoiceId stays optional so a
  // spec can seed money on account -- a payment settling no particular charge.
  patientId?: string
  invoiceId?: string
  // A deposit put against a bono. A bono sold here raises no invoice -- its
  // price sits on the purchase as owed_cents and payments come off it through
  // this column -- so a part-paid bono can only be seeded this way.
  packagePurchaseId?: string
  // 'on_account' is the one that matters to the ledger: money added as credit
  // writes a payment AND an account_credits row for the same euros, and only
  // the purpose tells them apart afterwards.
  purpose?: 'visit' | 'bono' | 'membership' | 'on_account'
  // ISO timestamp. Defaults to now; set it to put money in an earlier period,
  // which is the only way to exercise anything that compares two windows.
  paidAt?: string
  // Money Stripe charged on its own -- a card on file, an autopay. Its method
  // is a fact about the charge rather than something staff chose.
  stripePaymentIntentId?: string
}) {
  const { accountId, invoiceId, amountCents, method, packagePurchaseId, purpose, paidAt, stripePaymentIntentId } = opts
  let patientId = opts.patientId
  if (!patientId) {
    if (!invoiceId) throw new Error('createPayment needs patientId or invoiceId')
    const inv = unwrap(await admin.from('invoices').select('patient_id').eq('id', invoiceId).single())
    patientId = (inv as { patient_id: string }).patient_id
  }
  const row = unwrap(
    await admin
      .from('payments')
      .insert({ account_id: accountId, patient_id: patientId, invoice_id: invoiceId ?? null, package_purchase_id: packagePurchaseId ?? null, amount_cents: amountCents, method, ...(purpose ? { purpose } : {}), ...(paidAt ? { paid_at: paidAt } : {}), ...(stripePaymentIntentId ? { stripe_payment_intent_id: stripePaymentIntentId } : {}) })
      .select('id')
      .single(),
  )
  return row as { id: string }
}

/**
 * `count` small cash payments for one patient in a single insert -- a ledger
 * longer than one unpaged select() returns (Supabase stops at 1000 rows).
 */
/**
 * `count` completed visits for one patient, one a day going back from
 * `endingAt`, in a single insert -- a history longer than one unpaged
 * select() returns (PostgREST stops at 1000 rows). With `carePlanVisits`,
 * also a care plan of that many visits, started on the day of the first of
 * them -- progress counts only the visits since a plan started.
 */
async function seedCompletedVisits(opts: { accountId: string; clinicId: string; patientId: string; count: number; endingAt: string; carePlanVisits?: number }) {
  const end = new Date(opts.endingAt).getTime()
  assertOk(
    await admin.from('appointments').insert(
      Array.from({ length: opts.count }, (_, i) => {
        const start = new Date(end - i * 86400000)
        return {
          account_id: opts.accountId,
          clinic_id: opts.clinicId,
          patient_id: opts.patientId,
          starts_at: start.toISOString(),
          ends_at: new Date(start.getTime() + 30 * 60000).toISOString(),
          status: 'completed',
        }
      }),
    ),
  )
  if (opts.carePlanVisits) {
    const firstVisit = new Date(end - (opts.count - 1) * 86400000).toISOString().slice(0, 10)
    assertOk(await admin.from('care_plans').insert({ account_id: opts.accountId, patient_id: opts.patientId, name: 'Plan largo', total_visits: opts.carePlanVisits, started_at: firstVisit }))
  }
  return { ok: true }
}

/** A care plan, started on `startedAt` (a date; today when left out). */
async function createCarePlan(opts: { accountId: string; patientId: string; totalVisits: number; startedAt?: string; name?: string; frequencyValue?: number; frequencyUnit?: 'week' | 'month'; visitsPerPeriod?: number }) {
  return unwrap(
    await admin
      .from('care_plans')
      .insert({
        account_id: opts.accountId,
        patient_id: opts.patientId,
        name: opts.name ?? 'Plan de tratamiento',
        total_visits: opts.totalVisits,
        frequency_value: opts.frequencyValue ?? 1,
        frequency_unit: opts.frequencyUnit ?? 'week',
        ...(opts.visitsPerPeriod ? { visits_per_period: opts.visitsPerPeriod } : {}),
        ...(opts.startedAt ? { started_at: opts.startedAt } : {}),
      })
      .select('id')
      .single(),
  ) as { id: string }
}

async function seedManyPayments(opts: { accountId: string; patientId: string; count: number; amountCents?: number }) {
  assertOk(
    await admin
      .from('payments')
      .insert(Array.from({ length: opts.count }, () => ({ account_id: opts.accountId, patient_id: opts.patientId, amount_cents: opts.amountCents ?? 100, method: 'cash' }))),
  )
  return { ok: true }
}

async function settleImportedInvoices(opts: { accountId: string }) {
  const { data, error } = await admin.rpc('settle_imported_invoices', { p_account_id: opts.accountId })
  if (error) throw error
  return data as number
}

// By id, for a spec that seeded the invoice itself and wants to see what
// taking a payment through the UI did to it. invoiceStatusByRef answers the
// same question for an imported row, which is keyed on its PracticeHub
// reference instead.
async function invoiceById(opts: { invoiceId: string }) {
  const { data, error } = await admin.from('invoices').select('id, status, total_cents').eq('id', opts.invoiceId).maybeSingle()
  if (error) throw error
  return data as { id: string; status: string; total_cents: number } | null
}

async function invoiceStatusByRef(opts: { accountId: string; externalReference: string }) {
  const { data, error } = await admin
    .from('invoices')
    .select('status')
    .eq('account_id', opts.accountId)
    .eq('external_reference', opts.externalReference)
    .maybeSingle()
  if (error) throw error
  return (data as { status: string } | null)?.status ?? null
}

async function createImportedInvoice(opts: {
  accountId: string
  patientId: string
  totalCents: number
  createdAt: string
  externalReference: string
}) {
  const row = unwrap(
    await admin
      .from('invoices')
      .insert({
        account_id: opts.accountId,
        patient_id: opts.patientId,
        invoice_number: `PHI-${opts.externalReference}`,
        status: 'unpaid',
        total_cents: opts.totalCents,
        created_at: opts.createdAt,
        external_reference: opts.externalReference,
      })
      .select('id')
      .single(),
  )
  return row as { id: string }
}

async function createImportedPayment(opts: {
  accountId: string
  patientId: string
  amountCents: number
  paidAt: string
  externalReference: string
}) {
  const row = unwrap(
    await admin
      .from('payments')
      .insert({
        account_id: opts.accountId,
        patient_id: opts.patientId,
        invoice_id: null,
        amount_cents: opts.amountCents,
        method: 'cash',
        paid_at: opts.paidAt,
        external_reference: opts.externalReference,
      })
      .select('id')
      .single(),
  )
  return row as { id: string }
}

async function createFactura(opts: {
  accountId: string
  patientId: string
  paymentId: string
  number: string
  kind?: string
  description: string
  amountCents: number
  /** Leave the breakdown to fill_factura_tax, from the account's IVA setting. */
  taxFromAccount?: boolean
}) {
  const row = unwrap(
    await admin
      .from('facturas')
      .insert({
        account_id: opts.accountId,
        patient_id: opts.patientId,
        payment_id: opts.paymentId,
        number: opts.number,
        kind: opts.kind ?? 'simplified',
        description: opts.description,
        amount_cents: opts.amountCents,
        // A seeded factura carries the same exempt breakdown the issuing code
        // produces, because tax_base_cents is NOT NULL on purpose: a factura
        // without a base is not a document anyone may hand a patient, and a
        // seeder that could create one would let a spec pass against a row
        // production cannot produce.
        ...(opts.taxFromAccount
          ? {}
          : { tax_base_cents: opts.amountCents, tax_rate_bp: 0, tax_amount_cents: 0, tax_exemption_code: 'E1' }),
      })
      .select('id')
      .single(),
  )
  return row as { id: string }
}

/**
 * The two flags that change what the record is allowed to offer: a minor has
 * no Communications tab at all, and a do-not-contact patient has every send
 * affordance removed rather than disabled. Both are columns on patients (see
 * 0063_patient_status_minor_tutor_dnc.sql), and nothing could set them from a
 * spec before.
 */
async function setPatientContactFlags(opts: { patientId: string; isMinor?: boolean; doNotContact?: boolean; appPushOptedOut?: boolean }) {
  const patch: Record<string, boolean> = {}
  if (opts.isMinor !== undefined) patch.is_minor = opts.isMinor
  if (opts.doNotContact !== undefined) patch.do_not_contact = opts.doNotContact
  if (opts.appPushOptedOut !== undefined) patch.app_push_opted_out = opts.appPushOptedOut
  const { error } = await admin.from('patients').update(patch).eq('id', opts.patientId)
  if (error) throw error
  return null
}

// -- Lists and segments (20261105143740_patient_lists_and_audiences.sql) --

/** Marketing consent as stored: the channels the patient accepted. */
async function setPatientMarketing(opts: { patientId: string; channels: string[] }) {
  assertOk(await admin.from('patients').update({ marketing_channels: opts.channels }).eq('id', opts.patientId))
  return null
}

async function patientMarketing(opts: { patientId: string }) {
  const row = unwrap(await admin.from('patients').select('marketing_channels').eq('id', opts.patientId).single()) as { marketing_channels: string[] }
  return row.marketing_channels
}

/** A family link, both directions, as the record's Family card writes it. */
async function linkFamily(opts: { accountId: string; patientId: string; relatedPatientId: string; relation: string; inverse: string }) {
  assertOk(
    await admin.from('patient_relations').insert([
      { account_id: opts.accountId, patient_id: opts.patientId, related_patient_id: opts.relatedPatientId, relation: opts.relation },
      { account_id: opts.accountId, patient_id: opts.relatedPatientId, related_patient_id: opts.patientId, relation: opts.inverse },
    ]),
  )
  return null
}

async function listByName(opts: { accountId: string; name: string }) {
  const { data, error } = await admin.from('patient_lists').select('id, name').eq('account_id', opts.accountId).eq('name', opts.name).maybeSingle()
  if (error) throw error
  return data ?? null
}

async function segmentByName(opts: { accountId: string; name: string }) {
  const { data, error } = await admin.from('patient_segments').select('id, name').eq('account_id', opts.accountId).eq('name', opts.name).maybeSingle()
  if (error) throw error
  return data ?? null
}

/** Who is on a list, with how they got there, by first name. */
async function listMembers(opts: { listId: string }) {
  const rows = unwrap(
    await admin.from('patient_list_members').select('source, source_detail, patients(first_name, last_name)').eq('list_id', opts.listId),
  ) as unknown as { source: string; source_detail: string | null; patients: { first_name: string; last_name: string | null } }[]
  return rows.map((r) => ({ firstName: r.patients.first_name, lastName: r.patients.last_name, source: r.source, sourceDetail: r.source_detail })).sort((a, b) => a.firstName.localeCompare(b.firstName))
}

/**
 * What the automation engine will read: audience_members and
 * audience_entries_since, as the service role, first names sorted.
 */
async function audience(opts: { kind: 'list' | 'segment'; id: string; since?: string }) {
  const { data, error } = opts.since
    ? await admin.rpc('audience_entries_since', { p_kind: opts.kind, p_id: opts.id, p_since: opts.since })
    : await admin.rpc('audience_members', { p_kind: opts.kind, p_id: opts.id })
  if (error) throw error
  const ids = (data ?? []).map((r: { patient_id: string }) => r.patient_id)
  if (!ids.length) return []
  const people = unwrap(await admin.from('patients').select('first_name').in('id', ids)) as { first_name: string }[]
  return people.map((p) => p.first_name).sort()
}

/** The fifteen-minute refresh, run now. */
async function refreshSegmentMembers() {
  const { data, error } = await admin.rpc('refresh_segment_members', {})
  if (error) throw error
  return data
}

/** Links a minor to the tutor their messages go to. */
async function setPatientTutor(opts: { patientId: string; tutorPatientId: string | null }) {
  const { error } = await admin.from('patients').update({ tutor_patient_id: opts.tutorPatientId }).eq('id', opts.patientId)
  if (error) throw error
  return null
}

/** The fields a merge has to carry across rather than lose with the
 *  duplicate: the other system's reference and who may be contacted. */
async function patientMergeFields(opts: { patientId: string }) {
  const { data } = await admin
    .from('patients')
    .select('id, external_reference, is_minor, tutor_patient_id, app_push_opted_out, do_not_contact, referred_by_patient_id')
    .eq('id', opts.patientId)
    .maybeSingle()
  return data ?? null
}

async function patientInvoiceEmail(opts: { patientId: string }) {
  const row = unwrap(await admin.from('patients').select('invoice_email_enabled').eq('id', opts.patientId).single()) as { invoice_email_enabled: boolean }
  return row.invoice_email_enabled
}

async function setPatientNif(opts: { patientId: string; nationalId: string | null }) {
  const { error } = await admin.from('patients').update({ national_id: opts.nationalId }).eq('id', opts.patientId)
  if (error) throw error
  return null
}

async function createPackageTemplate(opts: {
  accountId: string
  name: string
  sessionCount: number
  priceCents: number
  // Ways of paying it in plazos, each priced on its own: [{ installments: 2, installmentCents: 25000 }].
  installmentOptions?: { installments: number; installmentCents: number }[]
}) {
  const row = unwrap(
    await admin
      .from('packages')
      .insert({
        account_id: opts.accountId,
        name: opts.name,
        session_count: opts.sessionCount,
        price_cents: opts.priceCents,
        installment_options: (opts.installmentOptions ?? []).map((o) => ({ installments: o.installments, installment_cents: o.installmentCents })),
      })
      .select('id')
      .single(),
  )
  return row as { id: string }
}

async function createAccountCredit(opts: {
  accountId: string
  patientId: string
  amountCents: number
  reason?: string
  // The payment this row restates, for seeding money added on account -- which
  // writes a payment and a credit row for the same euros. Without it the row
  // reads as an adjustment and the balance counts the money twice.
  paymentId?: string
}) {
  const row = unwrap(
    await admin
      .from('account_credits')
      .insert({ account_id: opts.accountId, patient_id: opts.patientId, amount_cents: opts.amountCents, reason: opts.reason ?? null, payment_id: opts.paymentId ?? null })
      .select('id')
      .single(),
  )
  return row as { id: string }
}

async function paymentsFor(opts: { patientId: string }) {
  const { data, error } = await admin
    .from('payments')
    .select('amount_cents, method, purpose, invoice_id, package_purchase_id, paid_at')
    .eq('patient_id', opts.patientId)
    .order('paid_at')
  if (error) throw error
  return data
}

/** The patient's account_credits rows, oldest first. */
async function creditsFor(opts: { patientId: string }) {
  const { data, error } = await admin
    .from('account_credits')
    .select('amount_cents, payment_id, invoice_id, reason, is_spend')
    .eq('patient_id', opts.patientId)
    .order('created_at')
  if (error) throw error
  return data
}

/** A Stripe-paid schedule as the webhook left it: the instalment counter and
 *  the events mirrored from Stripe. */
async function stripeScheduleState(opts: { subscriptionId: string }) {
  const schedule = unwrap(
    await admin.from('payment_schedules').select('id, installments_paid, status').eq('stripe_subscription_id', opts.subscriptionId).single(),
  ) as { id: string; installments_paid: number; status: string }
  const { data: events, error } = await admin
    .from('stripe_payment_events')
    .select('stripe_invoice_id, stripe_payment_intent_id, status, amount_cents')
    .eq('payment_schedule_id', schedule.id)
    .order('created_at')
  if (error) throw error
  return { installmentsPaid: schedule.installments_paid, status: schedule.status, events }
}

async function facturasFor(opts: { patientId: string }) {
  const { data, error } = await admin
    .from('facturas')
    .select('id, number, kind, description, amount_cents, tax_base_cents, tax_rate_bp, tax_amount_cents, tax_exemption_code, tax_type, recipient_nif, payment_id, created_by, rectifies_factura_id, issuer_clinic_id, issuer_name, issuer_legal_name, issuer_address, issuer_tax_id, issuer_footer_text, annulled_at, annulment_reason, issued_at')
    .eq('patient_id', opts.patientId)
    .order('issued_at')
  if (error) throw error
  return data
}

/**
 * Inserts a factura the way the PREVIOUS release did: no tax columns at all.
 *
 * Exists to prove the database fills them in. Without that, applying the tax
 * migration before deploying the code would make every factura insert violate
 * a NOT NULL constraint, and useFacturas() swallows errors, so facturas would
 * stop being issued silently.
 */
async function createFacturaWithoutTax(opts: {
  accountId: string
  patientId: string
  paymentId: string
  number: string
  description: string
  amountCents: number
}) {
  const { data, error } = await admin
    .from('facturas')
    .insert({
      account_id: opts.accountId,
      patient_id: opts.patientId,
      payment_id: opts.paymentId,
      number: opts.number,
      kind: 'simplified',
      description: opts.description,
      amount_cents: opts.amountCents,
    } as never)
    .select('id, amount_cents, tax_base_cents, tax_rate_bp, tax_amount_cents, tax_exemption_code')
    .single()
  if (error) throw error
  return data
}

/**
 * Runs the huella functions directly, so the algorithm can be checked against
 * AEAT's own worked example rather than only against our own output.
 */
async function huellaFor(opts: {
  issuerNif: string
  serieNumber: string
  issuedOn: string
  invoiceType: string
  cuotaTotalCents: number
  importeTotalCents: number
  previousHuella: string | null
  generatedAt: string
}) {
  const { data, error } = await admin.rpc('factura_huella_probe', {
    p_issuer_nif: opts.issuerNif,
    p_serie_number: opts.serieNumber,
    p_issued_on: opts.issuedOn,
    p_invoice_type: opts.invoiceType,
    p_cuota_total_cents: opts.cuotaTotalCents,
    p_importe_total_cents: opts.importeTotalCents,
    p_previous_huella: opts.previousHuella,
    p_generated_at: opts.generatedAt,
  })
  if (error) throw error
  return data
}

/**
 * Asks the verifier about an account as somebody who should not be allowed to.
 *
 * `as: 'anon'` uses the anon key alone -- the key that ships in the client
 * bundle. `as: 'outsider'` signs in as a real user of a DIFFERENT account,
 * which is the case a permission check can pass by accident.
 *
 * Returns what happened rather than throwing, so the test can assert on the
 * refusal instead of on a stack trace.
 */
async function verifyFacturaChainAs(opts: {
  accountId: string
  as: 'anon' | 'outsider'
  email?: string
  password?: string
}) {
  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  if (opts.as === 'outsider') {
    const { error } = await client.auth.signInWithPassword({ email: opts.email!, password: opts.password! })
    if (error) throw error
  }

  const { data, error } = await client.rpc('verify_factura_chain', { p_account_id: opts.accountId })
  return {
    refused: Boolean(error),
    message: error?.message ?? null,
    rows: data ?? null,
  }
}

/**
 * Asks for another account's transmission log as somebody who should not see it.
 *
 * Same shape as verifyFacturaChainAs: `anon` is the key that ships in the
 * client bundle, `outsider` is a real user of a different clinic -- the
 * caller a permission check passes by accident because they look legitimate.
 */
async function awaitingAeatAs(opts: {
  accountId: string
  as: 'anon' | 'outsider'
  email?: string
  password?: string
}) {
  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  if (opts.as === 'outsider') {
    const { error } = await client.auth.signInWithPassword({ email: opts.email!, password: opts.password! })
    if (error) throw error
  }

  const { data, error } = await client.rpc('factura_records_awaiting_aeat', { p_account_id: opts.accountId })
  return { refused: Boolean(error), message: error?.message ?? null, rows: data ?? null }
}

/** IndicadorMultiplesOT as the database derives it, not as anyone configured it. */
async function indicadorMultiplesOt() {
  const { data, error } = await admin.rpc('sif_indicador_multiples_ot')
  if (error) throw error
  return data as string
}

/** The obligado count the indicator above is derived from. */
async function accountCount() {
  const { count, error } = await admin.from('accounts').select('id', { count: 'exact', head: true })
  if (error) throw error
  return count ?? 0
}

/** Records the AEAT has not acknowledged yet, in chain order. */
async function awaitingAeat(opts: { accountId: string }) {
  const { data, error } = await admin.rpc('factura_records_awaiting_aeat', { p_account_id: opts.accountId })
  if (error) throw error
  return data
}

/**
 * Writes what the AEAT said about a record.
 *
 * Stands in for the sender, which does not exist yet -- the point of the
 * test is the consequence of each answer, not the transport. `status` takes
 * AEAT's own vocabulary so the test reads like their documentation.
 */
async function recordAeatSubmission(opts: {
  accountId: string
  facturaRecordId: string
  attempt?: number
  status: 'queued' | 'sent' | 'transport_error' | 'Correcto' | 'AceptadoConErrores' | 'Incorrecto'
  csv?: string
  errorCode?: string
  errorMessage?: string
  /**
   * How many times the AEAT has given this same answer. The sender reaches
   * double figures by collapsing identical verdicts into one row over ten
   * minutes; a test says so in one line.
   */
  repeats?: number
}) {
  const { data, error } = await admin
    .from('factura_record_submissions')
    .insert({
      account_id: opts.accountId,
      factura_record_id: opts.facturaRecordId,
      attempt: opts.attempt ?? 1,
      status: opts.status,
      aeat_csv: opts.csv ?? null,
      error_code: opts.errorCode ?? null,
      error_message: opts.errorMessage ?? null,
      repeats: opts.repeats ?? 1,
      sent_at: new Date().toISOString(),
      responded_at: new Date().toISOString(),
    })
    .select('id, status, attempt')
    .single()
  if (error) throw error
  return data
}

/** Puts parked records back in the air, the way a person would. */
async function releaseParkedRecords(opts: { accountId: string }) {
  const { data, error } = await admin.rpc('factura_records_release_parked', { p_account_id: opts.accountId })
  if (error) throw error
  return data
}

/** The registro de facturación chain for an account, oldest first. */
// A clinic's fiscal header, as Settings -> Clinics / Fiscal Data would leave
// it. Written directly so a spec can change it between two renders of the
// same document.
async function updateClinic(opts: {
  clinicId: string
  name?: string
  legalName?: string | null
  address?: string | null
  taxId?: string | null
  footerText?: string | null
  phone?: string | null
  email?: string | null
  archivedAt?: string | null
  timezone?: string
  /** Stored as given: a day missing, ranges out of order, or {}. */
  businessHours?: Record<string, [string, string][]>
  slotDurationMinutes?: number
}) {
  assertOk(
    await admin
      .from('clinics')
      .update({
        ...(opts.name !== undefined ? { name: opts.name } : {}),
        ...(opts.legalName !== undefined ? { legal_name: opts.legalName } : {}),
        ...(opts.address !== undefined ? { address: opts.address } : {}),
        ...(opts.taxId !== undefined ? { tax_id: opts.taxId } : {}),
        ...(opts.footerText !== undefined ? { invoice_footer_text: opts.footerText } : {}),
        ...(opts.phone !== undefined ? { phone: opts.phone } : {}),
        ...(opts.archivedAt !== undefined ? { archived_at: opts.archivedAt } : {}),
        ...(opts.timezone !== undefined ? { timezone: opts.timezone } : {}),
        ...(opts.email !== undefined ? { email: opts.email } : {}),
        ...(opts.businessHours !== undefined ? { business_hours: opts.businessHours } : {}),
        ...(opts.slotDurationMinutes !== undefined ? { slot_duration_minutes: opts.slotDurationMinutes } : {}),
      })
      .eq('id', opts.clinicId),
  )
  return null
}

// A second location on the same account. Goes through
// enforce_clinic_location_cap like any insert; a seeded account is on its
// free trial, which has no cap.
async function createClinic(opts: { accountId: string; name: string; address?: string | null; taxId?: string | null; legalName?: string | null }) {
  const row = unwrap(
    await admin
      .from('clinics')
      .insert({ account_id: opts.accountId, name: opts.name, address: opts.address ?? null, tax_id: opts.taxId ?? null, legal_name: opts.legalName ?? null })
      .select('id')
      .single(),
  )
  return row as { id: string }
}

// Tries to rewrite an issued factura's issuer, and reports what the database
// said rather than throwing, so a spec can assert the refusal.
async function tryChangeFacturaIssuer(opts: { facturaId: string; address: string }) {
  const { error } = await admin.from('facturas').update({ issuer_address: opts.address }).eq('id', opts.facturaId)
  return { error: error?.message ?? null }
}

// Marks a factura annulled by writing the column directly, as a REST call
// could, and reports what the database said. Only annul_factura() may.
async function tryMarkFacturaAnnulled(opts: { facturaId: string }) {
  const { error } = await admin.from('facturas').update({ annulled_at: new Date().toISOString() }).eq('id', opts.facturaId)
  return { error: error?.message ?? null }
}

async function facturaRecordsFor(opts: { accountId: string }) {
  const { data, error } = await admin
    .from('factura_records')
    .select('id, sequence, factura_id, record_type, invoice_type, serie_number, issuer_nif, cuota_total_cents, importe_total_cents, previous_huella, huella, huella_spec_version')
    .eq('account_id', opts.accountId)
    .order('sequence')
  if (error) throw error
  return data
}

/**
 * Tries to alter a record, and reports what happened.
 *
 * The append-only guarantee is the whole point of the table, so a test has to
 * attempt the thing that must fail rather than trust a comment saying it does.
 */
async function tryMutateFacturaRecord(opts: { id: string }) {
  const update = await admin.from('factura_records').update({ huella: 'TAMPERED' }).eq('id', opts.id)
  const del = await admin.from('factura_records').delete().eq('id', opts.id)
  return {
    updateBlocked: Boolean(update.error),
    updateMessage: update.error?.message ?? null,
    deleteBlocked: Boolean(del.error),
  }
}

/** What the chain verifier says about an account: one row per problem. */
async function verifyFacturaChain(opts: { accountId: string }) {
  const { data, error } = await admin.rpc('verify_factura_chain', { p_account_id: opts.accountId })
  if (error) throw error
  return data
}

/**
 * Rebuilds an account's chain under a named formula version.
 *
 * A real production function, not a test hook -- it is how a chain built
 * under a superseded huella formula is brought forward. Used here to put a
 * chain into the state the verifier has to describe correctly.
 */
async function rebuildFacturaHuellas(opts: { accountId: string; specVersion: string }) {
  const { data, error } = await admin.rpc('rebuild_factura_huellas', {
    p_account_id: opts.accountId,
    p_spec_version: opts.specVersion,
  })
  if (error) throw error
  return data
}

async function nextFacturaNumber(opts: { accountId: string }) {
  const { data, error } = await admin.rpc('next_factura_number', { p_account_id: opts.accountId })
  if (error) throw error
  return data as string
}

async function paymentById(opts: { paymentId: string }) {
  const { data, error } = await admin
    .from('payments')
    .select('id, patient_id, invoice_id, amount_cents, method')
    .eq('id', opts.paymentId)
    .maybeSingle()
  if (error) throw error
  return data
}

async function createPackagePurchase(opts: {
  accountId: string
  patientId: string
  packageName?: string
  sessionsTotal?: number
  sessionsUsed?: number
  priceCents?: number
  // What is still owed on the bono before payments against it: PracticeHub's
  // outstanding figure for a migrated bono, the full price for one sold here.
  // A bono has no sale invoice (the database refuses one), so this is the
  // only record of the debt.
  owedCents?: number
  // PracticeHub has deactivated the bono. Imported as history, keeping
  // whatever was on its counter -- which is the state that used to read as a
  // second live bono.
  isClosed?: boolean
  // Sold in plazos: how many and what each costs (priceCents must be their product).
  installments?: number
  installmentCents?: number
  // Its whole price was invoiced when it was sold (an Elevate-style PracticeHub
  // import): a session from it is charged nothing.
  chargedAtPurchase?: boolean
  // The first day it can no longer be used (YYYY-MM-DD); one already come
  // makes the database close it on insert (20261214161824).
  expiresAt?: string
}) {
  const { accountId, patientId, packageName, sessionsTotal, sessionsUsed, priceCents, owedCents, isClosed, installments, installmentCents, chargedAtPurchase, expiresAt } = opts
  const row = unwrap(
    await admin
      .from('package_purchases')
      .insert({
        account_id: accountId,
        patient_id: patientId,
        package_name: packageName ?? 'Bono 12',
        sessions_total: sessionsTotal ?? 12,
        sessions_used: sessionsUsed ?? 0,
        price_cents: priceCents ?? 52800,
        purchased_at: new Date().toISOString(),
        ...(owedCents === undefined ? {} : { owed_cents: owedCents }),
        ...(isClosed === undefined ? {} : { is_closed: isClosed }),
        ...(installments === undefined ? {} : { installments, installment_cents: installmentCents ?? null }),
        ...(chargedAtPurchase === undefined ? {} : { charged_at_purchase: chargedAtPurchase }),
        ...(expiresAt === undefined ? {} : { expires_at: expiresAt }),
      })
      .select('id, package_name, sessions_total, sessions_used, price_cents')
      .single(),
  )
  return row as { id: string; package_name: string; sessions_total: number; sessions_used: number; price_cents: number }
}

/**
 * Calls create_public_booking straight, skipping the page and its form.
 *
 * With the service role, because that is now the only role that can execute
 * it: /api/public-booking/book calls it the same way, after its rate limit.
 * The guards inside are unchanged by that -- the function never branched on
 * who called -- so this still proves they hold for a caller who never loaded
 * the form. (The name is kept for the specs that call it.)
 */
async function callPublicBookingAsAnon(args: Record<string, unknown>) {
  const { data, error } = await admin.rpc('create_public_booking', args as never)
  return { error: error?.message ?? null, data: (data as Record<string, unknown> | null) ?? null }
}

/**
 * The same booking sent `times` times at once, each on its own client --
 * several patients pressing "Reservar" on one slot in the same instant.
 */
async function callPublicBookingConcurrently(opts: { args: Record<string, unknown>; times: number }) {
  const results = await Promise.all(
    Array.from({ length: opts.times }, (_, i) => {
      // Its own client each, as the route's requests would be.
      const client = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
      // A different person each time, so nothing but the slot is shared.
      const args = { ...opts.args, p_email: `race-${i}-${Date.now()}@example.test`, p_first_name: `Carrera ${i}` }
      return client.rpc('create_public_booking', args as never).then(({ error }) => error?.message ?? null)
    }),
  )
  return { errors: results }
}

/**
 * The same HTTP request sent once per body, all at the same instant -- an
 * integration firing parallel calls at the public API. cy.request queues one
 * after another, which can never race; this cannot help but race.
 */
async function requestConcurrently(opts: { url: string; method: string; headers?: Record<string, string>; bodies: unknown[] }) {
  const results = await Promise.all(
    opts.bodies.map(async (body) => {
      const res = await fetch(opts.url, {
        method: opts.method,
        headers: { 'content-type': 'application/json', ...(opts.headers ?? {}) },
        body: JSON.stringify(body),
      })
      const text = await res.text()
      let parsed: unknown = text
      try {
        parsed = JSON.parse(text)
      } catch {
        // Left as text: a 500 page is still worth seeing in the assertion.
      }
      return { status: res.status, body: parsed }
    }),
  )
  return results
}

/** Time blocked off on the calendar: the whole clinic, or one practitioner's. */
async function createAvailabilityBlock(opts: { accountId: string; clinicId: string; startsAt: string; endsAt: string; practitionerId?: string | null; roomId?: string | null; note?: string | null }) {
  const row = unwrap(
    await admin
      .from('availability_blocks')
      .insert({
        account_id: opts.accountId,
        clinic_id: opts.clinicId,
        starts_at: opts.startsAt,
        ends_at: opts.endsAt,
        practitioner_id: opts.practitionerId ?? null,
        room_id: opts.roomId ?? null,
        note: opts.note ?? null,
      })
      .select('id')
      .single(),
  )
  return row as { id: string }
}

/**
 * Calls any RPC with the ANON key, to prove a door is shut.
 *
 * The service-role client would prove nothing here: it is allowed through by
 * design. This is the caller these functions are being closed to -- anyone
 * holding the publishable key, which is in the page source of every clinic's
 * booking widget.
 */
async function callRpcAsAnon(opts: { fn: string; args?: Record<string, unknown> }) {
  const anon = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data, error } = await anon.rpc(opts.fn, (opts.args ?? {}) as never)
  return { error: error?.message ?? null, code: (error as { code?: string } | null)?.code ?? null, data: data ?? null }
}

/**
 * The online-booking rules of one appointment type, as Settings -> Appointment
 * Types -> <type> -> Reserva online sets them. Only the fields given change.
 */
async function setAppointmentTypeBookingRules(opts: {
  id: string
  bookableBy?: 'all' | 'new_patients' | 'existing_patients'
  maxDaysAhead?: number | null
  paymentRequired?: boolean
  depositCents?: number | null
  bypassPractitioner?: boolean
}) {
  assertOk(
    await admin
      .from('appointment_types')
      .update({
        ...(opts.bypassPractitioner !== undefined ? { online_bypass_practitioner: opts.bypassPractitioner } : {}),
        ...(opts.bookableBy !== undefined ? { online_bookable_by: opts.bookableBy } : {}),
        ...(opts.maxDaysAhead !== undefined ? { online_max_days_ahead: opts.maxDaysAhead } : {}),
        ...(opts.paymentRequired !== undefined ? { online_payment_required: opts.paymentRequired } : {}),
        ...(opts.depositCents !== undefined ? { online_deposit_cents: opts.depositCents } : {}),
      })
      .eq('id', opts.id),
  )
  return { ok: true }
}

/**
 * Gives an existing patient a login and turns on booking from the patient
 * app, which is the state a patient is in after claim_patient_profile links
 * them in the app.
 */
async function givePatientAppLogin(opts: { accountId: string; patientId: string; email: string; password: string }) {
  const { data, error } = await admin.auth.admin.createUser({ email: opts.email, ...withPassword(opts.password), email_confirm: true })
  if (error) throw error
  assertOk(await admin.from('patients').update({ user_id: data.user!.id, email: opts.email }).eq('id', opts.patientId))
  assertOk(await admin.from('accounts').update({ patient_app_booking_enabled: true }).eq('id', opts.accountId))
  return { userId: data.user!.id }
}

/**
 * Patient app -> "Patients can reschedule" and the notice it needs, as
 * Settings -> App sets them.
 */
async function setPatientAppReschedule(opts: { accountId: string; enabled: boolean; noticeHours?: number; maxChanges?: number }) {
  assertOk(
    await admin
      .from('accounts')
      .update({
        patient_app_reschedule_enabled: opts.enabled,
        ...(opts.noticeHours !== undefined ? { patient_app_change_notice_hours: opts.noticeHours } : {}),
        ...(opts.maxChanges !== undefined ? { patient_app_max_changes: opts.maxChanges } : {}),
      })
      .eq('id', opts.accountId),
  )
  return { ok: true }
}

/**
 * Sets a team member's online-booking flags directly: whether they see
 * patients, whether they take online bookings, and whether they have left
 * (deleted_at, as closing their own login leaves it).
 */
// A team member's saved theme, as the theme toggle saves it. The device's
// localStorage copy alone is not the preference: the account store applies
// this column on every load and it wins (composables/useTheme.ts).
async function setTeamMemberTheme(opts: { id: string; theme: 'light' | 'dark' | 'system' }) {
  assertOk(await admin.from('team_members').update({ theme_preference: opts.theme }).eq('id', opts.id))
  return { ok: true }
}

/** A home exercise assigned to a patient, optionally already done on some days. */
async function assignExercise(opts: { accountId: string; patientId: string; name: string; doneOn?: string[] }) {
  const exercise = unwrap(await admin.from('exercises').insert({ account_id: opts.accountId, name: opts.name }).select('id').single()) as { id: string }
  const pe = unwrap(await admin.from('patient_exercises').insert({ account_id: opts.accountId, patient_id: opts.patientId, exercise_id: exercise.id, sets: 3, reps: '10' }).select('id').single()) as { id: string }
  for (const day of opts.doneOn ?? []) {
    assertOk(await admin.from('patient_exercise_logs').insert({ account_id: opts.accountId, patient_exercise_id: pe.id, done_on: day }))
  }
  return { exerciseId: exercise.id, patientExerciseId: pe.id }
}

/** Library exercises, assigned to nobody. */
async function createExercises(opts: { accountId: string; names: string[] }) {
  return unwrap(await admin.from('exercises').insert(opts.names.map((name) => ({ account_id: opts.accountId, name }))).select('id, name')) as { id: string; name: string }[]
}

/** A patient's daily exercise reminder, as set_my_exercise_reminder leaves it. */
async function setExerciseReminder(opts: { patientId: string; hour: number | null; remindedOn?: string | null }) {
  assertOk(await admin.from('patients').update({ exercise_reminder_hour: opts.hour, exercise_reminded_on: opts.remindedOn ?? null }).eq('id', opts.patientId))
  return { ok: true }
}

async function exerciseReminderState(opts: { patientId: string }) {
  return unwrap(await admin.from('patients').select('exercise_reminder_hour, exercise_reminded_on').eq('id', opts.patientId).single())
}

async function setTeamMemberBookingFlags(opts: { id: string; isPractitioner?: boolean; onlineBookingEnabled?: boolean; deletedAt?: string | null }) {
  assertOk(
    await admin
      .from('team_members')
      .update({
        ...(opts.isPractitioner !== undefined ? { is_practitioner: opts.isPractitioner } : {}),
        ...(opts.onlineBookingEnabled !== undefined ? { online_booking_enabled: opts.onlineBookingEnabled } : {}),
        ...(opts.deletedAt !== undefined ? { deleted_at: opts.deletedAt } : {}),
      })
      .eq('id', opts.id),
  )
  return { ok: true }
}

/**
 * Calls an RPC signed in as that patient -- the way the app does. The
 * service-role client would bypass exactly what is being tested: the booking
 * functions resolve the patient from auth.uid().
 */
async function callRpcAsPatient(opts: { email: string; password: string; fn: string; args?: Record<string, unknown> }) {
  const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: signInErr } = await client.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInErr) throw signInErr
  const { data, error } = await client.rpc(opts.fn, (opts.args ?? {}) as never)
  return { data: data ?? null, error: error?.message ?? null }
}

/** The team_messages bodies a signed-in staff member can read, through RLS. */
async function teamMessagesVisibleTo(opts: { email: string; password: string }) {
  const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: signInErr } = await client.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInErr) throw signInErr
  const { data, error } = await client.from('team_messages').select('body')
  if (error) throw error
  return (data ?? []).map((r) => r.body)
}

/** Rows of a table a signed-in user can read, through RLS -- to prove what a patient or a role cannot see. */
async function selectAsUser(opts: { email: string; password: string; table: string; select?: string }) {
  const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: signInErr } = await client.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInErr) throw signInErr
  const { data, error } = await client.from(opts.table).select(opts.select ?? '*')
  return { rows: data ?? [], error: error?.message ?? null }
}

/** Lets the clinic's patients cancel from the app and the portal (0162). */
async function setPatientCancel(opts: { accountId: string; enabled: boolean }) {
  assertOk(await admin.from('accounts').update({ patient_app_cancel_enabled: opts.enabled }).eq('id', opts.accountId))
  return { ok: true }
}

/** A signed-in user's access token, to call a server route as them. */
async function accessTokenFor(opts: { email: string; password: string }) {
  const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data, error } = await client.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (error) throw error
  return data.session!.access_token
}

/** Gives a second patient the run of someone else's bono -- a family sharing one. */
async function sharePackageWith(opts: { accountId: string; packagePurchaseId: string; patientId: string }) {
  const row = unwrap(
    await admin
      .from('package_purchase_shares')
      .insert({ account_id: opts.accountId, package_purchase_id: opts.packagePurchaseId, patient_id: opts.patientId })
      .select('id')
      .single(),
  )
  return row as { id: string }
}

// Reads back what "Log session" wrote, so the spec can assert the money side
// (invoice, payment, credit debit) and not just the on-screen counter.
async function packageSessionEffects(opts: { patientId: string; packagePurchaseId: string }) {
  const { patientId, packagePurchaseId } = opts
  const purchase = unwrap(await admin.from('package_purchases').select('sessions_used').eq('id', packagePurchaseId).single())
  // starts_at and used_at are here for the backdating case: a session logged
  // for an earlier day has to be filed under that day in BOTH records, and
  // the only way to tell that from a session logged today is to read them.
  const appointments = unwrap(await admin.from('appointments').select('id, status, practitioner_id, starts_at').eq('patient_id', patientId))
  const invoices = unwrap(await admin.from('invoices').select('id, status, total_cents, appointment_id').eq('patient_id', patientId))
  const credits = unwrap(await admin.from('account_credits').select('amount_cents, reason').eq('patient_id', patientId))
  const sessions = unwrap(
    await admin.from('package_sessions').select('amount_cents, appointment_id, package_purchase_id, used_at').eq('patient_id', patientId),
  )
  const invoiceIds = (invoices as { id: string }[]).map((i) => i.id)
  const payments = invoiceIds.length
    ? unwrap(await admin.from('payments').select('amount_cents, method, invoice_id').in('invoice_id', invoiceIds))
    : []
  // What the charge SAYS it is for, which is stored and ends up on a factura.
  const lineItems = invoiceIds.length
    ? unwrap(await admin.from('invoice_line_items').select('description, quantity, price_cents, service_id, package_purchase_id').in('invoice_id', invoiceIds))
    : []
  return { purchase, appointments, invoices, credits, payments, sessions, lineItems }
}

/**
 * Tries to write a SECOND bono session against an appointment that already
 * has one, the way a double click did before
 * package_sessions_one_per_appointment existed. Returns the database's
 * refusal rather than throwing, so a spec can assert on it.
 *
 * This is the half no UI test can reach: the screen stops offering the button
 * once a session is taken, so the only way to prove the rule actually holds --
 * for the mobile app, for a race, for whatever is written next -- is to
 * attempt the write directly.
 */
async function insertDuplicateSession(opts: { accountId: string; patientId: string; packagePurchaseId: string; appointmentId: string; amountCents: number }) {
  const { error } = await admin.from('package_sessions').insert({
    account_id: opts.accountId,
    patient_id: opts.patientId,
    package_purchase_id: opts.packagePurchaseId,
    appointment_id: opts.appointmentId,
    amount_cents: opts.amountCents,
    used_at: new Date().toISOString(),
  })
  return { rejected: !!error, message: error?.message ?? null }
}

/**
 * Draws one session of a bono against an appointment -- what the app does
 * when a visit is logged to a pack. It is the case an invoice-shaped read
 * of the data gets wrong: no invoice, no payment, no document, yet the visit
 * is paid for.
 */
async function usePackageSession(opts: {
  accountId: string
  patientId: string
  packagePurchaseId: string
  appointmentId: string
  amountCents: number
  externalReference?: string
}) {
  const row = unwrap(
    await admin
      .from('package_sessions')
      .insert({
        account_id: opts.accountId,
        patient_id: opts.patientId,
        package_purchase_id: opts.packagePurchaseId,
        appointment_id: opts.appointmentId,
        amount_cents: opts.amountCents,
        used_at: new Date().toISOString(),
        ...(opts.externalReference ? { external_reference: opts.externalReference } : {}),
      })
      .select('id')
      .single(),
  )
  // The pack's own counter is what the UI reads for "n of m left".
  const purchase = unwrap(await admin.from('package_purchases').select('sessions_used').eq('id', opts.packagePurchaseId).single())
  await admin
    .from('package_purchases')
    .update({ sessions_used: ((purchase as { sessions_used: number }).sessions_used ?? 0) + 1 })
    .eq('id', opts.packagePurchaseId)
  return row as { id: string }
}

/** A visit note against an appointment -- the only way a note can exist. */
async function addVisitNote(opts: { accountId: string; appointmentId: string; body: string }) {
  const row = unwrap(
    await admin
      .from('visit_notes')
      .insert({ account_id: opts.accountId, appointment_id: opts.appointmentId, body: opts.body })
      .select('id')
      .single(),
  )
  return row as { id: string }
}

/** Rows as the database holds them, for asserting what a page actually saved. */
async function selectRows(opts: { table: string; columns: string; match: Record<string, unknown> }) {
  const { data, error } = await (admin.from(opts.table as never) as any).select(opts.columns).match(opts.match)
  if (error) throw error
  return data as unknown[]
}

/** A US clinic with a number to text from, and one patient who has agreed to texts (or not). */
async function setSmsClinic(opts: { accountId: string; phoneNumber: string; status?: string; patientId?: string; consent?: boolean }) {
  unwrap(await admin.from('accounts').update({ region: 'us' } as never).eq('id', opts.accountId).select('id'))
  unwrap(await admin.from('sms_connections' as never).upsert({ account_id: opts.accountId, phone_number: opts.phoneNumber, status: opts.status ?? 'active' } as never).select('account_id'))
  if (opts.patientId) {
    unwrap(await admin.from('patients').update({ sms_consent_at: opts.consent === false ? null : new Date().toISOString(), sms_consent_source: opts.consent === false ? null : 'desk' } as never).eq('id', opts.patientId).select('id'))
  }
  return null
}

/** The number the next receipt gets, taken the way the app takes it. */
async function issueReceiptNumber(opts: { accountId: string }) {
  const { data, error } = await admin.rpc('next_invoice_number', { p_account_id: opts.accountId })
  if (error) throw error
  return data as string
}

/**
 * A profile photo on a patient, as PhotoUpload leaves it: an image in the
 * public patient-photos bucket under the account's folder, and its path on
 * the patient row. The posture fixture stands in for a face.
 */
async function setPatientPhoto(opts: { accountId: string; patientId: string }) {
  const { readFileSync } = await import('node:fs')
  const image = readFileSync('cypress/fixtures/posture-figure.png')
  const path = `${opts.accountId}/${opts.patientId}/${Date.now()}-photo.png`
  const { error } = await admin.storage.from('patient-photos').upload(path, image, { contentType: 'image/png', upsert: true })
  if (error) throw error
  assertOk(await admin.from('patients').update({ photo_storage_path: path }).eq('id', opts.patientId))
  return path
}

/**
 * The posture fixture (a 300 x 600 standing figure) stored at each path, so a
 * seeded posture_assessments row has photos the screens can show and the
 * reports can draw on.
 */
async function storePosturePhotos(opts: { paths: string[] }) {
  const { readFileSync } = await import('node:fs')
  const figure = readFileSync('cypress/fixtures/posture-figure.png')
  for (const path of opts.paths) {
    const { error } = await admin.storage.from('patient-files').upload(path, figure, { contentType: 'image/png', upsert: true })
    if (error) throw error
  }
  return null
}

/**
 * A patient file with real content in storage, as an upload leaves it.
 *
 * As an upload leaves it means visibility 'generic' (the column default):
 * staff-only, and invisible to the patient app's Documents screen. A file is
 * shared with the patient only by the web's Attachments tab setting it to
 * 'Custom' (visibility = 'custom'), which is all the "patients view own custom
 * patient_files" policy (0162) and /api/patient-files/signed-url look at --
 * there is no 'patient' value, and the check constraint refuses one. A spec
 * that expects the patient to see this file has to update visibility to
 * 'custom' itself; one that did not read a "missing" document as a bug.
 */
async function storePatientFile(opts: { accountId: string; patientId: string; fileName: string }) {
  const path = `${opts.accountId}/${opts.patientId}/${Date.now()}-${opts.fileName}`
  const { error: uploadError } = await admin.storage.from('patient-files').upload(path, Buffer.from('%PDF-1.4 test'), { contentType: 'application/pdf' })
  if (uploadError) throw uploadError
  const row = unwrap(
    await admin
      .from('patient_files')
      .insert({ account_id: opts.accountId, patient_id: opts.patientId, file_name: opts.fileName, file_type: 'application/pdf', size_bytes: 13, storage_path: path })
      .select('id')
      .single(),
  )
  return { id: (row as { id: string }).id, path }
}

/** Whether a patient file's content is still in storage. */
async function patientFileStored(opts: { path: string }) {
  const folder = opts.path.split('/').slice(0, -1).join('/')
  const name = opts.path.split('/').pop()!
  const { data } = await admin.storage.from('patient-files').list(folder, { search: name })
  return (data ?? []).some((o) => o.name === name)
}

/** Removing a patient file's content as a signed-in staff member. */
async function removePatientFileAsStaff(opts: { email: string; password: string; path: string }) {
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: signInErr } = await userClient.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInErr) throw signInErr
  const { data, error } = await userClient.storage.from('patient-files').remove([opts.path])
  return { removed: data?.length ?? 0, error: error ? error.message : null }
}

/**
 * A file the clinic uploaded. No object is stored -- only the row.
 * storagePath: null is a file an import left as a name only; compressed and
 * externalReference are what Settings > Files counts.
 */
async function createPatientFile(opts: {
  accountId: string
  patientId: string
  fileName: string
  fileType?: string
  sizeBytes?: number
  storagePath?: string | null
  compressed?: boolean
  externalReference?: string
}) {
  const row = unwrap(
    await admin
      .from('patient_files')
      .insert({
        account_id: opts.accountId,
        patient_id: opts.patientId,
        file_name: opts.fileName,
        file_type: opts.fileType ?? 'application/pdf',
        size_bytes: opts.sizeBytes ?? 1024,
        storage_path: opts.storagePath === null ? null : (opts.storagePath ?? `seed/${opts.patientId}/${opts.fileName}`),
        ...(opts.compressed ? { compressed_at: new Date().toISOString() } : {}),
        ...(opts.externalReference ? { external_reference: opts.externalReference } : {}),
      })
      .select('id')
      .single(),
  )
  return row as { id: string }
}

/** The clinical band's five free-text columns, none of which a spec could set. */
async function setPatientClinical(opts: {
  patientId: string
  chiefComplaint?: string
  diagnosis?: string
  redFlags?: string
  yellowFlags?: string
  goals?: string
}) {
  const patch: Record<string, string> = {}
  if (opts.chiefComplaint !== undefined) patch.chief_complaint = opts.chiefComplaint
  if (opts.diagnosis !== undefined) patch.diagnosis = opts.diagnosis
  if (opts.redFlags !== undefined) patch.red_flags = opts.redFlags
  if (opts.yellowFlags !== undefined) patch.yellow_flags = opts.yellowFlags
  if (opts.goals !== undefined) patch.goals = opts.goals
  const { error } = await admin.from('patients').update(patch).eq('id', opts.patientId)
  if (error) throw error
  return null
}

/** The patient row itself, for assertions the UI does not display. */
async function patientByName(opts: { accountId: string; firstName: string; lastName: string }) {
  const { data } = await admin
    .from('patients')
    .select('id, first_name, last_name, default_practitioner_id, date_of_birth')
    .eq('account_id', opts.accountId)
    .eq('first_name', opts.firstName)
    .eq('last_name', opts.lastName)
    .maybeSingle()
  return data ?? null
}

/** A message in the patient app's own channel, as the app writes one. */
async function createPatientAppMessage(opts: { accountId: string; patientId: string; direction: 'inbound' | 'outbound'; body: string; sentByAi?: boolean }) {
  return unwrap(
    await admin
      .from('patient_app_messages')
      .insert({ account_id: opts.accountId, patient_id: opts.patientId, direction: opts.direction, body: opts.body, sent_by_ai: opts.sentByAi === true })
      .select('id')
      .single(),
  )
}

// A reply the receptionist wrote without being asked (inbox_reply_drafts),
// as the drafting tick would leave it.
async function createStoredReplyDraft(opts: { accountId: string; patientId: string; body: string }) {
  unwrap(
    await admin
      .from('inbox_reply_drafts')
      .upsert({ account_id: opts.accountId, conversation_key: opts.patientId, body: opts.body, drafted_through_at: new Date().toISOString(), dismissed_at: null })
      .select('conversation_key')
      .single(),
  )
  return null
}

// A note the receptionist left in a conversation (receptionistSend.ts,
// noteInConversation): no author, worded as it words them. What the
// receptionist's Overview reads back.
async function createReceptionistNote(opts: { accountId: string; conversationKey: string; body: string; createdAt?: string }) {
  return unwrap(
    await admin
      .from('inbox_notes')
      .insert({ account_id: opts.accountId, conversation_key: opts.conversationKey, author_id: null, body: opts.body, mentions: [], ...(opts.createdAt ? { created_at: opts.createdAt } : {}) })
      .select('id')
      .single(),
  )
}

// The receptionist handed a patient's conversation to a person
// (patientReplyDraft.ts): the row that keeps it quiet there until someone
// from the clinic writes or clears it.
async function setPatientHandedOver(opts: { accountId: string; patientId: string; at?: string | null }) {
  const at = opts.at === null ? null : (opts.at ?? new Date().toISOString())
  unwrap(
    await admin
      .from('inbox_reply_drafts')
      .upsert({ account_id: opts.accountId, conversation_key: opts.patientId, body: '-', drafted_through_at: new Date().toISOString(), dismissed_at: new Date().toISOString(), handed_over_at: at })
      .select('conversation_key')
      .single(),
  )
  return null
}

async function patientHandedOverAt(opts: { patientId: string }) {
  const { data } = await admin.from('inbox_reply_drafts').select('handed_over_at').eq('conversation_key', opts.patientId).maybeSingle()
  return data?.handed_over_at ?? null
}

// A patient's conversation a person took off the receptionist ("Tomar el
// control", inbox_ai_pauses), in the name of the account's first member.
async function setPatientAiPaused(opts: { accountId: string; patientId: string }) {
  const { data: member } = await admin.from('team_members').select('id').eq('account_id', opts.accountId).is('deleted_at', null).order('created_at').limit(1).maybeSingle()
  unwrap(await (admin as any).from('inbox_ai_pauses').upsert({ account_id: opts.accountId, conversation_key: opts.patientId, paused_by: member?.id ?? null }).select('conversation_key').single())
  return null
}

/** Who paused the conversation (their team member id), or null when it is not paused. */
async function patientAiPausedBy(opts: { patientId: string }) {
  const { data } = await (admin as any).from('inbox_ai_pauses').select('paused_by').eq('conversation_key', opts.patientId).maybeSingle()
  return data ? (data.paused_by ?? 'nobody') : null
}

// The task the receptionist leaves in Mi día when it hands a conversation
// to a person (receptionistSend.ts, handoverTask), assigned to the account's
// first team member so the row satisfies staff_tasks_assigned.
async function createHandoverTask(opts: { accountId: string; title: string; leadId?: string; patientId?: string; done?: boolean }) {
  const { data: member } = await admin.from('team_members').select('id').eq('account_id', opts.accountId).is('deleted_at', null).order('created_at').limit(1).maybeSingle()
  return unwrap(
    await (admin as any)
      .from('staff_tasks')
      .insert({
        account_id: opts.accountId,
        team_member_id: member?.id ?? null,
        lead_id: opts.leadId ?? null,
        patient_id: opts.patientId ?? null,
        title: opts.title,
        due_at: new Date(Date.now() + 2 * 3600_000).toISOString(),
        done_at: opts.done ? new Date().toISOString() : null,
        receptionist_handover: true,
      })
      .select('id')
      .single(),
  )
}

async function storedReplyDraft(opts: { patientId: string }) {
  const { data } = await admin.from('inbox_reply_drafts').select('body, dismissed_at').eq('conversation_key', opts.patientId).maybeSingle()
  return data ?? null
}

// A receptionist-reply call still working on a conversation, as
// claim_receptionist_lease leaves it.
async function holdReceptionistLease(opts: { accountId: string; conversationKey: string }) {
  unwrap(
    await (admin as any)
      .from('receptionist_reply_leases')
      .upsert({ account_id: opts.accountId, conversation_key: opts.conversationKey, leased_until: new Date(Date.now() + 90_000).toISOString() })
      .select('conversation_key')
      .single(),
  )
  return null
}

async function receptionistLease(opts: { conversationKey: string }) {
  const { data } = await (admin as any).from('receptionist_reply_leases').select('leased_until').eq('conversation_key', opts.conversationKey).maybeSingle()
  return data ?? null
}

async function createWhatsappMessage(opts: {
  accountId: string
  patientId?: string
  phoneNumber?: string
  direction: 'inbound' | 'outbound'
  bodyPreview?: string
  /** Delivery state. Defaults to what the direction implies; set it to
   *  exercise the thread's sent / delivered / read / failed treatments. */
  status?: string
  errorMessage?: string
  errorCode?: string
  templateName?: string
  /** ISO timestamp, so a thread can be seeded in a deliberate order. */
  createdAt?: string
  /** 'instagram' with an externalContactId for a DM; WhatsApp otherwise. */
  channel?: string
  externalContactId?: string
  /** Meta's message id, so a spec can send status callbacks about it. */
  wamid?: string
  /** A lead's message, stored the way the webhook attributes one. */
  leadId?: string
  /** Written by the AI receptionist. */
  sentByAi?: boolean
  /** What an automatic message was for: 'recall', 'reminder', 'confirmation'. */
  purpose?: string
  /** The visit it is about. */
  appointmentId?: string
  /** 'business_app': typed on the clinic's phone (a Coexistence echo); 'history': imported. */
  origin?: string
}) {
  const { accountId, patientId, phoneNumber, direction, bodyPreview } = opts
  const row = unwrap(
    await admin
      .from('whatsapp_messages')
      .insert({
        account_id: accountId,
        patient_id: patientId ?? null,
        phone_number: phoneNumber ?? null,
        direction,
        status: opts.status ?? (direction === 'inbound' ? 'received' : 'sent'),
        body_preview: bodyPreview ?? 'Test message',
        ...(opts.errorMessage ? { error_message: opts.errorMessage } : {}),
        ...(opts.errorCode ? { error_code: opts.errorCode } : {}),
        ...(opts.templateName ? { template_name: opts.templateName } : {}),
        ...(opts.createdAt ? { created_at: opts.createdAt } : {}),
        ...(opts.channel ? { channel: opts.channel } : {}),
        ...(opts.externalContactId ? { external_contact_id: opts.externalContactId } : {}),
        ...(opts.wamid ? { wamid: opts.wamid } : {}),
        ...(opts.leadId ? { lead_id: opts.leadId } : {}),
        ...(opts.sentByAi ? { sent_by_ai: true } : {}),
        ...(opts.purpose ? { purpose: opts.purpose } : {}),
        ...(opts.appointmentId ? { appointment_id: opts.appointmentId } : {}),
        ...(opts.origin ? { origin: opts.origin } : {}),
      })
      .select('id, channel')
      .single(),
  )
  return row as { id: string; channel: string }
}

// Sets up the exact shape a Meta reply webhook arrives into: an account
// reachable by phone_number_id, a patient whose contact number matches the
// sender, a booked appointment, and the outbound reminder that anchors a
// reply to it. Returns the appointment so a spec can assert what the reply
// did to its confirmation_status.
async function seedWhatsappReplyScenario(opts: {
  accountId: string
  clinicId: string
  patientId: string
  phoneNumberId: string
  phone: string
  confirmationStatus?: 'pending' | 'confirmed' | 'reschedule_requested' | null
}) {
  const { accountId, clinicId, patientId, phoneNumberId, phone, confirmationStatus } = opts

  unwrap(await admin.from('accounts').update({ whatsapp_phone_number_id: phoneNumberId }).eq('id', accountId).select('id').single())

  unwrap(
    await admin
      .from('patient_contact_numbers')
      .insert({ account_id: accountId, patient_id: patientId, country_code: 'ES', number: phone, is_whatsapp: true })
      .select('id')
      .single(),
  )

  const startsAt = new Date(Date.now() + 24 * 60 * 60 * 1000)
  const endsAt = new Date(startsAt.getTime() + 30 * 60 * 1000)
  const appointment = unwrap(
    await admin
      .from('appointments')
      .insert({
        account_id: accountId,
        clinic_id: clinicId,
        patient_id: patientId,
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        status: 'booked',
        confirmation_status: confirmationStatus ?? null,
      })
      .select('id')
      .single(),
  )

  // The anchor: resolveRepliedAppointment follows the most recent outbound
  // message carrying an appointment_id, which is what a reminder looks like.
  unwrap(
    await admin
      .from('whatsapp_messages')
      .insert({
        account_id: accountId,
        patient_id: patientId,
        appointment_id: (appointment as { id: string }).id,
        phone_number: phone,
        direction: 'outbound',
        purpose: 'confirmation',
        status: 'delivered',
      })
      .select('id')
      .single(),
  )

  return appointment as { id: string }
}

/** A team member's push/digest preferences row, or null when they never saved one. */
async function staffPushPreferences(opts: { teamMemberId: string }) {
  const { data } = await admin.from('staff_push_preferences').select('*').eq('team_member_id', opts.teamMemberId).maybeSingle()
  return data ?? null
}

/** A contact_log row, as Recalls writes one ("called", "sent_whatsapp"). */
async function logContact(opts: { accountId: string; patientId: string; action?: string; createdAt?: string }) {
  assertOk(
    await admin.from('contact_log').insert({
      account_id: opts.accountId,
      patient_id: opts.patientId,
      action: opts.action ?? 'sent_whatsapp',
      ...(opts.createdAt ? { created_at: opts.createdAt } : {}),
    }),
  )
  return { ok: true }
}

// Proof that the webhook actually reached this account and processed the
// message -- every inbound message is stored before any intent is applied.
// A test asserting a status STAYED put passes just as happily when the
// endpoint silently no-opped, so the negative cases check this too.
/** One more number on a patient, as the patient form adds a second phone. */
async function addPatientContactNumber(opts: { accountId: string; patientId: string; number: string; countryCode?: string; isWhatsapp?: boolean }) {
  assertOk(
    await admin.from('patient_contact_numbers').insert({
      account_id: opts.accountId,
      patient_id: opts.patientId,
      number: opts.number,
      country_code: opts.countryCode ?? 'ES',
      is_whatsapp: opts.isWhatsapp ?? false,
    }),
  )
  return { ok: true }
}

/** A patient's numbers, as stored: local part and country. */
async function patientContactNumbers(opts: { patientId: string }) {
  const rows = unwrap(await admin.from('patient_contact_numbers').select('number, country_code, is_whatsapp').eq('patient_id', opts.patientId).order('created_at'))
  return rows as { number: string; country_code: string; is_whatsapp: boolean }[]
}

async function inboundMessages(opts: { patientId: string }) {
  const rows = unwrap(
    await admin.from('whatsapp_messages').select('id, body_preview').eq('patient_id', opts.patientId).eq('direction', 'inbound'),
  )
  return rows as { id: string; body_preview: string | null }[]
}

// Stores an app secret for the signature path, and mints an api_token for the
// forwarder path, so a spec can exercise both ways a webhook proves itself.
async function setWhatsappAppSecret(opts: { accountId: string; appSecret: string }) {
  unwrap(
    await admin
      .from('whatsapp_app_secrets')
      .upsert({ account_id: opts.accountId, app_secret: opts.appSecret }, { onConflict: 'account_id' })
      .select('account_id')
      .single(),
  )
  return { configured: true }
}

async function createApiToken(opts: { accountId: string; scopes: string[]; expiresAt?: string; /** The team member who made it, as Settings records it. */ createdBy?: string }) {
  // Same hash the server re-derives on every request (sha256 of the raw
  // token), so the spec can hold the raw value and the database only the hash.
  const raw = `qf_live_${randomUUID().replace(/-/g, '')}`
  const tokenHash = createHash('sha256').update(raw).digest('hex')
  const row = unwrap(
    await admin
      .from('api_tokens')
      .insert({
        account_id: opts.accountId,
        name: 'cypress',
        token_hash: tokenHash,
        // Shown in the developer portal so a token is recognisable without
        // storing it; not null, so the insert needs it.
        token_prefix: raw.slice(0, 16),
        scopes: opts.scopes,
        ...(opts.expiresAt ? { expires_at: opts.expiresAt } : {}),
        ...(opts.createdBy ? { created_by: opts.createdBy } : {}),
      })
      .select('id')
      .single(),
  )
  return { id: (row as { id: string }).id, token: raw }
}

// Meta's signature over the exact bytes a spec is about to send. Done here in
// Node rather than in the browser so the spec can post a pre-serialised string
// and know the digest covers precisely those bytes.
/** A stored WhatsApp token, so a spec can drive the endpoints that need one. */
async function setAccountWhatsappToken(opts: { accountId: string; token: string }) {
  unwrap(await admin.from('accounts').update({ whatsapp_access_token: opts.token }).eq('id', opts.accountId).select('id').single())
  return { stored: true }
}

/** Puts an account in the state a finished Embedded Signup leaves it in. */
async function setWhatsappBusinessAccount(opts: { accountId: string; businessAccountId: string; phoneNumberId?: string }) {
  unwrap(
    await admin
      .from('accounts')
      .update({ whatsapp_business_account_id: opts.businessAccountId, whatsapp_phone_number_id: opts.phoneNumberId ?? `pnid-${Date.now()}-${Math.floor(Math.random() * 1e9)}` })
      .eq('id', opts.accountId)
      .select('id')
      .single(),
  )
  return { connected: true }
}

/**
 * The WhatsApp connection fields on an account, for asserting that a refused
 * connect attempt wrote nothing. Read with the service role deliberately: a
 * spec checking "no token was stored" must not be satisfied merely because
 * RLS hid one that IS there.
 */
async function accountWhatsappConnection(opts: { accountId: string }) {
  const { data } = await admin
    .from('accounts')
    .select('whatsapp_access_token, whatsapp_business_account_id, whatsapp_phone_number_id')
    .eq('id', opts.accountId)
    .maybeSingle()
  if (!data) return null
  // The token is a secret now; the column is only the fallback.
  const { data: secret } = await admin.from('account_secrets').select('value').eq('account_id', opts.accountId).eq('name', 'whatsapp_access_token').maybeSingle()
  return { ...data, whatsapp_access_token: secret?.value ?? data.whatsapp_access_token }
}

/** What a staff member can read of the messaging tokens, straight from accounts. */
async function messagingTokenColumnsOf(opts: { accountId: string }) {
  const { data } = await admin.from('accounts').select('whatsapp_access_token, instagram_access_token, meta_ads_access_token').eq('id', opts.accountId).single()
  return data
}

// Stores a secret the way the server does, so a spec can then try to read it
// back the way a staff member would.
async function setAccountSecret(opts: { accountId: string; name: string; value: string }) {
  unwrap(
    await admin
      .from('account_secrets')
      .upsert({ account_id: opts.accountId, name: opts.name, value: opts.value }, { onConflict: 'account_id,name' })
      .select('account_id')
      .single(),
  )
  return { stored: true }
}

/** One stored secret's value, or null: what a connect endpoint actually kept. */
async function accountSecretOf(opts: { accountId: string; name: string }) {
  const { data } = await admin.from('account_secrets').select('value').eq('account_id', opts.accountId).eq('name', opts.name).maybeSingle()
  return (data as { value: string } | null)?.value ?? null
}

// What a signed-in staff member can actually read, using the same anon key and
// session the browser holds. This is the real attack rather than a proxy for
// it: `accounts` RLS is row-level, so before this change the same call
// returned the clinic's live Stripe secret key to any member of any role.
async function readAsStaff(opts: { email: string; password: string; table: string; columns?: string }) {
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: signInErr } = await userClient.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInErr) throw signInErr

  const { data, error } = await userClient.from(opts.table as never).select(opts.columns ?? '*')
  return { rows: (data as unknown[] | null)?.length ?? 0, error: error ? error.message : null }
}

/**
 * Rows a signed-in staff member gets back from a table or view, with the
 * browser's own key -- optionally narrowed to some ids, so a spec can ask
 * "which of these two patients' rows can this person see" without the rest of
 * a shared database getting in the way.
 */
async function selectAsStaff(opts: { email: string; password: string; table: string; columns?: string; inColumn?: string; inValues?: string[] }) {
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: signInErr } = await userClient.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInErr) throw signInErr
  let query = (userClient.from(opts.table as never) as any).select(opts.columns ?? '*')
  if (opts.inColumn) query = query.in(opts.inColumn, opts.inValues ?? [])
  const { data, error } = await query
  return { rows: (data as unknown[] | null) ?? [], error: error ? error.message : null }
}

/** An RPC as a signed-in staff member, with the browser's own key. */
async function rpcAsStaff(opts: { email: string; password: string; fn: string; args?: Record<string, unknown> }) {
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: signInErr } = await userClient.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInErr) throw signInErr
  const { data, error } = await (userClient.rpc as any)(opts.fn, opts.args ?? {})
  return { data: data ?? null, error: error ? error.message : null }
}

/**
 * An update as a signed-in staff member, with the browser's own key: what the
 * database says to a change made straight through PostgREST. Returns the
 * error rather than throwing, so a spec can assert on a refusal.
 */
async function updateAsStaff(opts: { email: string; password: string; table: string; values: Record<string, unknown>; match: Record<string, unknown> }) {
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: signInErr } = await userClient.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInErr) throw signInErr
  const { error } = await (userClient.from(opts.table as never) as any).update(opts.values).match(opts.match)
  return { error: error ? error.message : null, code: error?.code ?? null, details: error?.details ?? null }
}

/** Inserts with the service role, returning the error instead of throwing on it. */
async function tryInsertRows(opts: { table: string; rows: Record<string, unknown>[] }) {
  const { error } = await (admin.from(opts.table as never) as any).insert(opts.rows)
  return { error: error ? error.message : null }
}

/** A signed URL for a private object, as a signed-in user: null when their storage policies refuse it. */
async function storageSignAsUser(opts: { email: string; password: string; bucket: string; path: string }) {
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: signInErr } = await userClient.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInErr) throw signInErr
  const { data } = await userClient.storage.from(opts.bucket).createSignedUrl(opts.path, 60)
  return { url: data?.signedUrl ?? null }
}

/** Whether an object exists in a bucket, with the service role. */
async function storageObjectExists(opts: { bucket: string; path: string }) {
  const slash = opts.path.lastIndexOf('/')
  const { data } = await admin.storage.from(opts.bucket).list(opts.path.slice(0, slash), { search: opts.path.slice(slash + 1) })
  return (data ?? []).some((o) => o.name === opts.path.slice(slash + 1))
}

/** Seeds rows into any table with the service role, returning them. */
async function insertRows(opts: { table: string; rows: Record<string, unknown>[] }) {
  return unwrap(await (admin.from(opts.table as never) as any).insert(opts.rows).select('*')) as Record<string, unknown>[]
}

/** Sets columns on the rows matching `match`, with the service role. */
async function updateRows(opts: { table: string; values: Record<string, unknown>; match: Record<string, unknown> }) {
  assertOk(await (admin.from(opts.table as never) as any).update(opts.values).match(opts.match))
  return null
}

async function deleteRows(opts: { table: string; match: Record<string, unknown> }) {
  assertOk(await (admin.from(opts.table as never) as any).delete().match(opts.match))
  return null
}

/**
 * Any insert or update on a settings table, as a signed-in staff member with
 * the browser's own key -- what the policy allows, whatever the page shows.
 * Returns how many rows the database actually changed: an update RLS refuses
 * is not an error, it just changes nothing.
 */
async function settingsWriteAsStaff(opts: {
  email: string
  password: string
  table: string
  op: 'insert' | 'update' | 'delete'
  values?: Record<string, unknown>
  match?: Record<string, unknown>
}) {
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: signInErr } = await userClient.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInErr) throw signInErr
  const table = userClient.from(opts.table as never) as any
  const query =
    opts.op === 'insert' ? table.insert(opts.values) : opts.op === 'update' ? table.update(opts.values).match(opts.match ?? {}) : table.delete().match(opts.match ?? {})
  const { data, error } = await query.select('*')
  return { changed: (data as unknown[] | null)?.length ?? 0, error: error ? error.message : null }
}

/**
 * A write the database should refuse, made as a signed-in staff member with
 * the browser's own key -- so what is tested is the policy or trigger, not
 * whether the button happened to be hidden.
 */
async function writeAsStaff(opts: {
  email: string
  password: string
  op: 'deleteAppointment' | 'softDeleteAppointment' | 'setPatientTags' | 'insertPackagePurchase' | 'insertPayment' | 'setPaymentMethod' | 'setPaymentAmount' | 'setPaymentPaidAt' | 'changePaymentDate'
  appointmentId?: string
  patientId?: string
  tags?: string[]
  purchase?: Record<string, unknown>
  payment?: Record<string, unknown>
  paymentId?: string
  method?: string
  amountCents?: number
  /** setPaymentPaidAt: an ISO timestamp. changePaymentDate: a day, 'YYYY-MM-DD'. */
  paidAt?: string
}) {
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: signInErr } = await userClient.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInErr) throw signInErr
  let result: { data: unknown[] | null; error: { message: string } | null }
  if (opts.op === 'deleteAppointment') {
    result = await userClient.from('appointments').delete().eq('id', opts.appointmentId!).select('id')
  } else if (opts.op === 'softDeleteAppointment') {
    result = await userClient.from('appointments').update({ deleted_at: new Date().toISOString() }).eq('id', opts.appointmentId!).select('id')
  } else if (opts.op === 'setPatientTags') {
    result = await userClient.from('patients').update({ tags: opts.tags ?? [] }).eq('id', opts.patientId!).select('id')
  } else if (opts.op === 'insertPayment') {
    result = await userClient.from('payments').insert(opts.payment as never).select('id')
  } else if (opts.op === 'setPaymentMethod') {
    result = await userClient.from('payments').update({ method: opts.method! }).eq('id', opts.paymentId!).select('id')
  } else if (opts.op === 'setPaymentAmount') {
    result = await userClient.from('payments').update({ amount_cents: opts.amountCents! }).eq('id', opts.paymentId!).select('id')
  } else if (opts.op === 'setPaymentPaidAt') {
    result = await userClient.from('payments').update({ paid_at: opts.paidAt! }).eq('id', opts.paymentId!).select('id')
  } else if (opts.op === 'changePaymentDate') {
    const { data, error } = await userClient.rpc('change_payment_date' as never, { p_payment_id: opts.paymentId!, p_paid_on: opts.paidAt! } as never)
    result = { data: data ? [data] : null, error }
  } else {
    result = await userClient.from('package_purchases').insert(opts.purchase as never).select('id')
  }
  return { rows: result.data?.length ?? 0, error: result.error ? result.error.message : null }
}

/** What audit_logs holds about one entity, oldest first. */
async function auditLogFor(opts: { entityId: string }) {
  return unwrap(
    await admin.from('audit_logs').select('entity_type, action, summary, team_member_id, actor, changes').eq('entity_id', opts.entityId).order('created_at'),
  ) as { entity_type: string; action: string; summary: string; team_member_id: string | null; actor: string | null; changes: Record<string, { from: unknown; to: unknown }> | null }[]
}

/** A role by its stored name, or null -- rolePermissions throws when it is gone. */
async function roleByName(opts: { accountId: string; name: string }) {
  const { data } = await admin.from('account_roles').select('id, name, description, is_system, permissions').eq('account_id', opts.accountId).eq('name', opts.name).maybeSingle()
  return data ?? null
}

/** Whose role a team member, or an invite, currently points at. */
async function roleIdsOf(opts: { teamMemberIds?: string[]; inviteTokens?: string[] }) {
  const members = opts.teamMemberIds?.length ? unwrap(await admin.from('team_members').select('id, role_id, role').in('id', opts.teamMemberIds)) : []
  const invites = opts.inviteTokens?.length ? unwrap(await admin.from('account_invites').select('token, role_id, role').in('token', opts.inviteTokens)) : []
  return { members, invites } as { members: { id: string; role_id: string | null; role: string }[]; invites: { token: string; role_id: string | null; role: string }[] }
}

async function packagePurchasesFor(opts: { patientId: string }) {
  return unwrap(await admin.from('package_purchases').select('id, package_name, created_by').eq('patient_id', opts.patientId)) as { id: string; package_name: string; created_by: string | null }[]
}

async function setPatientTags(opts: { patientId: string; tags: string[] }) {
  assertOk(await admin.from('patients').update({ tags: opts.tags }).eq('id', opts.patientId))
  return { tags: opts.tags }
}

async function patientTags(opts: { patientId: string }) {
  const row = unwrap(await admin.from('patients').select('tags').eq('id', opts.patientId).single()) as { tags: string[] }
  return row.tags ?? []
}

async function createMembershipTemplate(opts: { accountId: string; name: string; priceCents?: number }) {
  return unwrap(await admin.from('memberships').insert({ account_id: opts.accountId, name: opts.name, price_cents: opts.priceCents ?? 5000 }).select('id').single()) as { id: string }
}

async function createReferralSource(opts: { accountId: string; name: string; status?: 'active' | 'inactive' }) {
  return unwrap(await admin.from('referral_sources').insert({ account_id: opts.accountId, name: opts.name, status: opts.status ?? 'active' }).select('id').single()) as { id: string }
}

async function membershipTemplatesFor(opts: { accountId: string }) {
  return unwrap(await admin.from('memberships').select('name, price_cents, billing_interval, billing_interval_count').eq('account_id', opts.accountId).order('name')) as {
    name: string
    price_cents: number
    billing_interval: string
    billing_interval_count: number
  }[]
}

async function clearWhatsappAppSecret(opts: { accountId: string }) {
  assertOk(await admin.from('whatsapp_app_secrets').delete().eq('account_id', opts.accountId))
  return { configured: false }
}

async function signWhatsappBody(opts: { body: string; appSecret: string }) {
  return { signature: `sha256=${createHmac('sha256', opts.appSecret).update(Buffer.from(opts.body, 'utf8')).digest('hex')}` }
}

async function appointmentById(opts: { appointmentId: string }) {
  const row = unwrap(
    await admin.from('appointments').select('id, status, confirmation_status, rescheduled, starts_at, ends_at, room_id, checked_in_at, practitioner_id, deleted_at, note').eq('id', opts.appointmentId).single(),
  )
  return row as { id: string; status: string; confirmation_status: string | null; rescheduled: boolean; starts_at: string; ends_at: string; room_id: string | null; checked_in_at: string | null; practitioner_id: string | null; deleted_at: string | null; note: string | null }
}

/**
 * Books an appointment straight into the table, skipping the UI entirely.
 * `practitionerId` is deliberately optional: an appointment with none at all
 * is a state the product really produces -- a PracticeHub import whose
 * "Practitioner" column matched no team member, or a public-API booking that
 * omitted one -- and there is no way to seed it through the calendar's own
 * form now that the form adopts the open tab's practitioner.
 */
async function createAppointment(opts: {
  accountId: string
  clinicId: string
  patientId: string
  startsAt: string
  durationMinutes?: number
  practitionerId?: string | null
  status?: string
  /** Arrived and with the practitioner, but not checked out yet. */
  checkedIn?: boolean
  // The columns the calendar reads a visit's stage from
  // (utils/appointmentStage). Each is written as given, so a spec can put a
  // visit at any point of the flow without clicking through it.
  confirmationStatus?: string | null
  source?: string
  /** Backdated creation, for the crons that look at how long ago a booking was made. */
  createdAt?: string
  checkedInAt?: string | null
  flowWithPractitionerAt?: string | null
  flowCheckoutAt?: string | null
  /** When it was processed (appointments.completed_at), as the database stamps it on closing. */
  completedAt?: string | null
  appointmentTypeId?: string | null
  roomId?: string | null
  confirmationSentAt?: string | null
  reminderSentAt?: string | null
  /** Soft-deleted, as the panel's Delete leaves it. */
  deletedAt?: string | null
  /** Moved at some point, as a drag or the public API leaves it. */
  rescheduled?: boolean
  /** The practitioner as an importer leaves it: a name, with no team member behind it. */
  practitionerName?: string | null
}) {
  const startsAt = new Date(opts.startsAt)
  const endsAt = new Date(startsAt.getTime() + (opts.durationMinutes ?? 30) * 60000)
  const appointment = unwrap(
    await admin
      .from('appointments')
      .insert({
        account_id: opts.accountId,
        clinic_id: opts.clinicId,
        patient_id: opts.patientId,
        practitioner_id: opts.practitionerId ?? null,
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        status: opts.status ?? 'booked',
        ...(opts.checkedIn ? { checked_in_at: startsAt.toISOString() } : {}),
        ...(opts.confirmationStatus !== undefined ? { confirmation_status: opts.confirmationStatus } : {}),
        ...(opts.source ? { source: opts.source } : {}),
        ...(opts.rescheduled ? { rescheduled: true } : {}),
        ...(opts.createdAt ? { created_at: opts.createdAt } : {}),
        ...(opts.checkedInAt !== undefined ? { checked_in_at: opts.checkedInAt } : {}),
        ...(opts.flowWithPractitionerAt !== undefined ? { flow_with_practitioner_at: opts.flowWithPractitionerAt } : {}),
        ...(opts.flowCheckoutAt !== undefined ? { flow_checkout_at: opts.flowCheckoutAt } : {}),
        ...(opts.completedAt !== undefined ? { completed_at: opts.completedAt } : {}),
        ...(opts.appointmentTypeId !== undefined ? { appointment_type_id: opts.appointmentTypeId } : {}),
        ...(opts.roomId !== undefined ? { room_id: opts.roomId } : {}),
        ...(opts.confirmationSentAt !== undefined ? { confirmation_sent_at: opts.confirmationSentAt } : {}),
        ...(opts.reminderSentAt !== undefined ? { reminder_sent_at: opts.reminderSentAt } : {}),
        ...(opts.deletedAt !== undefined ? { deleted_at: opts.deletedAt } : {}),
        ...(opts.practitionerName !== undefined ? { practitioner_name: opts.practitionerName } : {}),
      })
      .select('id, practitioner_id')
      .single(),
  )
  return appointment as { id: string; practitioner_id: string | null }
}

/** Seeds a lead, optionally with timeline entries and attribution. */
async function createLead(opts: {
  accountId: string
  fullName: string
  stage?: string
  channel?: string
  source?: string
  phone?: string
  email?: string
  estimatedValueCents?: number | null
  aiHandling?: boolean
  reference?: string
  /** Backdates stage_changed_at, so "time in stage" can be asserted. */
  stageChangedAt?: string
  /** Backdates created_at, for the dashboard's stale-lead and cohort maths. */
  createdAt?: string
  /** Backdates converted_at, for counting conversions by the month they happened. */
  convertedAt?: string
  events?: { kind: string; title: string; detail?: string; body?: unknown; occurredAt?: string }[]
  attribution?: { campaign?: string; ad?: string; audience?: string; firstTouch?: string; lastTouch?: string; costCents?: number }
}) {
  const lead = unwrap(
    await admin
      .from('leads')
      .insert({
        account_id: opts.accountId,
        reference: opts.reference ?? `LEAD-TEST-${randomUUID().slice(0, 8)}`,
        full_name: opts.fullName,
        phone: opts.phone ?? null,
        email: opts.email ?? null,
        stage: opts.stage ?? 'new',
        channel: opts.channel ?? 'whatsapp',
        source: opts.source ?? null,
        estimated_value_cents: opts.estimatedValueCents === undefined ? 100500 : opts.estimatedValueCents,
        ai_handling: opts.aiHandling ?? false,
      })
      .select('id, reference')
      .single(),
  )

  // Set after insert rather than in it: the leads_touch_updated_at trigger
  // only fires on UPDATE, so an insert cannot be backdated through it, and a
  // backdated stage_changed_at is what makes "2 d in stage" testable.
  if (opts.stageChangedAt || opts.createdAt || opts.convertedAt) {
    assertOk(
      await admin
        .from('leads')
        .update({
          ...(opts.stageChangedAt ? { stage_changed_at: opts.stageChangedAt } : {}),
          ...(opts.createdAt ? { created_at: opts.createdAt } : {}),
          ...(opts.convertedAt ? { converted_at: opts.convertedAt } : {}),
        })
        .eq('id', lead.id),
    )
  }

  for (const event of opts.events ?? []) {
    assertOk(
      await admin.from('lead_events').insert({
        account_id: opts.accountId,
        lead_id: lead.id,
        kind: event.kind,
        title: event.title,
        detail: event.detail ?? null,
        body: (event.body ?? null) as never,
        occurred_at: event.occurredAt ?? new Date().toISOString(),
      }),
    )
  }

  if (opts.attribution) {
    assertOk(
      await admin.from('lead_attribution').insert({
        account_id: opts.accountId,
        lead_id: lead.id,
        campaign: opts.attribution.campaign ?? null,
        ad: opts.attribution.ad ?? null,
        audience: opts.attribution.audience ?? null,
        first_touch: opts.attribution.firstTouch ?? null,
        last_touch: opts.attribution.lastTouch ?? null,
        cost_cents: opts.attribution.costCents ?? null,
      }),
    )
  }

  return lead as { id: string; reference: string }
}

/** Reads a lead back, for asserting a PATCH actually persisted. */
async function leadById(opts: { id: string }) {
  const { data } = await admin.from('leads').select('*').eq('id', opts.id).maybeSingle()
  return data
}

/**
 * Every lead on an account, deleted or not, for asserting a refused request
 * wrote nothing -- a count, because a refused lead has no id to look up.
 */
async function leadCount(opts: { accountId: string }) {
  const { count } = await admin.from('leads').select('id', { count: 'exact', head: true }).eq('account_id', opts.accountId)
  return count ?? 0
}

/** The timeline the API wrote, for asserting a stage change was recorded. */
async function leadEvents(opts: { leadId: string }) {
  const { data } = await admin.from('lead_events').select('*').eq('lead_id', opts.leadId).order('occurred_at')
  return data ?? []
}

/** A patient plus the contact-number rows that drive has_phone. */
async function patientWithContacts(opts: { id: string }) {
  const { data: patient } = await admin
    .from('patients')
    .select('id, first_name, last_name, email, referral_source, has_phone, clinic_id')
    .eq('id', opts.id)
    .maybeSingle()
  const { data: numbers } = await admin.from('patient_contact_numbers').select('number, is_whatsapp').eq('patient_id', opts.id)
  return { patient, numbers: numbers ?? [] }
}

/** How many patients this account has, for asserting nothing was duplicated. */
async function patientCount(opts: { accountId: string }) {
  const { count } = await admin.from('patients').select('id', { count: 'exact', head: true }).eq('account_id', opts.accountId)
  return count ?? 0
}

/** A WhatsApp message attached to a lead's thread. */
async function createLeadMessage(opts: {
  accountId: string
  leadId: string
  direction: 'inbound' | 'outbound'
  body: string
  createdAt?: string
  status?: string
  /** A template send: Meta returns no text, only the template's name. */
  templateName?: string
  /** A file with no text, as a photo or voice note arrives. */
  mediaType?: string
  /** Sent by the AI receptionist on its own. */
  sentByAi?: boolean
}) {
  const row = unwrap(
    await admin
      .from('whatsapp_messages')
      .insert({
        account_id: opts.accountId,
        lead_id: opts.leadId,
        sent_by_ai: opts.sentByAi === true,
        direction: opts.direction,
        body_preview: opts.body,
        status: opts.status ?? (opts.direction === 'inbound' ? 'received' : 'sent'),
        channel: 'whatsapp',
        ...(opts.templateName ? { template_name: opts.templateName } : {}),
        ...(opts.mediaType ? { media_type: opts.mediaType } : {}),
      })
      .select('id')
      .single(),
  )
  // created_at has a default, so backdating needs a second statement --
  // which is what makes the 24h window testable.
  if (opts.createdAt) {
    assertOk(await admin.from('whatsapp_messages').update({ created_at: opts.createdAt }).eq('id', row.id))
  }
  return row as { id: string }
}

/** Reads a lead's AI state back, for asserting a take-over persisted. */
async function leadAiState(opts: { id: string }) {
  const { data } = await admin.from('leads').select('ai_state, ai_handling, ai_taken_over_by').eq('id', opts.id).maybeSingle()
  return data
}

/** Adds or removes the Growth add-on, which every Growth route now checks. */
async function setGrowthAddon(opts: { accountId: string; enabled: boolean }) {
  assertOk(await admin.from('subscriptions').update({ growth_addon: opts.enabled }).eq('account_id', opts.accountId))
  return { ok: true }
}

/** Writes `count` receptionist replies, as if it had written them -- now, or at `createdAt`. */
async function seedReceptionistReplies(opts: { accountId: string; count: number; createdAt?: string }) {
  const rows = Array.from({ length: opts.count }, (_, i) => ({ account_id: opts.accountId, conversation_key: `seed:${i}`, delivery: 'draft', ...(opts.createdAt ? { created_at: opts.createdAt } : {}) }))
  for (let i = 0; i < rows.length; i += 500) assertOk(await admin.from('receptionist_replies').insert(rows.slice(i, i + 500)))
  return { ok: true }
}

/** Adds or removes the AI receptionist bought on its own (hasReceptionist). */
async function setReceptionistAddon(opts: { accountId: string; enabled: boolean }) {
  assertOk(await admin.from('subscriptions').update({ receptionist_addon: opts.enabled }).eq('account_id', opts.accountId))
  return { ok: true }
}

/**
 * Puts an account on a plan and billing interval.
 *
 * Needed because two things now depend on the plan rather than on a flag:
 * Clinic includes Growth (utils/growthPlans.ts), and an annual subscription's
 * next charge is twelve months at once.
 */
async function setSubscriptionPlan(opts: { accountId: string; planId: string; interval?: 'monthly' | 'annual' }) {
  assertOk(
    await admin
      .from('subscriptions')
      .update({ plan_id: opts.planId, ...(opts.interval ? { billing_interval: opts.interval } : {}) })
      .eq('account_id', opts.accountId),
  )
  return { ok: true }
}

/** Sets a lead's ai_state directly, to stand in for a person taking over. */
async function setLeadAiState(opts: { id: string; aiState: string }) {
  assertOk(await admin.from('leads').update({ ai_state: opts.aiState }).eq('id', opts.id))
  return { ok: true }
}

/** Points an account at a WhatsApp number, which is how the webhook finds it. */
async function setWhatsappPhoneNumberId(opts: { accountId: string; phoneNumberId: string }) {
  assertOk(await admin.from('accounts').update({ whatsapp_phone_number_id: opts.phoneNumberId }).eq('id', opts.accountId))
  return { ok: true }
}

/** The lead an Instagram sender became, for asserting it was created once. */
async function leadsByExternalId(opts: { accountId: string; externalSource: string }) {
  const { data } = await admin
    .from('leads')
    .select('id, full_name, channel, source, stage, external_id, external_source, phone, marketing_consent_at')
    .eq('account_id', opts.accountId)
    .eq('external_source', opts.externalSource)
    .is('deleted_at', null)
  return data ?? []
}

/**
 * A Facebook Page connected for lead ads, as /api/meta/lead-pages/connect
 * leaves it -- without going through Meta's dialog, which a test cannot.
 */
async function connectLeadAdPage(opts: { accountId: string; pageId: string; pageName?: string; accessToken?: string; formSubmissionIsConsent?: boolean; connectedAt?: string }) {
  assertOk(
    await admin.from('lead_ad_pages').insert({
      account_id: opts.accountId,
      page_id: opts.pageId,
      page_name: opts.pageName ?? 'Clínica Demo',
      form_submission_is_consent: opts.formSubmissionIsConsent ?? false,
      ...(opts.connectedAt ? { connected_at: opts.connectedAt } : {}),
    }),
  )
  assertOk(await admin.from('lead_ad_page_tokens').insert({ page_id: opts.pageId, account_id: opts.accountId, access_token: opts.accessToken ?? 'STUB-PAGE-TOKEN' }))
  return { ok: true }
}

async function leadAdPage(opts: { pageId: string }) {
  const { data: page } = await admin.from('lead_ad_pages').select('*').eq('page_id', opts.pageId).maybeSingle()
  const { data: token } = await admin.from('lead_ad_page_tokens').select('access_token').eq('page_id', opts.pageId).maybeSingle()
  return { page, token: token?.access_token ?? null }
}

async function leadAttribution(opts: { leadId: string }) {
  const { data } = await admin.from('lead_attribution').select('*').eq('lead_id', opts.leadId).maybeSingle()
  return data
}

/** Connects an Instagram account, the way Settings > WhatsApp does. */
async function setInstagramAccount(opts: { accountId: string; instagramUserId: string | null; accessToken?: string | null }) {
  assertOk(
    await admin
      .from('accounts')
      .update({
        instagram_user_id: opts.instagramUserId,
        instagram_access_token: opts.accessToken === undefined ? 'ig-test-token' : opts.accessToken,
      })
      .eq('id', opts.accountId),
  )
  return { ok: true }
}

/** What an Instagram connect left on the account: the id it routes by, and the token in account_secrets. */
async function instagramConnection(opts: { accountId: string }) {
  const { data } = await admin.from('accounts').select('instagram_user_id').eq('id', opts.accountId).single()
  const { data: secret } = await admin.from('account_secrets').select('value').eq('account_id', opts.accountId).eq('name', 'instagram_access_token').maybeSingle()
  return { instagramUserId: data?.instagram_user_id ?? null, token: secret?.value ?? null }
}

/**
 * Tries to give an account an Instagram id, returning the database's refusal
 * rather than throwing, so a spec can assert that
 * accounts_instagram_user_id_key keeps one id to one account.
 */
async function claimInstagramId(opts: { accountId: string; instagramUserId: string }) {
  const { error } = await admin.from('accounts').update({ instagram_user_id: opts.instagramUserId }).eq('id', opts.accountId)
  return { rejected: !!error, message: error?.message ?? null }
}

/** The Facebook Page whose Messenger DMs are this account's, as an Instagram connect leaves it. */
async function setMessengerPage(opts: { accountId: string; pageId: string | null; accessToken?: string | null }) {
  assertOk(
    await admin
      .from('accounts')
      .update({
        messenger_page_id: opts.pageId,
        instagram_access_token: opts.accessToken === undefined ? 'ig-test-token' : opts.accessToken,
      })
      .eq('id', opts.accountId),
  )
  return { ok: true }
}

/** Switches the website chat on or off, returning the slug its snippet addresses. */
async function setWebchat(opts: { accountId: string; enabled: boolean; greeting?: string | null }) {
  const { data } = await admin.from('accounts').select('slug').eq('id', opts.accountId).single()
  const slug = data?.slug ?? `chat-${opts.accountId.slice(0, 8)}`
  assertOk(
    await admin
      .from('accounts')
      .update({ webchat_enabled: opts.enabled, webchat_greeting: opts.greeting ?? null, slug })
      .eq('id', opts.accountId),
  )
  return { slug }
}

/** Every message stored on a channel, for asserting what a webhook did. */
async function messagesOnChannel(opts: { accountId: string; channel: string }) {
  const { data } = await admin
    .from('whatsapp_messages')
    .select('direction, status, body_preview, external_contact_id, wamid, channel, lead_id')
    .eq('account_id', opts.accountId)
    .eq('channel', opts.channel)
    .order('created_at')
  return data ?? []
}

/** Records ad spend for a channel in the current month. */
async function setChannelSpend(opts: { accountId: string; channel: string; amountCents: number; month?: string }) {
  // The clinic's month, as the dashboard reads it -- the UTC one is still
  // the previous month for the first hours of a month in Madrid.
  const month = opts.month ?? new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' }).slice(0, 8) + '01'
  assertOk(
    await admin.from('channel_spend').upsert(
      { account_id: opts.accountId, channel: opts.channel, period_month: month, amount_cents: opts.amountCents },
      { onConflict: 'account_id,channel,period_month' },
    ),
  )
  return { channel: opts.channel, month }
}

/** The language a staff member's screens are in (Settings > Appearance). */
async function setStaffLanguage(opts: { teamMemberId: string; language: 'en' | 'es' }) {
  assertOk(await admin.from('team_members').update({ language_preference: opts.language }).eq('id', opts.teamMemberId))
  return null
}

/** Seeds a review, as a platform importer or a hand-entry would. */
async function createReview(opts: {
  accountId: string
  authorName: string
  rating: number
  body?: string
  platform?: string
  postedAt?: string
  draftBody?: string
  repliedAt?: string
  replyBody?: string
  replyWasAiDrafted?: boolean
}) {
  return unwrap(
    await admin
      .from('reviews')
      .insert({
        account_id: opts.accountId,
        platform: opts.platform ?? 'google',
        author_name: opts.authorName,
        rating: opts.rating,
        body: opts.body ?? null,
        posted_at: opts.postedAt ?? new Date().toISOString(),
        draft_body: opts.draftBody ?? null,
        draft_created_at: opts.draftBody ? new Date().toISOString() : null,
        replied_at: opts.repliedAt ?? null,
        reply_body: opts.replyBody ?? null,
        reply_was_ai_drafted: opts.replyWasAiDrafted ?? false,
      })
      .select('id')
      .single(),
  )
}

/** Seeds a review request, optionally already opened or already attributed. */
async function createReviewRequest(opts: { accountId: string; token: string; openedAt?: string; reviewId?: string }) {
  return unwrap(
    await admin
      .from('review_requests')
      .insert({
        account_id: opts.accountId,
        token: opts.token,
        opened_at: opts.openedAt ?? null,
        review_id: opts.reviewId ?? null,
      })
      .select('id, token')
      .single(),
  )
}

/** Reads a review back, to check what an approval actually wrote. */
async function reviewById(opts: { id: string }) {
  return unwrap(await admin.from('reviews').select('*').eq('id', opts.id).single())
}

/** Reads a request back, to check the redirect recorded the open. */
async function reviewRequestByToken(opts: { token: string }) {
  return unwrap(await admin.from('review_requests').select('*').eq('token', opts.token).single())
}

/** Points the account's review link somewhere, as the settings screen will. */
async function setGoogleReviewUrl(opts: { accountId: string; url: string | null }) {
  assertOk(await admin.from('accounts').update({ google_review_url: opts.url }).eq('id', opts.accountId))
  return { url: opts.url }
}

/** An automation rule plus its ordered actions, for sequence tests. */
async function createAutomationRule(opts: {
  accountId: string
  triggerEvent: string
  /** Defaults to the old hardcoded value, for the sequence specs that predate this. */
  name?: string
  isMarketing?: boolean
  enabled?: boolean
  dryRun?: boolean
  /** automation_rules.filters, e.g. { appointment_type_ids: [...] }. */
  filters?: Record<string, unknown>
  /**
   * The trigger as an atom (utils/automationTrigger.ts). Given, it is stored
   * as it is and triggerEvent should be 'atom' (or the old name it still is);
   * left out, the database derives it from triggerEvent and filters.
   */
  trigger?: Record<string, unknown>
  actions: { type: string; config?: Record<string, unknown> }[]
}) {
  const rule = unwrap(
    await admin
      .from('automation_rules')
      .insert({
        account_id: opts.accountId,
        name: opts.name ?? 'cypress sequence',
        trigger_event: opts.triggerEvent,
        ...(opts.trigger ? { trigger: opts.trigger as never } : {}),
        enabled: opts.enabled ?? true,
        is_marketing: opts.isMarketing ?? false,
        dry_run: opts.dryRun ?? false,
        ...(opts.filters ? { filters: opts.filters as never } : {}),
      })
      .select('id')
      .single(),
  )
  const ruleId = (rule as { id: string }).id

  if (opts.actions.length > 0) {
    assertOk(
      await admin.from('automation_actions').insert(
        opts.actions.map((a, i) => ({
          account_id: opts.accountId,
          rule_id: ruleId,
          action_type: a.type,
          position: i,
          config: a.config ?? {},
        })),
      ),
    )
  }
  return { id: ruleId }
}

/** Review requests for an account, for asserting what was and was not counted. */
async function reviewRequestsFor(opts: { accountId: string }) {
  const { data } = await admin
    .from('review_requests')
    .select('token, patient_id, appointment_id, opened_at, review_id')
    .eq('account_id', opts.accountId)
    .order('sent_at')
  return data ?? []
}

/** The most recently created rule's actions, for builder round-trip tests. */
// Every rule with its actions, for a spec that creates several at once --
// latestAutomationActions answers for the newest rule only, which cannot say
// whether the OTHER templates were created or left alone.
//
// accountId is REQUIRED, unlike its neighbour. CI runs ten growth specs
// against one database, so an unscoped query here returned the 14 rules the
// other nine had created alongside the 2 under test -- and passed locally,
// where the spec ran alone against a fresh reset. Taking only the newest row
// is what hides that in latestAutomationActions; counting rows cannot.
// --- Email delivery metrics ------------------------------------------------

/**
 * A sent email in whatever delivery state the spec needs.
 *
 * Seeded rather than sent, because the alternative is a real Resend call: the
 * key is send-only, the account is the clinic's own, and a test that emails
 * somebody every time it runs is not a test.
 */
async function seedEmailMessage(opts: {
  providerMessageId: string
  accountId?: string
  ruleId?: string
  delivered?: boolean
  openCount?: number
  clicked?: boolean
  bounced?: boolean
  failed?: boolean
  /** Attaches the email to a patient, so it joins their conversation. */
  patientId?: string
  recipientEmail?: string
  subject?: string
}) {
  let accountId = opts.accountId
  if (!accountId) {
    const acc = unwrap(await admin.from('accounts').select('id').order('created_at').limit(1).single())
    accountId = (acc as { id: string }).id
  }
  const now = new Date().toISOString()
  const row = unwrap(
    await admin
      .from('email_messages')
      .insert({
        account_id: accountId,
        provider_message_id: opts.providerMessageId,
        rule_id: opts.ruleId ?? null,
        patient_id: opts.patientId ?? null,
        recipient_email: opts.recipientEmail ?? `seed-${Date.now()}@example.test`,
        subject: opts.subject ?? 'Seeded',
        sent_at: now,
        delivered_at: opts.delivered || opts.openCount || opts.clicked ? now : null,
        first_opened_at: opts.openCount ? now : null,
        open_count: opts.openCount ?? 0,
        first_clicked_at: opts.clicked ? now : null,
        click_count: opts.clicked ? 1 : 0,
        bounced_at: opts.bounced ? now : null,
        failed_at: opts.failed ? now : null,
      })
      .select('id, provider_message_id')
      .single(),
  )
  return row as { id: string; provider_message_id: string }
}

async function emailMessage(opts: { providerMessageId: string }) {
  const { data, error } = await admin
    .from('email_messages')
    .select('provider_message_id, delivered_at, first_opened_at, open_count, first_clicked_at, click_count, bounced_at, failed_at')
    .eq('provider_message_id', opts.providerMessageId)
    .maybeSingle()
  if (error) throw error
  return data
}

/**
 * Svix headers for a body, so a spec can post a genuinely signed event.
 *
 * The secret defaults to the one the dev server runs with. Signing here rather
 * than in the spec keeps the scheme in one place -- and a spec that computed
 * its own digest would pass against a verifier that checked nothing.
 */
async function signResendWebhook(opts: { body: string; secret?: string }) {
  const { createHmac } = await import('node:crypto')
  const secret = opts.secret ?? process.env.CYPRESS_RESEND_WEBHOOK_SECRET ?? process.env.NUXT_RESEND_WEBHOOK_SECRET ?? 'whsec_dGVzdC1zZWNyZXQtZm9yLWN5cHJlc3M='
  const id = `msg_${Date.now()}`
  const timestamp = String(Math.floor(Date.now() / 1000))
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64')
  const signature = createHmac('sha256', key).update(`${id}.${timestamp}.${opts.body}`).digest('base64')
  return { 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,${signature}` }
}

async function latestAutomationRules(opts: { accountId: string }) {
  const { data: rules } = await admin
    .from('automation_rules')
    .select('id, name, trigger_event, enabled, is_marketing, filters')
    .eq('account_id', opts.accountId)
    .order('created_at')
  const out = []
  for (const rule of (rules ?? []) as { id: string }[]) {
    const { data: actions } = await admin
      .from('automation_actions')
      .select('action_type, position, config')
      .eq('rule_id', rule.id)
      .order('position')
    out.push({ ...rule, actions: actions ?? [] })
  }
  return out
}

// accountId is required for the same reason it is on latestAutomationRules:
// CI runs eleven growth specs against one database, so "the newest rule" is
// only this spec's rule by luck of ordering. It held until a shard run under
// load returned a neighbouring spec's rule instead, and the failure read as
// "the delay was not saved" -- which it had been.
async function latestAutomationActions(opts: { accountId: string }) {
  const { data: rule } = await admin
    .from('automation_rules')
    .select('id')
    .eq('account_id', opts.accountId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!rule) return []
  const { data } = await admin
    .from('automation_actions')
    .select('action_type, position, config')
    .eq('rule_id', (rule as { id: string }).id)
    .order('position')
  return data ?? []
}

/** Messages recorded against a lead, for asserting a dry run wrote instead of sent. */
async function leadMessages(opts: { leadId: string }) {
  const { data } = await admin
    .from('whatsapp_messages')
    .select('status, template_name, phone_number, wamid')
    .eq('lead_id', opts.leadId)
    .order('created_at')
  return data ?? []
}

// A stand-in for PracticeHub's /api/patients, so a spec can choose what it
// answers. The real call is server-to-server from the Nuxt process, which
// cy.intercept cannot see -- and the answer is the whole point of the check,
// so "unreachable" and "not configured" were the only cases testable without
// this.
// A stand-in for Meta's Graph API on a FIXED port, because unlike the
// PracticeHub stub below -- whose URL is stored per account and can therefore
// be a random port -- the Graph base URL is one global setting the Nuxt server
// reads at startup. So the port has to be known before the server boots, and
// e2e.yml passes it as NUXT_META_GRAPH_BASE_URL.
//
// This exists because /api/meta/connect/callback spends an authorization code
// and writes an access token onto an account. Testing that against the real
// Graph API would mean live calls to Meta from CI; testing it not at all would
// leave the one endpoint that stores a credential unexercised.
const META_GRAPH_STUB_PORT = 9147
// What the stub was asked to send, for a spec to read back.
let metaGraphStubSends: unknown[] = []
let metaGraphStubFlowCalls: { step: string; body: Record<string, any> }[] = []
async function metaGraphStubSendsOf() {
  return metaGraphStubSends
}
// Which webhook subscriptions were asked for, as "<node id>:<fields>": the
// field is the difference between a Page that delivers leads and one that
// delivers DMs.
let metaGraphStubSubscriptions: string[] = []
async function metaGraphStubSubscriptionsOf() {
  return metaGraphStubSubscriptions
}
// Templates submitted for review (POST /{waba}/message_templates), and the
// sample files that went up before them through the Resumable Upload API:
// how many bytes, and the Authorization scheme, which that endpoint alone
// wants as "OAuth" rather than "Bearer".
let metaGraphStubTemplateCreates: Record<string, unknown>[] = []
let metaGraphStubUploads: { bytes: number; authorization: string; fileType: string | null }[] = []
// Edits (POST /{template-id}), with the id they were addressed to as _id.
let metaGraphStubTemplateEdits: Record<string, unknown>[] = []
// Deletes (DELETE /{waba}/message_templates), as the hsm_id and name asked for.
let metaGraphStubTemplateDeletes: { hsm_id: string | null; name: string | null }[] = []
async function metaGraphStubTemplateCreatesOf() {
  return { creates: metaGraphStubTemplateCreates, uploads: metaGraphStubUploads, edits: metaGraphStubTemplateEdits, deletes: metaGraphStubTemplateDeletes }
}
let metaGraphStub: import('node:http').Server | null = null

async function startMetaGraphStub(opts: {
  /** Which step should fail, to prove a half-connection is never stored. */
  failAt?: 'exchange' | 'debug' | 'phones' | 'subscribe' | 'templates' | 'adaccounts'
  wabaId?: string
  phoneNumberId?: string
  displayPhoneNumber?: string
  /** Scopes granted, so a connection with no WABA on it can be simulated. */
  scope?: string
  /** The whole granular_scopes answer, when one scope is not enough to say it. */
  granularScopes?: { scope: string; target_ids: string[] }[]
  /**
   * The template list Meta answers with, variants and statuses included. Each
   * is listed under id "tpl-<name>-<language>" unless it names its own.
   */
  templates?: {
    id?: string
    name: string
    language: string
    status: string
    body: string
    category?: 'UTILITY' | 'MARKETING'
    header?: 'DOCUMENT' | 'IMAGE' | 'VIDEO' | 'LOCATION' | 'TEXT'
    /** A TEXT header's words, and the sample for its {{1}}. */
    headerText?: string
    headerExample?: string
    rejectedReason?: string
    /** The samples Meta reviewed the body's {{n}} with. */
    examples?: string[]
    footer?: string
    buttons?: { type: string; text?: string; url?: string; phone_number?: string; example?: string[] | string }[]
  }[]
  /** Refuse a template submission or edit, with the sentence Meta writes for a person. */
  refuseTemplate?: string
  listCreated?: boolean
  /** What Meta finds wrong in a flow's screens (validation_errors). */
  flowErrors?: { message: string }[]
  /** Refuse template sends, as Meta does for a paused template. */
  failSends?: boolean
  /** Meta holds no template of the name and language sent, as while one is made again. */
  templateMissing?: boolean
  /** The number is no longer ours at Meta: every send, and reading it, is refused that way. */
  numberGone?: boolean
  /**
   * What the message ids Meta answers with start with. Unique per run by
   * default, because whatsapp_messages.wamid is unique and the database is
   * shared across runs; a spec sets it to know an id before the send that
   * gets it -- which is how a status that beats its own message is staged.
   */
  wamidPrefix?: string
  /**
   * Facebook Pages the login grants (GET /me/accounts), with the Instagram
   * account linked to each for the Instagram connect.
   */
  pages?: { id: string; name: string; access_token: string; instagram_business_account?: { id: string; username?: string } }[]
  /** Lead forms on those Pages, and which leads each holds. */
  leadForms?: { id: string; name: string; pageId: string; leadIds: string[] }[]
  /** Leads Meta hands over for GET /{leadgen_id} and GET /{form}/leads. */
  leads?: Record<string, unknown>[]
  /**
   * Refuse a lead read that asks for the ad and campaign names, as Meta does
   * for a token with leads_retrieval but no ads permission.
   */
  refuseAdNames?: boolean
  /** Refuse a code exchange that does not send exactly this redirect_uri, as Meta does for a user-token code. */
  requireRedirectUri?: string
  /** debug_token's expires_at (unix seconds), as a 60-day user token carries it. */
  tokenExpiresAt?: number
  /** Ad accounts the login grants (GET /me/adaccounts), for the Meta Ads connect. */
  adAccounts?: { id: string; account_id: string; name: string; currency: string; account_status?: number }[]
  /** People who write on Instagram, by IGSID: their name, with a profile photo the stub serves too. */
  instagramPeople?: Record<string, { name: string }>
}) {
  await stopMetaGraphStub()
  const { createServer } = await import('node:http')
  const { readFileSync } = await import('node:fs')

  const wabaId = opts.wabaId ?? '102290129340398'
  const phoneNumberId = opts.phoneNumberId ?? '387933511072949'
  const seen: string[] = []
  const wamidPrefix = opts.wamidPrefix ?? `wamid.STUB.${Date.now()}.`

  const server = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0]
    seen.push(`${req.method} ${path}`)
    const send = (status: number, body: unknown) => {
      res.statusCode = status
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(body))
    }
    const refuse = (message: string) => send(400, { error: { message } })

    if (path.endsWith('/oauth/access_token')) {
      if (opts.failAt === 'exchange') return refuse('This authorization code has been used.')
      const exchangeQuery = new URL(req.url ?? '', 'http://stub').searchParams
      if (opts.requireRedirectUri && exchangeQuery.has('code') && exchangeQuery.get('redirect_uri') !== opts.requireRedirectUri) {
        return refuse('Error validating verification code. Please make sure your redirect_uri is identical to the one you used in the OAuth dialog request')
      }
      return send(200, { access_token: 'STUB-BUSINESS-TOKEN' })
    }
    if (path.endsWith('/debug_token')) {
      if (opts.failAt === 'debug') return refuse('Invalid OAuth access token.')
      if (opts.granularScopes) return send(200, { data: { app_id: 'STUBAPP', granular_scopes: opts.granularScopes, ...(opts.tokenExpiresAt ? { expires_at: opts.tokenExpiresAt } : {}) } })
      return send(200, {
        data: { app_id: 'STUBAPP', granular_scopes: [{ scope: opts.scope ?? 'whatsapp_business_management', target_ids: opts.scope === 'none' ? [] : [wabaId] }] },
      })
    }
    // The Resumable Upload API: a session on the app, then the bytes to it.
    if (path === '/STUBAPP/uploads' && req.method === 'POST') {
      const fileType = new URL(req.url ?? '', 'http://stub').searchParams.get('file_type')
      return send(200, { id: `upload:STUBSESSION?sig=${encodeURIComponent(fileType ?? '')}` })
    }
    if (path === '/upload:STUBSESSION' && req.method === 'POST') {
      let bytes = 0
      req.on('data', (chunk: Buffer) => (bytes += chunk.length))
      req.on('end', () => {
        const fileType = new URL(req.url ?? '', 'http://stub').searchParams.get('sig')
        metaGraphStubUploads.push({ bytes, authorization: String(req.headers.authorization ?? ''), fileType })
        send(200, { h: `STUB-HANDLE-${metaGraphStubUploads.length}` })
      })
      return
    }
    // A delete: hsm_id + name takes that one language; the template then
    // drops out of the list, as it does at Meta.
    if (path.endsWith('/message_templates') && req.method === 'DELETE') {
      const query = new URL(req.url ?? '', 'http://stub').searchParams
      metaGraphStubTemplateDeletes.push({ hsm_id: query.get('hsm_id'), name: query.get('name') })
      if (opts.templates) opts.templates = opts.templates.filter((t) => (t.id ?? `tpl-${t.name}-${t.language}`) !== query.get('hsm_id'))
      return send(200, { success: true })
    }
    if (path.endsWith('/message_templates') && req.method === 'POST') {
      let raw = ''
      req.on('data', (chunk) => (raw += chunk))
      req.on('end', () => {
        if (opts.refuseTemplate) {
          return send(400, { error: { message: 'Invalid parameter', error_user_title: 'Template refused', error_user_msg: opts.refuseTemplate, code: 100 } })
        }
        const body = JSON.parse(raw || '{}')
        metaGraphStubTemplateCreates.push({ ...body, _path: path })
        // listCreated: what is submitted shows in the list, in review, as at Meta.
        if (opts.listCreated && opts.templates) {
          const text = (body.components ?? []).find((c: { type: string }) => c.type === 'BODY')?.text ?? ''
          opts.templates.push({ name: body.name, language: body.language, status: 'PENDING', category: body.category, body: text })
        }
        send(200, { id: `tpl-${metaGraphStubTemplateCreates.length}`, status: 'PENDING', category: body.category })
      })
      return
    }
    // An edit to an existing template: Meta answers { success: true } and
    // reviews it again.
    const templateEdit = path.match(/^\/(?:v[\d.]+\/)?(tpl-[\w-]+)$/)
    if (templateEdit && req.method === 'POST') {
      let raw = ''
      req.on('data', (chunk) => (raw += chunk))
      req.on('end', () => {
        if (opts.refuseTemplate) {
          return send(400, { error: { message: 'Invalid parameter', error_user_title: 'Template refused', error_user_msg: opts.refuseTemplate, code: 100 } })
        }
        metaGraphStubTemplateEdits.push({ ...JSON.parse(raw || '{}'), _id: templateEdit[1] })
        send(200, { success: true })
      })
      return
    }
    if (path.endsWith('/message_templates')) {
      // The error branch is the point: an expired token and a wrong Business
      // Account ID both land here, and the endpoint used to describe neither.
      if (opts.failAt === 'templates') {
        return send(401, { error: { message: 'Error validating access token: Session has expired.', type: 'OAuthException', code: 190 } })
      }
      if (opts.templates) {
        return send(200, {
          data: opts.templates.map((t) => ({
            id: t.id ?? `tpl-${t.name}-${t.language}`,
            name: t.name,
            language: t.language,
            category: t.category ?? 'UTILITY',
            status: t.status,
            ...(t.rejectedReason ? { rejected_reason: t.rejectedReason } : {}),
            components: [
              ...(t.header
                ? [
                    t.header === 'TEXT'
                      ? { type: 'HEADER', format: 'TEXT', text: t.headerText ?? '', ...(t.headerExample ? { example: { header_text: [t.headerExample] } } : {}) }
                      : { type: 'HEADER', format: t.header },
                  ]
                : []),
              { type: 'BODY', text: t.body, ...(t.examples ? { example: { body_text: [t.examples] } } : {}) },
              ...(t.footer ? [{ type: 'FOOTER', text: t.footer }] : []),
              ...(t.buttons ? [{ type: 'BUTTONS', buttons: t.buttons }] : []),
            ],
          })),
        })
      }
      return send(200, {
        data: [
          {
            name: 'recordatorio_cita',
            language: 'es',
            category: 'UTILITY',
            status: 'APPROVED',
            components: [{ type: 'BODY', text: 'Hola {{1}}, te recordamos tu cita el {{2}}.' }],
          },
        ],
      })
    }
    if (path.endsWith('/messages') && req.method === 'POST') {
      let raw = ''
      req.on('data', (chunk) => (raw += chunk))
      req.on('end', () => {
        try {
          // _path says which node it was posted to: a WhatsApp send goes to
          // /{phone-number-id}/messages, an Instagram reply to /me/messages.
          metaGraphStubSends.push({ ...JSON.parse(raw), _path: path })
        } catch {
          metaGraphStubSends.push(raw)
        }
        if (opts.numberGone) return send(400, { error: { message: 'Unsupported post request. Object with ID does not exist.', code: 100, error_subcode: 33 } })
        if (opts.templateMissing) return send(400, { error: { message: '(#132001) Template name does not exist in the translation', code: 132001 } })
        if (opts.failSends) return send(400, { error: { message: 'Template is paused.', code: 132015 } })
        send(200, { messages: [{ id: `${wamidPrefix}${metaGraphStubSends.length}` }] })
      })
      return
    }
    // The calendar inside WhatsApp: the clinic's public key, then the flow
    // created, connected to the app and published (whatsappCalendarSetup.ts).
    if (req.method === 'POST' && (path.endsWith('/whatsapp_business_encryption') || path.endsWith('/flows') || /\/flow-stub-\d+(\/publish)?$/.test(path))) {
      let raw = ''
      req.on('data', (chunk) => (raw += chunk))
      req.on('end', () => {
        const step = path.split('/').at(-1)!
        const body = step === 'whatsapp_business_encryption' ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw || '{}')
        metaGraphStubFlowCalls.push({ step: step.startsWith('flow-stub') ? 'connect' : step, body })
        if (step === 'flows') return send(200, { id: `flow-stub-${metaGraphStubFlowCalls.length}`, validation_errors: opts.flowErrors ?? [] })
        send(200, { success: true })
      })
      return
    }
    if (req.method === 'DELETE' && /\/flow-stub-\d+$/.test(path)) {
      metaGraphStubFlowCalls.push({ step: 'delete', body: {} })
      return send(200, { success: true })
    }
    // A media upload, before a media send can name it. The body is multipart
    // and nothing here needs to read it.
    if (path.endsWith('/media') && req.method === 'POST') {
      req.resume()
      req.on('end', () => send(200, { id: `media.STUB.${Date.now()}` }))
      return
    }
    // ---- Facebook lead ads ----
    const query = new URL(req.url ?? '', 'http://stub').searchParams
    const leadFields = query.get('fields') ?? ''
    const refusesFields = opts.refuseAdNames && /ad_name|adset_name|campaign_name/.test(leadFields)
    const leadById = (id: string) => (opts.leads ?? []).find((l) => String(l.id) === id)
    if (path.endsWith('/me/accounts')) {
      return send(200, { data: opts.pages ?? [] })
    }
    if (path.endsWith('/me/adaccounts')) {
      // What a system-user token from business login gets without
      // business_management, which is every real clinic.
      if (opts.failAt === 'adaccounts') return send(400, { error: { message: '(#200) Missing Permissions', code: 200 } })
      return send(200, { data: opts.adAccounts ?? [] })
    }
    if (path === '/instagram-photo.png') {
      res.setHeader('content-type', 'image/png')
      return res.end(readFileSync('cypress/fixtures/posture-figure.png'))
    }
    const person = req.method === 'GET' ? opts.instagramPeople?.[path.split('/').at(-1)!] : undefined
    if (person) return send(200, { name: person.name, profile_pic: `http://127.0.0.1:${META_GRAPH_STUB_PORT}/instagram-photo.png` })
    const adAccount = path.match(/\/act_(\d+)$/)
    if (adAccount && req.method === 'GET') {
      const found = (opts.adAccounts ?? []).find((a) => a.account_id === adAccount[1])
      return found ? send(200, { id: found.id, account_id: found.account_id, name: found.name, currency: found.currency, account_status: found.account_status ?? 1 }) : refuse('(#100) Ad account does not exist or no permission.')
    }
    const formsOf = path.match(/\/(\d+)\/leadgen_forms$/)
    if (formsOf) {
      return send(200, { data: (opts.leadForms ?? []).filter((f) => f.pageId === formsOf[1]).map((f) => ({ id: f.id })) })
    }
    const leadsOf = path.match(/\/(\d+)\/leads$/)
    if (leadsOf) {
      if (refusesFields) return send(403, { error: { message: '(#200) Requires ads_management permission to read ad_name.', code: 200 } })
      const form = (opts.leadForms ?? []).find((f) => f.id === leadsOf[1])
      return send(200, { data: (form?.leadIds ?? []).map(leadById).filter(Boolean) })
    }
    // The clinic's own number, asked for by id (whatsappDisconnections.ts).
    if (req.method === 'GET' && query.get('fields') === 'id' && path.endsWith(`/${phoneNumberId}`)) {
      if (opts.numberGone) return send(400, { error: { message: 'Unsupported get request. Object with ID does not exist.', code: 100, error_subcode: 33 } })
      return send(200, { id: phoneNumberId })
    }
    const node = path.match(/^\/(?:v[\d.]+\/)?(\d+)$/)
    if (node && req.method === 'GET') {
      const form = (opts.leadForms ?? []).find((f) => f.id === node[1])
      if (form) return send(200, { id: form.id, name: form.name })
      const lead = leadById(node[1])
      if (lead) {
        if (refusesFields) return send(403, { error: { message: '(#200) Requires ads_management permission to read ad_name.', code: 200 } })
        return send(200, lead)
      }
      // A Page or the Instagram account behind one, as Settings asks for
      // them by id to show a name instead of a number.
      const page = (opts.pages ?? []).find((p) => p.id === node[1])
      if (page) return send(200, { id: page.id, name: page.name })
      const ig = (opts.pages ?? []).find((p) => p.instagram_business_account?.id === node[1])?.instagram_business_account
      if (ig) return send(200, { id: ig.id, username: ig.username })
    }
    if (path.endsWith('/phone_numbers')) {
      if (opts.failAt === 'phones') return refuse('Unsupported get request.')
      return send(200, { data: [{ id: phoneNumberId, display_phone_number: opts.displayPhoneNumber ?? '+34 960 05 40 40' }] })
    }
    if (path.endsWith('/subscribed_apps')) {
      if (opts.failAt === 'subscribe') return refuse('Application does not have permission for this action.')
      // A DELETE is a Page given up, recorded as "<page>:-".
      metaGraphStubSubscriptions.push(`${path.split('/').at(-2)}:${req.method === 'DELETE' ? '-' : (query.get('subscribed_fields') ?? '')}`)
      return send(200, { success: true })
    }
    return send(404, { error: { message: `stub has no route for ${path}` } })
  })

  await new Promise<void>((resolve) => server.listen(META_GRAPH_STUB_PORT, '127.0.0.1', () => resolve()))
  metaGraphStub = server
  return { baseUrl: `http://127.0.0.1:${META_GRAPH_STUB_PORT}`, seen }
}

async function stopMetaGraphStub() {
  metaGraphStubSends = []
  metaGraphStubFlowCalls = []
  metaGraphStubSubscriptions = []
  metaGraphStubTemplateCreates = []
  metaGraphStubUploads = []
  metaGraphStubTemplateEdits = []
  metaGraphStubTemplateDeletes = []
  const server = metaGraphStub
  metaGraphStub = null
  if (!server) return { ok: true }
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return { ok: true }
}

let practiceHubStub: import('node:http').Server | null = null

// The key the last request to the stub carried, so a spec can tell which one
// the proxy sent without the stub checking keys itself.
let practiceHubStubLastKey = ''
// How many times each Classic path was asked for, so a spec can tell that a
// step reused the list an earlier step read rather than reading it again.
let practiceHubStubHits: Record<string, number> = {}

/** What the legacy accounts column holds: nothing, once a key is saved as a secret. */
async function practiceHubKeyColumnOf(opts: { accountId: string }) {
  const { data } = await admin.from('accounts').select('practicehub_api_key').eq('id', opts.accountId).single()
  return (data as { practicehub_api_key: string | null } | null)?.practicehub_api_key ?? null
}
async function practiceHubStubLastKeyOf() {
  return practiceHubStubLastKey
}
async function practiceHubStubHitsOf() {
  return practiceHubStubHits
}

// `routes` answers each Classic endpoint (`/patients`, `/appointments`, ...)
// with its own records, in one page; any other path gets the `emails` list.
// `refuse` answers everything the way PracticeHub does to a wrong key (403)
// or a wrong address (404).
/**
 * PracticeHub's WEBSITE, as distinct from its API: the sign-in its login page
 * posts to, and the three pages the signed-forms import reads behind it.
 * `code` makes sign-in ask for a verification code first, as PracticeHub does
 * for a device it has not seen.
 */
interface PracticeHubWebStub {
  email: string
  password: string
  code?: string
  patients: { webId: string; responseIds: number[] }[]
  /** Forms as Settings > Forms lists them, each with the builder data its editor page carries. */
  forms?: { id: string; name: string; active?: boolean; sections: unknown[][]; titles?: string[] }[]
  /**
   * Finances > Invoices, oldest first here; the stub serves it newest first
   * as PracticeHub does. `number` null is a voided invoice, which prints "-".
   * `date` as the list prints it ("5th March, 2026").
   */
  invoices?: { number: number | null; webId: string; date: string; amount: string; patient: string }[]
}

async function answerPracticeHubWeb(web: PracticeHubWebStub, req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, url: URL) {
  const signedIn = /(?:^|; )phsess=in(?:;|$)/.test(String(req.headers.cookie ?? ''))
  const json = (body: unknown) => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(body))
  }
  if (url.pathname === '/config/scripts/users/login.php' && req.method === 'POST') {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
    if (form.get('email') !== web.email || form.get('password') !== web.password) return json({ result: 'error', message: 'Invalid email or password' })
    if (form.get('step') === 'verify_email_code') {
      if (form.get('code') !== web.code) return json({ result: 'error', message: 'That code is not right' })
    } else if (web.code) {
      return json({ step: 'show_two_step_auth', auth_type: 'email', phone_available: false })
    }
    res.setHeader('set-cookie', 'phsess=in; Path=/; HttpOnly')
    return json({ step: 'enter', url: 'calendar' })
  }
  if (url.pathname === '/') {
    res.setHeader('set-cookie', 'phvisit=1; Path=/')
    res.setHeader('content-type', 'text/html')
    return res.end('<html><body>Account Login</body></html>')
  }
  // Everything else needs the session, and without one PracticeHub redirects to its sign-in page.
  if (!signedIn) {
    res.statusCode = 302
    res.setHeader('location', '/v2/public/login/STUB')
    return res.end()
  }
  if (url.pathname === '/config/scripts/patients/patientsList.php') {
    return json({
      iTotalRecords: String(web.patients.length),
      iTotalDisplayRecords: String(web.patients.length),
      aaData: web.patients.map((p) => ({ name: `<div class="status hidden">active</div>Paciente<div class="hidden patient-id">${p.webId}</div>`, dob: 'N/A' })),
    })
  }
  if (url.pathname === '/config/scripts/patients/get_patient/files.php') {
    const patient = web.patients.find((p) => p.webId === url.searchParams.get('id'))
    const forms = (patient?.responseIds ?? [])
      .map(
        (id) =>
          `<div class="form-submission"><div class="pull-left"><strong>Form</strong></div><div class="pull-right"><a class="btn btn-xs btn-primary" href="/config/scripts/pdf_downloads/custom_form.php?form_id=F${id}&amp;clientID=C1&amp;patientID=P1">PDF</a><a class="btn btn-xs btn-danger delete-form-response" data-id="${id}" href="#">Delete</a></div></div>`,
      )
      .join('')
    return json({ files: '', forms })
  }
  if (url.pathname === '/config/scripts/pdf_downloads/custom_form.php') {
    res.setHeader('content-type', 'application/pdf')
    return res.end(Buffer.from(`%PDF-1.4\n% signed original of ${url.searchParams.get('form_id')}\n%%EOF\n`))
  }
  if (url.pathname === '/config/scripts/invoices/invoicesListings.php') {
    // Newest first whatever is asked, as PracticeHub's is.
    const all = [...(web.invoices ?? [])].reverse()
    const start = Number(url.searchParams.get('start') ?? 0)
    const length = Number(url.searchParams.get('length') ?? 10)
    return json({
      iTotalRecords: String(all.length),
      iTotalDisplayRecords: String(all.length),
      aaData: all.slice(start, start + length).map((i) => ({
        date: i.date,
        status: `<span class="label">${i.number === null ? 'Void' : 'Paid'}</span>`,
        type: 0,
        invNumber: `<strong>${i.number ?? '-'}</strong> <div class="invoice-id hidden">${i.webId}</div>`,
        patient: i.patient,
        amount: i.amount,
        bal: '0.00',
      })),
    })
  }
  if (url.pathname === '/config/scripts/invoices/invoiceActions.php') {
    // The same script voids and re-dates invoices. Anything but a download is
    // a bug in the import, and fails loudly here rather than passing.
    const invoice = (web.invoices ?? []).find((i) => i.webId === url.searchParams.get('id'))
    if (req.method !== 'GET' || url.searchParams.get('action') !== 'download' || !invoice) {
      res.statusCode = 500
      return res.end('Unexpected invoice action')
    }
    res.setHeader('content-type', 'application/pdf')
    return res.end(Buffer.from(`%PDF-1.4\n% invoice INV-${invoice.number}\n%%EOF\n`))
  }
  if (url.pathname === '/settings/forms') {
    const rows = (web.forms ?? [])
      .map(
        (f) =>
          `<tr class="tr-${f.id}"><td>${f.name}</td><td>Patient</td><td><span class="label">${f.active === false ? 'Inactive' : 'Active'}</span></td><td><a href="/settings/forms/form?action=update&amp;id=${f.id}">Edit</a><a href="#/" data-form-id="${f.id}">Duplicate</a></td></tr>`,
      )
      .join('')
    res.setHeader('content-type', 'text/html')
    return res.end(`<html><body><a href="/settings/forms/form?action=create&amp;type=patient">New</a><table><tr><th>Name</th><th>Type</th><th>Status</th><th>Action</th></tr>${rows}</table></body></html>`)
  }
  if (url.pathname === '/settings/forms/form') {
    const form = (web.forms ?? []).find((f) => f.id === url.searchParams.get('id'))
    res.setHeader('content-type', 'text/html')
    if (!form) return res.end('<html><body>No form</body></html>')
    // As the editor writes it: the live assignment, then an older one left commented out.
    return res.end(
      `<html><body><script>jQuery(document).ready(function($) { saved_data = ${JSON.stringify(form.sections)}; //var saved_data = [{"type":"paragraph","label":"old"}];\n saved_section_titles = ${JSON.stringify(form.titles ?? ['Section 1'])}; });</script></body></html>`,
    )
  }
  res.statusCode = 404
  return res.end('File not found.')
}

async function startPracticeHubStub(opts: { totalEntries?: number; emails?: string[]; delayMs?: number; routes?: Record<string, unknown[]>; refuse?: 'key' | 'address'; web?: PracticeHubWebStub }) {
  await stopPracticeHubStub()
  practiceHubStubHits = {}
  const { createServer } = await import('node:http')
  const emails = opts.emails ?? []
  const server = createServer(async (req, res) => {
    practiceHubStubLastKey = String(req.headers['x-practicehub-key'] ?? '')
    // A slow PracticeHub holds a run inside its pre-send check, which is
    // what widens a race between two processes walking the same run.
    if (opts.delayMs) await new Promise((resolve) => setTimeout(resolve, opts.delayMs))
    const url = new URL(req.url ?? '/', 'http://stub')
    const stubPath = url.pathname.replace(/^\/api/, '')
    practiceHubStubHits[stubPath] = (practiceHubStubHits[stubPath] ?? 0) + 1
    if (opts.web && !url.pathname.startsWith('/api/')) return answerPracticeHubWeb(opts.web, req, res, url)
    res.setHeader('content-type', 'application/json')
    if (opts.refuse === 'key') {
      res.statusCode = 403
      res.end(JSON.stringify({ message: 'Forbidden' }))
      return
    }
    if (opts.refuse === 'address') {
      res.statusCode = 404
      res.setHeader('content-type', 'text/html')
      res.end('<html><body>Not Found</body></html>')
      return
    }
    const routed = opts.routes?.[url.pathname.replace(/^\/api/, '')]
    if (routed) {
      // One page holds everything; a later page is empty, as PracticeHub's is.
      const page = Number(url.searchParams.get('page') ?? 1)
      res.end(JSON.stringify({ total_entries: routed.length, data: page > 1 ? [] : routed }))
      return
    }
    res.end(
      JSON.stringify({
        total_entries: opts.totalEntries ?? emails.length,
        data: emails.map((email, i) => ({ id: i + 1, email })),
      }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  practiceHubStub = server
  const port = (server.address() as { port: number }).port
  return { baseUrl: `http://127.0.0.1:${port}` }
}

async function stopPracticeHubStub() {
  const server = practiceHubStub
  practiceHubStub = null
  if (!server) return { ok: true }
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return { ok: true }
}

/**
 * A webhook receiver that only counts. What an automation's webhook step
 * sends is not the question here -- whether it was called at all is, because
 * a rule in test mode must not call it.
 */
let webhookReceiver: { server: import('node:http').Server; hits: string[]; calls: { event: string; signature: string | null; body: unknown }[] } | null = null

async function startWebhookReceiver() {
  await stopWebhookReceiver()
  const { createServer } = await import('node:http')
  const hits: string[] = []
  // What each call carried, for the specs that pin down the payload itself.
  const calls: { event: string; signature: string | null; body: unknown }[] = []
  const server = createServer((req, res) => {
    hits.push(String(req.headers['x-quiroflow-event'] ?? ''))
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      let body: unknown = raw
      try {
        body = JSON.parse(raw)
      } catch {
        // Kept as text.
      }
      calls.push({ event: String(req.headers['x-quiroflow-event'] ?? ''), signature: (req.headers['x-quiroflow-signature'] as string | undefined) ?? null, body })
      res.statusCode = 204
      res.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  webhookReceiver = { server, hits, calls }
  const port = (server.address() as { port: number }).port
  return { url: `http://127.0.0.1:${port}/hook` }
}

async function webhookReceiverHits() {
  return webhookReceiver?.hits ?? []
}

async function webhookReceiverCalls() {
  return webhookReceiver?.calls ?? []
}

async function stopWebhookReceiver() {
  const current = webhookReceiver
  webhookReceiver = null
  if (!current) return { ok: true }
  await new Promise<void>((resolve) => current.server.close(() => resolve()))
  return { ok: true }
}

/** A lead's email_messages rows, for asserting what a rule sent or recorded. */
async function leadEmailMessages(opts: { leadId: string }) {
  const { data, error } = await admin
    .from('email_messages')
    .select('provider_message_id, dry_run, rule_id, recipient_email, subject')
    .eq('lead_id', opts.leadId)
    .order('sent_at')
  if (error) throw error
  return data ?? []
}

/** How far the receptionist has already drafted, for the no-redraft guard. */
async function setLeadDraftedThrough(opts: { id: string; at: string | null }) {
  assertOk(await admin.from('leads').update({ ai_drafted_through_at: opts.at }).eq('id', opts.id))
  return { ok: true }
}

/** Turns the receptionist on or off, the way Growth > Receptionist does. */
async function setReceptionistEnabled(opts: { accountId: string; enabled: boolean }) {
  assertOk(
    await admin
      .from('receptionist_config')
      .upsert({ account_id: opts.accountId, enabled: opts.enabled }, { onConflict: 'account_id' }),
  )
  return { ok: true }
}

/** Puts a receptionist draft on a lead, the way the drafting route would. */
async function setLeadDraft(opts: { id: string; body: string | null }) {
  assertOk(
    await admin
      .from('leads')
      .update({ ai_draft_body: opts.body, ai_draft_created_at: opts.body ? new Date().toISOString() : null })
      .eq('id', opts.id),
  )
  return { ok: true }
}

/** Reads back what survived an approve or a discard. */
async function leadDraft(opts: { id: string }) {
  const { data } = await admin.from('leads').select('ai_draft_body, ai_draft_created_at').eq('id', opts.id).maybeSingle()
  return data
}

/** Turns on the new-lead staff notification, to exercise its wiring. */
async function setNewLeadNotify(opts: { accountId: string; email?: string | null; whatsapp?: string | null }) {
  assertOk(
    await admin
      .from('accounts')
      .update({
        new_lead_notify_email: opts.email ?? null,
        new_lead_notify_whatsapp: opts.whatsapp ?? null,
      })
      .eq('id', opts.accountId),
  )
  return { ok: true }
}

/** Gives an account PracticeHub credentials, to exercise the external check. */
async function setPracticeHubConnection(opts: { accountId: string; baseUrl: string | null; apiKey?: string | null }) {
  assertOk(
    await admin
      .from('accounts')
      .update({
        practicehub_base_url: opts.baseUrl,
        practicehub_api_key: opts.apiKey === undefined ? 'test-key' : opts.apiKey,
        practicehub_contact_email: 'cypress@example.com',
      })
      .eq('id', opts.accountId),
  )
  return { ok: true }
}

/** Moves a lead's stage without a staff session, for specs about other things. */
async function setLeadStage(opts: { id: string; stage: string }) {
  assertOk(await admin.from('leads').update({ stage: opts.stage }).eq('id', opts.id))
  return { ok: true }
}

/** Where a lead has got to in a sequence, for asserting it stopped. */
async function sequenceRuns(opts: { leadId: string }) {
  const { data } = await admin.from('automation_sequence_runs').select('*').eq('lead_id', opts.leadId)
  return data ?? []
}

/** Pulls a run's resume_at back so the cron sees it as due. */
async function makeSequenceDue(opts: { leadId: string }) {
  assertOk(
    await admin
      .from('automation_sequence_runs')
      .update({ resume_at: new Date(Date.now() - 60_000).toISOString() })
      .eq('lead_id', opts.leadId),
  )
  return { ok: true }
}

/** A run's execution history, oldest first -- what the Executions tab reads. */
async function runEvents(opts: { runId: string }) {
  const { data } = await admin
    .from('automation_run_events')
    .select('outcome, position, action_type, step_label, detail, actor_team_member_id')
    .eq('run_id', opts.runId)
    .order('created_at')
  return data ?? []
}

/** Rewrites one step of a rule, the way fixing it in Campaigns would. */
async function setAutomationActionConfig(opts: { ruleId: string; position: number; config: Record<string, unknown> }) {
  assertOk(await admin.from('automation_actions').update({ config: opts.config }).eq('rule_id', opts.ruleId).eq('position', opts.position))
  return { ok: true }
}

/**
 * A busy week in two inserts: `count` patients, one 30-minute visit each,
 * spread Monday-Friday from 09:00, plus the patients' ids in visit order.
 * For the specs that need the calendar to load more than a URL's worth of
 * ids at once.
 */
async function seedBusyWeek(opts: { accountId: string; clinicId: string; practitionerId: string; weekStartIso: string; count: number }) {
  const patients = unwrap(
    await admin
      .from('patients')
      .insert(Array.from({ length: opts.count }, (_, i) => ({ account_id: opts.accountId, clinic_id: opts.clinicId, first_name: 'Busy', last_name: `Patient ${String(i).padStart(3, '0')}` })))
      .select('id, last_name'),
  ) as { id: string; last_name: string }[]
  patients.sort((a, b) => a.last_name.localeCompare(b.last_name))
  const perDay = Math.ceil(opts.count / 5)
  const rows = patients.map((p, i) => {
    const day = Math.floor(i / perDay)
    const slot = i % perDay
    const start = new Date(opts.weekStartIso)
    start.setDate(start.getDate() + day)
    // Two visits per half hour from 09:00, so no slot holds more than the
    // calendar's four lanes.
    start.setHours(9, 0, 0, 0)
    start.setMinutes(Math.floor(slot / 2) * 30)
    return {
      account_id: opts.accountId,
      clinic_id: opts.clinicId,
      patient_id: p.id,
      practitioner_id: opts.practitionerId,
      starts_at: start.toISOString(),
      ends_at: new Date(start.getTime() + 30 * 60000).toISOString(),
      status: 'booked',
    }
  })
  assertOk(await admin.from('appointments').insert(rows))
  return { patientIds: patients.map((p) => p.id) }
}

/** A patient's sticky clinical note -- the one every appointment shows. */
async function setStickyNote(opts: { patientId: string; note: string | null }) {
  assertOk(await admin.from('patients').update({ sticky_note: opts.note }).eq('id', opts.patientId))
  return { ok: true }
}

/** One appointment_reschedules row: the visit was moved once. */
async function createReschedule(opts: { accountId: string; appointmentId: string; fromStartsAt: string; toStartsAt: string }) {
  assertOk(
    await admin.from('appointment_reschedules').insert({
      account_id: opts.accountId,
      appointment_id: opts.appointmentId,
      from_starts_at: opts.fromStartsAt,
      to_starts_at: opts.toStartsAt,
    }),
  )
  return { ok: true }
}

/**
 * A waitlist entry. `offered` puts it in the state offerNextWaitlistEntry
 * leaves it in, holding a freed slot until offerExpiresAt.
 */
async function createWaitlistEntry(opts: {
  accountId: string
  clinicId: string
  patientId: string
  appointmentTypeId?: string | null
  practitionerId?: string | null
  status?: 'waiting' | 'offered'
  createdAt?: string
  /** The hours they can come, "HH:MM" on the clinic clock; both or neither. */
  preferredTimeFrom?: string | null
  preferredTimeTo?: string | null
  offered?: { startsAt: string; endsAt: string; roomId: string | null; practitionerId: string | null; expiresAt: string }
}) {
  const row = unwrap(
    await admin
      .from('waitlist_entries')
      .insert({
        account_id: opts.accountId,
        clinic_id: opts.clinicId,
        patient_id: opts.patientId,
        appointment_type_id: opts.appointmentTypeId ?? null,
        practitioner_id: opts.practitionerId ?? null,
        status: opts.status ?? 'waiting',
        preferred_time_from: opts.preferredTimeFrom ?? null,
        preferred_time_to: opts.preferredTimeTo ?? null,
        ...(opts.createdAt ? { created_at: opts.createdAt } : {}),
        ...(opts.offered
          ? {
              offered_at: new Date().toISOString(),
              offered_starts_at: opts.offered.startsAt,
              offered_ends_at: opts.offered.endsAt,
              offered_room_id: opts.offered.roomId,
              offered_practitioner_id: opts.offered.practitionerId,
              offer_expires_at: opts.offered.expiresAt,
              claim_token: randomUUID(),
            }
          : {}),
      })
      .select('id')
      .single(),
  )
  return row as { id: string }
}

/** A waitlist entry as it stands now -- status, and when its offer lapses. */
async function waitlistEntryById(opts: { id: string }) {
  return unwrap(await admin.from('waitlist_entries').select('id, status, source, offer_expires_at, offered_starts_at').eq('id', opts.id).single())
}

/** A room (calendar_resources row) in a clinic. */
async function createRoom(opts: { accountId: string; clinicId: string; name: string }) {
  const row = unwrap(
    await admin.from('calendar_resources').insert({ account_id: opts.accountId, clinic_id: opts.clinicId, name: opts.name }).select('id').single(),
  )
  return row as { id: string }
}

/** An "I need help" alert, as the phone app raises it (the web has no button for it since 28 Nov 2026). */
async function raiseTeamAlert(opts: { accountId: string; senderId: string; body: string; clinicId?: string | null; roomId?: string | null }) {
  const row = unwrap(
    await admin
      .from('team_messages')
      .insert({ account_id: opts.accountId, sender_id: opts.senderId, kind: 'alert', body: opts.body, clinic_id: opts.clinicId ?? null, room_id: opts.roomId ?? null })
      .select('id')
      .single(),
  )
  return row as { id: string }
}

/** Every room of a clinic gone, as in a clinic that never set any up. */
async function deleteRooms(opts: { clinicId: string }) {
  assertOk(await admin.from('calendar_resources').delete().eq('clinic_id', opts.clinicId))
  return { ok: true }
}

/** A team member's own weekly hours (Settings -> Team). */
async function setTeamMemberHours(opts: { teamMemberId: string; hours: Record<string, [string, string][]> | null }) {
  assertOk(await admin.from('team_members').update({ business_hours: opts.hours }).eq('id', opts.teamMemberId))
  return { ok: true }
}

/** A clinic's whole-location closures (availability blocks with no practitioner or room). */
async function clinicClosures(opts: { clinicId: string }) {
  const { data, error } = await admin.from('availability_blocks').select('starts_at, ends_at, note, practitioner_id, room_id').eq('clinic_id', opts.clinicId).is('practitioner_id', null).is('room_id', null).order('starts_at')
  if (error) throw error
  return data ?? []
}

/** Many patients, each with one inbound WhatsApp message a minute apart --
 *  enough conversations to page the Inbox. Newest first in the returned list. */
async function seedInboxConversations(opts: { accountId: string; clinicId: string; count: number; prefix?: string }) {
  const prefix = opts.prefix ?? 'Paged'
  const patients = unwrap(
    await admin
      .from('patients')
      .insert(Array.from({ length: opts.count }, (_, i) => ({ account_id: opts.accountId, clinic_id: opts.clinicId, first_name: prefix, last_name: `N${String(i).padStart(3, '0')}` })))
      .select('id, last_name'),
  ) as { id: string; last_name: string }[]
  const base = Date.now() - 2 * 60 * 60 * 1000
  assertOk(
    await admin.from('whatsapp_messages').insert(
      patients.map((p, i) => ({
        account_id: opts.accountId,
        patient_id: p.id,
        phone_number: `+3460${String(1000000 + i)}`,
        direction: 'inbound',
        status: 'received',
        body_preview: `Mensaje ${p.last_name}`,
        created_at: new Date(base + i * 60000).toISOString(),
      })),
    ),
  )
  return patients.map((p) => p.id).reverse()
}

/** Who an Inbox conversation is assigned to, read back. */
async function inboxAssignment(opts: { accountId: string; conversationKey: string }) {
  const { data, error } = await admin.from('inbox_assignments').select('team_member_id').eq('account_id', opts.accountId).eq('conversation_key', opts.conversationKey).maybeSingle()
  if (error) throw error
  return data?.team_member_id ?? null
}

/** Every WhatsApp message from a number, with the patient it is on. */
async function messagesFromNumber(opts: { accountId: string; phoneNumber: string }) {
  const { data, error } = await admin.from('whatsapp_messages').select('id, patient_id').eq('account_id', opts.accountId).eq('phone_number', opts.phoneNumber)
  if (error) throw error
  return data ?? []
}

/** A clinic as Settings -> Clinics leaves it, or null once deleted. */
async function clinicRow(opts: { clinicId: string }) {
  const { data, error } = await admin
    .from('clinics')
    .select('id, name, address, phone, email, business_hours, timezone, slot_duration_minutes, legal_name, tax_id, invoice_footer_text, online_booking_enabled, archived_at')
    .eq('id', opts.clinicId)
    .maybeSingle()
  if (error) throw error
  return data ?? null
}

/** Moves an appointment to a status directly -- cancelling one, say, so its clinic can be archived. */
/** Front-desk check-in, written the way the calendar writes it: one column. */
async function checkInAppointment(opts: { appointmentId: string }) {
  assertOk(await admin.from('appointments').update({ checked_in_at: new Date().toISOString() }).eq('id', opts.appointmentId))
  return { ok: true }
}

/** Settings → Leads: the conversion rule and the default value. */
async function setLeadPipelineSettings(opts: { accountId: string; convertAfterVisits?: number | null; convertAppointmentTypeId?: string | null; defaultValueCents?: number | null }) {
  assertOk(
    await admin
      .from('accounts')
      .update({
        ...(opts.convertAfterVisits !== undefined ? { lead_convert_after_visits: opts.convertAfterVisits } : {}),
        ...(opts.convertAppointmentTypeId !== undefined ? { lead_convert_appointment_type_id: opts.convertAppointmentTypeId } : {}),
        ...(opts.defaultValueCents !== undefined ? { lead_default_value_cents: opts.defaultValueCents } : {}),
      })
      .eq('id', opts.accountId),
  )
  return { ok: true }
}

async function setAppointmentStatus(opts: { appointmentId: string; status: string }) {
  assertOk(await admin.from('appointments').update({ status: opts.status }).eq('id', opts.appointmentId))
  return { ok: true }
}

/** Mi día tasks about one visit, open and done (appointment_change_request_task). */
async function appointmentTasks(opts: { appointmentId: string }) {
  const { data } = await (admin as any).from('staff_tasks').select('title, done_at').eq('appointment_id', opts.appointmentId)
  const rows = (data ?? []) as { title: string; done_at: string | null }[]
  return { open: rows.filter((r) => !r.done_at).length, done: rows.filter((r) => r.done_at).length, titles: rows.map((r) => r.title) }
}

/** The patient's answer to a reminder: 'confirmed', 'reschedule_requested', 'pending' or null. */
async function setConfirmationStatus(opts: { appointmentId: string; confirmationStatus: string | null }) {
  assertOk(await admin.from('appointments').update({ confirmation_status: opts.confirmationStatus }).eq('id', opts.appointmentId))
  return { ok: true }
}

/** Moves a visit to another time, keeping its length, as the calendar does. */
async function moveAppointment(opts: { appointmentId: string; startsAt: string }) {
  const row = unwrap(await admin.from('appointments').select('starts_at, ends_at').eq('id', opts.appointmentId).single()) as { starts_at: string; ends_at: string }
  const length = Date.parse(row.ends_at) - Date.parse(row.starts_at)
  const startsAt = new Date(opts.startsAt)
  assertOk(await admin.from('appointments').update({ starts_at: startsAt.toISOString(), ends_at: new Date(startsAt.getTime() + length).toISOString() }).eq('id', opts.appointmentId))
  return { ok: true }
}

/** What /account saves on a team member, read back. */
async function teamMemberById(opts: { teamMemberId: string }) {
  const row = unwrap(
    await admin
      .from('team_members')
      .select('full_name, color, language_preference, theme_preference, deleted_at, is_owner, role_id, is_practitioner, online_booking_enabled')
      .eq('id', opts.teamMemberId)
      .single(),
  )
  return row as {
    full_name: string
    color: string
    language_preference: string
    theme_preference: string
    deleted_at: string | null
    is_owner: boolean
    role_id: string | null
    is_practitioner: boolean
    online_booking_enabled: boolean
  }
}

/** A patient's invoices with their lines -- what a fee left behind. */
async function invoicesFor(opts: { patientId: string }) {
  const { data, error } = await admin.from('invoices').select('id, invoice_number, status, total_cents, invoice_line_items(description)').eq('patient_id', opts.patientId).order('created_at')
  if (error) throw error
  return data as { id: string; invoice_number: string; status: string; total_cents: number; invoice_line_items: { description: string }[] }[]
}

/** The account's cancellation fee (Settings -> Scheduling policies). */
async function setCancellationFee(opts: { accountId: string; cents: number | null }) {
  assertOk(await admin.from('accounts').update({ cancellation_fee_cents: opts.cents }).eq('id', opts.accountId))
  return { ok: true }
}

// --- Settings > Team --------------------------------------------------------

/** Everything the member page edits, plus whether auth has them banned. */
async function teamMemberDetail(opts: { teamMemberId: string }) {
  const row = unwrap(
    await admin
      .from('team_members')
      .select('full_name, color, role_id, is_practitioner, online_booking_enabled, business_hours, deleted_at, is_owner, user_id')
      .eq('id', opts.teamMemberId)
      .single(),
  )
  const clinics = unwrap(await admin.from('team_member_clinics').select('clinic_id, business_hours').eq('team_member_id', opts.teamMemberId))
  let bannedUntil: string | null = null
  if (row.user_id) {
    const { data } = await admin.auth.admin.getUserById(row.user_id)
    bannedUntil = (data.user as { banned_until?: string } | null)?.banned_until ?? null
  }
  const links = clinics as { clinic_id: string; business_hours: Record<string, string[][]> | null }[]
  return { ...row, clinicIds: links.map((c) => c.clinic_id), clinicHours: Object.fromEntries(links.map((c) => [c.clinic_id, c.business_hours])), bannedUntil }
}

/** Appointments imported from PracticeHub carry only the practitioner's name. */
async function createImportedAppointments(opts: { accountId: string; clinicId: string; patientId: string; practitionerName: string; count: number }) {
  const rows = Array.from({ length: opts.count }, (_, i) => {
    const starts = new Date(Date.UTC(2026, 0, 5 + i, 9))
    return {
      account_id: opts.accountId,
      clinic_id: opts.clinicId,
      patient_id: opts.patientId,
      practitioner_id: null,
      practitioner_name: opts.practitionerName,
      starts_at: starts.toISOString(),
      ends_at: new Date(starts.getTime() + 30 * 60000).toISOString(),
      status: 'completed',
    }
  })
  // In chunks: thousands of rows in one insert, each firing the appointment
  // triggers, can outlast the local statement timeout on a busy machine.
  for (let i = 0; i < rows.length; i += 500) assertOk(await admin.from('appointments').insert(rows.slice(i, i + 500)))
  return { created: opts.count }
}

/** How many appointments under an imported name are linked, and to whom. */
async function importedAppointmentsLinks(opts: { accountId: string; practitionerName: string }) {
  // Paged: a read stops at 1,000 rows, and the batch specs seed thousands.
  const out: (string | null)[] = []
  for (let from = 0; ; from += 1000) {
    const rows = unwrap(
      await admin
        .from('appointments')
        .select('practitioner_id')
        .eq('account_id', opts.accountId)
        .eq('practitioner_name', opts.practitionerName)
        .order('id')
        .range(from, from + 999),
    ) as { practitioner_id: string | null }[]
    out.push(...rows.map((r) => r.practitioner_id))
    if (rows.length < 1000) return out
  }
}

/** The newest invite on an account, as Settings > Team wrote it. */
async function latestInvite(opts: { accountId: string }) {
  const row = unwrap(
    await admin
      .from('account_invites')
      .select('id, token, email, full_name, role, role_id, is_practitioner, clinic_ids, link_practitioner_name, last_sent_at')
      .eq('account_id', opts.accountId)
      .order('created_at', { ascending: false })
      .limit(1)
      .single(),
  )
  return row
}

/** Accept an invite as a signed-in user, the way /join does. */
async function acceptInviteAs(opts: { email: string; password: string; token: string }) {
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: signInErr } = await userClient.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInErr) throw signInErr
  const { error } = await userClient.rpc('accept_invite' as never, { p_token: opts.token } as never)
  if (error) throw error
  const { data: me } = await userClient.auth.getUser()
  const member = unwrap(await admin.from('team_members').select('id, is_practitioner, role_id').eq('user_id', me.user!.id).single())
  const clinics = unwrap(await admin.from('team_member_clinics').select('clinic_id').eq('team_member_id', member.id))
  return { ...member, clinicIds: (clinics as { clinic_id: string }[]).map((c) => c.clinic_id) }
}

// --- Two-factor login ------------------------------------------------------

// RFC 6238 TOTP, the same computation an authenticator app does: HMAC-SHA1
// over the 30-second step counter, dynamically truncated to six digits.
function totpAt(secretBase32: string, time: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const ch of secretBase32.replace(/=+$/, '').toUpperCase()) {
    const v = alphabet.indexOf(ch)
    if (v < 0) continue
    bits += v.toString(2).padStart(5, '0')
  }
  const key = Buffer.alloc(Math.floor(bits.length / 8))
  for (let i = 0; i < key.length; i++) key[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2)

  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(time / 1000 / 30)))
  const hmac = createHmac('sha1', key).update(counter).digest()
  const offset = hmac[hmac.length - 1] & 0x0f
  const binary = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000
  return binary.toString().padStart(6, '0')
}

// `notCode`: wait for the next 30-second window when the current code is the
// one just used -- a spec that enrols and then signs in straight away would
// otherwise submit the same code twice, which proves nothing about the
// second step and can be refused as a replay.
async function totpCode({ secret, notCode }: { secret: string; notCode?: string }) {
  let code = totpAt(secret, Date.now())
  while (notCode && code === notCode) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    code = totpAt(secret, Date.now())
  }
  return code
}

async function setRequireTwoFactor({ accountId, required }: { accountId: string; required: boolean }) {
  assertOk(await admin.from('accounts').update({ require_two_factor: required }).eq('id', accountId))
  return null
}

// What a stolen password gets on its own: a fresh password-only (aal1)
// session going straight at PostgREST, the way an attacker would, with no
// app and no redirect in the way.
async function passwordOnlyReads({ email, password }: { email: string; password: string }) {
  const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: signInErr } = await client.auth.signInWithPassword({ email, password })
  if (signInErr) throw signInErr
  const [{ data: teamMembers }, { data: clinics }, { data: bootstrap }, { data: gate }, { data: inboxUnread }, { data: messages }] = await Promise.all([
    client.from('team_members').select('id'),
    client.from('clinics').select('id'),
    client.rpc('get_my_bootstrap'),
    client.rpc('get_my_two_factor_gate'),
    client.rpc('inbox_unread_count' as never),
    client.from('whatsapp_messages').select('id'),
  ])
  return {
    teamMembers: (teamMembers ?? []).length,
    clinics: (clinics ?? []).length,
    bootstrapTeamMember: (bootstrap as { team_member: unknown } | null)?.team_member ?? null,
    gate,
    inboxUnread,
    messages: (messages ?? []).length,
  }
}

// Puts an account live with a date already past and issues one factura, so
// its first PRODUCTION record exists -- the state in which Settings >
// VeriFactu has to refuse to move the date or leave 'live'. Straight to the
// database: the settings endpoint rightly refuses a date in the past.
async function startProductionChain({ accountId, clinicId }: { accountId: string; clinicId: string }) {
  assertOk(await admin.from('accounts').update({ verifactu_mode: 'live', verifactu_production_from: new Date(Date.now() - 60_000).toISOString() } as never).eq('id', accountId))
  const patient = unwrap(await admin.from('patients').insert({ account_id: accountId, clinic_id: clinicId, first_name: 'Primer', last_name: 'Registro' } as never).select('id').single()) as { id: string }
  const payment = unwrap(await admin.from('payments').insert({ account_id: accountId, patient_id: patient.id, amount_cents: 4400, method: 'card' } as never).select('id').single()) as { id: string }
  const factura = unwrap(
    await admin
      .from('facturas')
      .insert({ account_id: accountId, patient_id: patient.id, payment_id: payment.id, number: `F-TEST-${Date.now()}`, kind: 'simplified', description: 'Consulta', amount_cents: 4400 } as never)
      .select('id')
      .single(),
  ) as { id: string }
  const record = unwrap(await admin.from('factura_records').select('environment, previous_huella').eq('factura_id', factura.id).single()) as { environment: string; previous_huella: string | null }
  return record
}

async function verifactuSettingsOf({ accountId }: { accountId: string }) {
  return unwrap(await admin.from('accounts').select('verifactu_mode, verifactu_production_from').eq('id', accountId).single())
}

// A real PKCS#12, made the way a clinic's certificate arrives: openssl, with
// modern AES encryption. The company's NIF goes in the subject the way a
// Spanish representative certificate carries it -- "(R: B12345678)" -- so the
// settings page can check whose it is.
async function makeTestCertificate({ nif, password }: { nif: string; password: string }) {
  const { execFileSync } = await import('node:child_process')
  const { mkdtempSync, readFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'p12-'))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '400', '-subj', `/CN=PRUEBA TEST (R: ${nif})/O=Clinica Prueba SL`], { stdio: 'ignore' })
  execFileSync('openssl', ['pkcs12', '-export', '-inkey', join(dir, 'k.pem'), '-in', join(dir, 'c.pem'), '-out', join(dir, 'c.p12'), '-passout', `pass:${password}`, '-keypbe', 'AES-256-CBC', '-certpbe', 'AES-256-CBC', '-macalg', 'sha256'], { stdio: 'ignore' })
  return readFileSync(join(dir, 'c.p12')).toString('base64')
}

async function setClinicFiscal({ clinicId, taxId, legalName }: { clinicId: string; taxId: string; legalName: string }) {
  assertOk(await admin.from('clinics').update({ tax_id: taxId, legal_name: legalName } as never).eq('id', clinicId))
  return null
}

// Straight to the database: the settings endpoint is covered by its own spec,
// and a spec about what a factura LOOKS like should not depend on it.
async function setVerifactuMode({ accountId, mode }: { accountId: string; mode: 'off' | 'test' }) {
  assertOk(await admin.from('accounts').update({ verifactu_mode: mode } as never).eq('id', accountId))
  return null
}

// Which account is the VeriFactu platform (verifactu_platform, one row at
// most). null clears it, so a spec leaves the environment as it found it --
// a fresh database has no platform, and the "Who sends" choice is then not
// offered to anyone.
async function setVerifactuPlatform({ accountId }: { accountId: string | null }) {
  assertOk(await admin.from('verifactu_platform').delete().eq('singleton', true))
  if (accountId) assertOk(await admin.from('verifactu_platform').insert({ account_id: accountId } as never))
  return null
}

async function verifactuDelegationOf({ accountId }: { accountId: string }) {
  const { data } = await admin.from('verifactu_delegations').select('route, accepted_at, accepted_by, signed_document_name, signer_name, returned_at, return_reason').eq('account_id', accountId).maybeSingle()
  return data ?? null
}

/**
 * A small clinic's worth of history for the report and dashboard figures
 * specs, generated by scripts/lib/report-dataset.mjs against a fixed `now`
 * (the spec freezes the browser's Date to the same instant), so every figure
 * is the same on every run and every day.
 *
 * Adds what the reports need around the owner: two Practitioner-role members
 * (reports_own_only, dashboard_scope own, patients_scope own, no Inbox), one
 * Front desk member (the whole clinic, with the Inbox), and a second clinic.
 */
async function seedReportDataset(opts: { accountId: string; clinicId: string; ownerTeamMemberId: string; nowIso: string }) {
  const { accountId, clinicId, ownerTeamMemberId } = opts
  assertOk(await admin.from('subscriptions').update({ extra_professionals: 2 }).eq('account_id', accountId))
  assertOk(await admin.from('team_members').update({ is_practitioner: true, full_name: 'Olga Owner' }).eq('id', ownerTeamMemberId))
  const clinic2 = unwrap(await admin.from('clinics').insert({ account_id: accountId, name: 'Norte' }).select('id').single())
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`
  const password = 'Test1234!'
  const member = async (name: string, roleName: string, isPractitioner: boolean) => {
    const email = `${name.split(' ')[0].toLowerCase()}-${stamp}@example.test`
    const created = await createTeamMemberWithRole({ accountId, clinicId, roleName, email, password, fullName: name, isPractitioner })
    return { email, password, teamMemberId: (created as { teamMemberId: string }).teamMemberId, name }
  }
  const beatriz = await member('Beatriz Ferrando', 'Practitioner', true)
  const natacha = await member('Natacha Ruiz', 'Practitioner', true)
  const frontDesk = await member('Fina Recepción', 'Front Desk', false)
  const counts = await seedReportDataset_(admin, {
    accountId,
    clinicIds: [clinicId, clinic2.id as string],
    practitioners: [
      { id: ownerTeamMemberId, name: 'Olga Owner' },
      { id: beatriz.teamMemberId, name: beatriz.name },
      { id: natacha.teamMemberId, name: natacha.name },
    ],
    ownerTeamMemberId,
    now: new Date(opts.nowIso),
    scale: SMALL_SCALE,
    seed: 20260928,
  })
  // Every widget on everyone's dashboard, not just the default seven, so the
  // specs see all of them. 'own' still leaves the clinic-wide ones out.
  const layout = WIDGET_REGISTRY.map((w) => ({ id: randomUUID(), type: w.type, size: w.defaultSize }))
  for (const id of [ownerTeamMemberId, beatriz.teamMemberId, frontDesk.teamMemberId]) {
    assertOk(await admin.from('team_members').update({ dashboard_layout: layout } as never).eq('id', id))
  }
  return { clinic2Id: clinic2.id as string, beatriz, natacha, frontDesk, counts }
}

/**
 * The Inbox's unread count for one person, two ways: the conversation list
 * the Inbox page draws (inbox_conversations, unread and not archived by them)
 * and whatever the sidebar badge asks. They must agree.
 */
async function inboxUnreadCounts(opts: { email: string; password: string }) {
  const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: signInErr } = await client.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInErr) throw signInErr
  const { count, error } = await client
    .from('inbox_conversations')
    .select('conversation_key', { count: 'exact', head: true })
    .eq('unread_for_me', true)
    .eq('my_archived', false)
  if (error) throw error
  const { data: badge, error: rpcError } = await client.rpc('inbox_unread_count' as never)
  return { view: count ?? 0, badge: rpcError ? `error: ${rpcError.message}` : badge }
}

// Live on VeriFactu since a given instant, straight to the row: the settings
// endpoint refuses a date in the past, and the fee is about what happens once
// the date has come.
async function setVerifactuLiveSince({ accountId, since }: { accountId: string; since: string }) {
  assertOk(await admin.from('accounts').update({ verifactu_mode: 'live', verifactu_production_from: since } as never).eq('id', accountId))
  return null
}

async function setVerifactuBilledLocations({ accountId, locations }: { accountId: string; locations: number }) {
  assertOk(await admin.from('subscriptions').update({ verifactu_locations: locations } as never).eq('account_id', accountId))
  return null
}

/** What the cron would see for this account: due now, and whether it is picked up to be changed. */
async function verifactuFeeState({ accountId }: { accountId: string }) {
  const { data: due } = await admin.rpc('verifactu_fee_locations' as never, { p_account_id: accountId } as never)
  const { data: outOfSync } = await admin.rpc('verifactu_fee_out_of_sync' as never, { p_limit: 1000 } as never)
  const row = ((outOfSync ?? []) as { account_id: string; billed: number; due: number }[]).find((r) => r.account_id === accountId) ?? null
  return { due: Number(due ?? 0), outOfSync: row }
}

async function archiveClinic({ clinicId }: { clinicId: string }) {
  assertOk(await admin.from('clinics').update({ archived_at: new Date().toISOString() } as never).eq('id', clinicId))
  return null
}

// A submission as the sender would have written it, for a spec about how
// Settings > VeriFactu reads the AEAT's answers -- the AEAT itself is not
// reachable from CI. Needs one factura record to hang it on, so it issues one.
async function recordVerifactuSubmission({ accountId, clinicId, status, errorMessage }: { accountId: string; clinicId: string; status: string; errorMessage: string }) {
  const patient = unwrap(await admin.from('patients').insert({ account_id: accountId, clinic_id: clinicId, first_name: 'Envio', last_name: 'Prueba' } as never).select('id').single()) as { id: string }
  const payment = unwrap(await admin.from('payments').insert({ account_id: accountId, patient_id: patient.id, amount_cents: 4400, method: 'card' } as never).select('id').single()) as { id: string }
  const factura = unwrap(
    await admin.from('facturas').insert({ account_id: accountId, patient_id: patient.id, payment_id: payment.id, number: `F-TEST-${Date.now()}`, kind: 'simplified', description: 'Consulta', amount_cents: 4400 } as never).select('id').single(),
  ) as { id: string }
  const record = unwrap(await admin.from('factura_records').select('id').eq('factura_id', factura.id).single()) as { id: string }
  assertOk(await admin.from('factura_record_submissions').insert({ account_id: accountId, factura_record_id: record.id, attempt: 1, status, error_message: errorMessage, sent_at: new Date().toISOString() } as never))
  return null
}

/**
 * What the home-screen widget gets (get_home_widget), asked as a signed-in
 * member -- the RPC decides the view from who is calling, so the test has to
 * call it as each of them rather than through the service role.
 */
async function homeWidgetAs(opts: { email: string; password: string; accountId: string; timeZone?: string }) {
  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { error: signInErr } = await client.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInErr) throw signInErr
  const { data, error } = await client.rpc('get_home_widget', { p_account_id: opts.accountId, p_time_zone: opts.timeZone ?? 'Europe/Madrid' })
  return { data: data ?? null, error: error?.message ?? null }
}

/**
 * A widget token (issue_home_widget_token), issued from a fresh signed-in
 * session the way the app does. The session is kept so the spec can sign
 * it out again and watch the token die with it.
 */
const widgetSessions = new Map<string, { auth: { signOut(o: { scope: 'local' }): Promise<{ error: unknown }> } }>()
async function homeWidgetTokenAs(opts: { email: string; password: string }) {
  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { error: signInErr } = await client.auth.signInWithPassword({ email: opts.email, password: opts.password })
  if (signInErr) throw signInErr
  const { data, error } = await client.rpc('issue_home_widget_token' as never)
  if (error) return { token: null, error: error.message }
  widgetSessions.set(data as unknown as string, client)
  return { token: data as unknown as string, error: null }
}

/** Signs out the session a widget token came from, as the app's sign-out does. */
async function signOutHomeWidgetSession(opts: { token: string }) {
  const client = widgetSessions.get(opts.token)
  if (!client) throw new Error('No session for that widget token')
  const { error } = await client.auth.signOut({ scope: 'local' })
  if (error) throw error
  widgetSessions.delete(opts.token)
  return null
}

/** Backdates a bono sale, to put it in an earlier month. */
async function setPackagePurchasedAt(opts: { id: string; purchasedAt: string }) {
  assertOk(await admin.from('package_purchases').update({ purchased_at: opts.purchasedAt }).eq('id', opts.id))
  return null
}

/**
 * The token a password-reset email carries, minted the way the email's is.
 * generateLink sends nothing; its hashed_token is the {{ .TokenHash }} the
 * "Reset password" template puts in the link.
 */
async function recoveryTokenHash(opts: { email: string }) {
  const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email: opts.email })
  if (error) throw error
  return data.properties.hashed_token
}

/** Whether a password signs in, without touching the browser's session. */
async function passwordWorks(opts: { email: string; password: string }) {
  const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error } = await client.auth.signInWithPassword(opts)
  return !error
}

/**
 * A clinic taking visit payments from the patient app (Settings > Payments),
 * on a legacy Stripe key so the per-account webhook route accepts events
 * signed with `webhookSecret`. Nothing here reaches Stripe itself.
 */
async function enableAppPayments(opts: { accountId: string; webhookSecret: string; enabled?: boolean }) {
  assertOk(
    await admin
      .from('accounts')
      .update({ stripe_publishable_key: 'pk_test_cypress', stripe_app_payments_enabled: opts.enabled ?? true })
      .eq('id', opts.accountId),
  )
  for (const [name, value] of [
    ['stripe_secret_key', 'sk_test_cypress'],
    ['stripe_webhook_secret', opts.webhookSecret],
  ]) {
    assertOk(await admin.from('account_secrets').upsert({ account_id: opts.accountId, name, value }, { onConflict: 'account_id,name' }))
  }
  return { ok: true }
}

/** Whether the clinic lets patients pay their visits from the app. */
async function appPaymentsEnabled(opts: { accountId: string }) {
  const row = unwrap(await admin.from('accounts').select('stripe_app_payments_enabled').eq('id', opts.accountId).single()) as { stripe_app_payments_enabled: boolean }
  return row.stripe_app_payments_enabled
}

/** Every payment of a patient with the PaymentIntent behind it, oldest first. */
async function cardPaymentsFor(opts: { patientId: string }) {
  const { data, error } = await admin
    .from('payments')
    .select('id, amount_cents, method, purpose, invoice_id, stripe_payment_intent_id')
    .eq('patient_id', opts.patientId)
    .order('paid_at')
  if (error) throw error
  return data
}

// What the database recorded when this address signed up
// (20261127090000_legal_acceptances.sql).
async function legalAcceptances(email: string) {
  return unwrap(await admin.from('legal_acceptances').select('version, user_id').eq('email', email))
}

export const dbTasks = {
  'db:setPatientPhoto': setPatientPhoto,
  'db:legalAcceptances': legalAcceptances,
  'db:updateAsStaff': updateAsStaff,
  'db:tryInsertRows': tryInsertRows,
  'db:seedReportDataset': seedReportDataset,
  'db:inboxUnreadCounts': inboxUnreadCounts,
  'db:recordVerifactuSubmission': recordVerifactuSubmission,
  'db:setVerifactuMode': setVerifactuMode,
  'db:setVerifactuLiveSince': setVerifactuLiveSince,
  'db:setVerifactuBilledLocations': setVerifactuBilledLocations,
  'db:verifactuFeeState': verifactuFeeState,
  'db:archiveClinic': archiveClinic,
  'db:setVerifactuPlatform': setVerifactuPlatform,
  'db:verifactuDelegationOf': verifactuDelegationOf,
  'cert:makeTestCertificate': makeTestCertificate,
  'db:setClinicFiscal': setClinicFiscal,
  'db:verifactuSettingsOf': verifactuSettingsOf,
  'db:startProductionChain': startProductionChain,
  'totp:code': totpCode,
  'db:setRequireTwoFactor': setRequireTwoFactor,
  'db:passwordOnlyReads': passwordOnlyReads,
  'db:createStaffAccount': createStaffAccount,
  'db:recoveryTokenHash': recoveryTokenHash,
  'db:passwordWorks': passwordWorks,
  'db:createLead': createLead,
  'db:createLeadMessage': createLeadMessage,
  'db:leadAiState': leadAiState,
  'db:setGrowthAddon': setGrowthAddon,
  'db:setReceptionistAddon': setReceptionistAddon,
  'db:seedReceptionistReplies': seedReceptionistReplies,
  'db:createReceptionistNote': createReceptionistNote,
  'db:createHandoverTask': createHandoverTask,
  'db:setSubscriptionPlan': setSubscriptionPlan,
  'db:setLeadAiState': setLeadAiState,
  'db:setWhatsappPhoneNumberId': setWhatsappPhoneNumberId,
  'db:leadsByExternalId': leadsByExternalId,
  'db:connectLeadAdPage': connectLeadAdPage,
  'db:leadAdPage': leadAdPage,
  'db:leadAttribution': leadAttribution,
  'db:setInstagramAccount': setInstagramAccount,
  'db:instagramConnection': instagramConnection,
  'db:messagesOnChannel': messagesOnChannel,
  'db:setMessengerPage': setMessengerPage,
  'db:setWebchat': setWebchat,
  'db:setChannelSpend': setChannelSpend,
  'db:setStaffLanguage': setStaffLanguage,
  'db:reviewRequestsFor': reviewRequestsFor,
  'db:latestAutomationActions': latestAutomationActions,
  'db:latestAutomationRules': latestAutomationRules,
  'db:seedEmailMessage': seedEmailMessage,
  'db:emailMessage': emailMessage,
  'db:signResendWebhook': signResendWebhook,
  'db:createAutomationRule': createAutomationRule,
  'db:leadMessages': leadMessages,
  'db:setLeadDraftedThrough': setLeadDraftedThrough,
  'db:setReceptionistEnabled': setReceptionistEnabled,
  'db:setLeadDraft': setLeadDraft,
  'db:leadDraft': leadDraft,
  'db:setNewLeadNotify': setNewLeadNotify,
  'db:setPracticeHubConnection': setPracticeHubConnection,
  'db:startPracticeHubStub': startPracticeHubStub,
  'db:practiceHubStubHits': practiceHubStubHitsOf,
  'db:stopPracticeHubStub': stopPracticeHubStub,
  'db:startWebhookReceiver': startWebhookReceiver,
  'db:webhookReceiverHits': webhookReceiverHits,
  'db:webhookReceiverCalls': webhookReceiverCalls,
  'db:stopWebhookReceiver': stopWebhookReceiver,
  'db:leadEmailMessages': leadEmailMessages,
  'db:setLeadStage': setLeadStage,
  'db:sequenceRuns': sequenceRuns,
  'db:makeSequenceDue': makeSequenceDue,
  'db:createReview': createReview,
  'db:createReviewRequest': createReviewRequest,
  'db:reviewById': reviewById,
  'db:reviewRequestByToken': reviewRequestByToken,
  'db:setGoogleReviewUrl': setGoogleReviewUrl,
  'db:patientWithContacts': patientWithContacts,
  'db:patientCount': patientCount,
  'db:leadById': leadById,
  'db:leadEvents': leadEvents,
  'db:leadCount': leadCount,
  'db:createTeamMemberWithRole': createTeamMemberWithRole,
  'db:setRolePermissions': setRolePermissions,
  'db:setSubscriptionStatus': setSubscriptionStatus,
  'db:setComped': setComped,
  'db:setExtraProfessionals': setExtraProfessionals,
  'db:setExtraClinics': setExtraClinics,
  'db:setSubscriptionStripeIds': setSubscriptionStripeIds,
  'db:createLoneUser': createLoneUser,
  'db:createInvite': createInvite,
  'db:ownerIsPractitioner': ownerIsPractitioner,
  'db:ownerFirstClinic': ownerFirstClinic,
  'db:ownerClinicTypes': ownerClinicTypes,
  'db:createPatient': createPatient,
  'db:seedManyPatients': seedManyPatients,
  'db:patientByName': patientByName,
  'db:createAppointmentType': createAppointmentType,
  'db:setAppointmentTypePractitioners': setAppointmentTypePractitioners,
  'db:appointmentTypeRow': appointmentTypeRow,
  'db:deleteAppointmentType': deleteAppointmentType,
  'db:appointmentTypesFor': appointmentTypesFor,
  'db:setAppointmentTypeOverride': setAppointmentTypeOverride,
  'db:setReceptionistTypes': setReceptionistTypes,
  'db:setStripePublishableKey': setStripePublishableKey,
  'db:createServiceProduct': createServiceProduct,
  'db:liveBalance': liveBalance,
  'db:deleteServiceProduct': deleteServiceProduct,
  'db:chargeService': chargeService,
  'db:addInvoiceLine': addInvoiceLine,
  'db:invoicesForAppointment': invoicesForAppointment,
  'db:bookingMoneyFor': bookingMoneyFor,
  'db:setInvoiceTotal': setInvoiceTotal,
  // Any signed-in user, staff included: the name is historical.
  'db:callRpcAs': callRpcAsPatient,
  'db:enableOnlineBooking': enableOnlineBooking,
  'db:enableEmailConfirmations': enableEmailConfirmations,
  'db:createInvoice': createInvoice,
  'db:createPayment': createPayment,
  'db:seedManyPayments': seedManyPayments,
  'db:seedCompletedVisits': seedCompletedVisits,
  'db:createCarePlan': createCarePlan,
  'db:nextInvoiceNumber': nextInvoiceNumber,
  'db:deleteInvoice': deleteInvoice,
  'db:paymentById': paymentById,
  'db:createPackageTemplate': createPackageTemplate,
  'db:createFactura': createFactura,
  'db:setPatientNif': setPatientNif,
  'db:patientInvoiceEmail': patientInvoiceEmail,
  'db:setPatientContactFlags': setPatientContactFlags,
  'db:setPatientTutor': setPatientTutor,
  'db:setPatientMarketing': setPatientMarketing,
  'db:patientMarketing': patientMarketing,
  'db:linkFamily': linkFamily,
  'db:listByName': listByName,
  'db:segmentByName': segmentByName,
  'db:listMembers': listMembers,
  'db:audience': audience,
  'db:refreshSegmentMembers': refreshSegmentMembers,
  'db:patientMergeFields': patientMergeFields,
  'db:createPatientDoc': createPatientDoc,
  'db:createDocTemplate': createDocTemplate,
  'db:commsSettingsOf': commsSettingsOf,
  'db:uploadDocImage': uploadDocImage,
  'db:patientDocFields': patientDocFields,
  'db:createPatientFile': createPatientFile,
  'db:storePatientFile': storePatientFile,
  'db:patientFileStored': patientFileStored,
  'db:removePatientFileAsStaff': removePatientFileAsStaff,
  'db:issueReceiptNumber': issueReceiptNumber,
  'db:selectRows': selectRows,
  'db:setSmsClinic': setSmsClinic,
  'db:addVisitNote': addVisitNote,
  'db:setPatientClinical': setPatientClinical,
  'db:createAccountCredit': createAccountCredit,
  'db:paymentsFor': paymentsFor,
  'db:creditsFor': creditsFor,
  'db:stripeScheduleState': stripeScheduleState,
  'db:auditLogFor': auditLogFor,
  'db:facturasFor': facturasFor,
  'db:createFacturaWithoutTax': createFacturaWithoutTax,
  'db:huellaFor': huellaFor,
  'db:facturaRecordsFor': facturaRecordsFor,
  'db:tryMarkFacturaAnnulled': tryMarkFacturaAnnulled,
  'db:runEvents': runEvents,
  'db:setAutomationActionConfig': setAutomationActionConfig,
  'db:updateClinic': updateClinic,
  'db:createClinic': createClinic,
  'db:tryChangeFacturaIssuer': tryChangeFacturaIssuer,
  'db:verifyFacturaChain': verifyFacturaChain,
  'db:awaitingAeat': awaitingAeat,
  'db:indicadorMultiplesOt': indicadorMultiplesOt,
  'db:accountCount': accountCount,
  'db:awaitingAeatAs': awaitingAeatAs,
  'db:recordAeatSubmission': recordAeatSubmission,
  'db:releaseParkedRecords': releaseParkedRecords,
  'db:verifyFacturaChainAs': verifyFacturaChainAs,
  'db:rebuildFacturaHuellas': rebuildFacturaHuellas,
  'db:tryMutateFacturaRecord': tryMutateFacturaRecord,
  'db:nextFacturaNumber': nextFacturaNumber,
  'db:settleImportedInvoices': settleImportedInvoices,
  'db:invoiceById': invoiceById,
  'db:invoiceStatusByRef': invoiceStatusByRef,
  'db:createImportedInvoice': createImportedInvoice,
  'db:createImportedPayment': createImportedPayment,
  'db:createPackagePurchase': createPackagePurchase,
  'db:callPublicBookingAsAnon': callPublicBookingAsAnon,
  'db:callPublicBookingConcurrently': callPublicBookingConcurrently,
  'db:createAvailabilityBlock': createAvailabilityBlock,
  'db:requestConcurrently': requestConcurrently,
  'db:callRpcAsAnon': callRpcAsAnon,
  'db:setAppointmentTypeBookingRules': setAppointmentTypeBookingRules,
  'db:givePatientAppLogin': givePatientAppLogin,
  'db:setPatientCancel': setPatientCancel,
  'db:accessTokenFor': accessTokenFor,
  'db:callRpcAsPatient': callRpcAsPatient,
  'db:selectAsUser': selectAsUser,
  'db:teamMessagesVisibleTo': teamMessagesVisibleTo,
  'db:setPatientAppReschedule': setPatientAppReschedule,
  'db:setTeamMemberBookingFlags': setTeamMemberBookingFlags,
  'db:assignExercise': assignExercise,
  'db:createExercises': createExercises,
  'db:setExerciseReminder': setExerciseReminder,
  'db:exerciseReminderState': exerciseReminderState,
  'db:setTeamMemberTheme': setTeamMemberTheme,
  'db:sharePackageWith': sharePackageWith,
  'db:packageSessionEffects': packageSessionEffects,
  'db:insertDuplicateSession': insertDuplicateSession,
  'db:claimInstagramId': claimInstagramId,
  'db:usePackageSession': usePackageSession,
  'db:createWhatsappMessage': createWhatsappMessage,
  'db:createPatientAppMessage': createPatientAppMessage,
  'db:holdReceptionistLease': holdReceptionistLease,
  'db:receptionistLease': receptionistLease,
  'db:createStoredReplyDraft': createStoredReplyDraft,
  'db:setPatientHandedOver': setPatientHandedOver,
  'db:patientHandedOverAt': patientHandedOverAt,
  'db:setPatientAiPaused': setPatientAiPaused,
  'db:patientAiPausedBy': patientAiPausedBy,
  'db:storedReplyDraft': storedReplyDraft,
  'db:seedWhatsappReplyScenario': seedWhatsappReplyScenario,
  'db:createAppointment': createAppointment,
  'db:setStickyNote': setStickyNote,
  'db:seedBusyWeek': seedBusyWeek,
  'db:createReschedule': createReschedule,
  'db:createWaitlistEntry': createWaitlistEntry,
  'db:waitlistEntryById': waitlistEntryById,
  'db:createRoom': createRoom,
  'db:raiseTeamAlert': raiseTeamAlert,
  'db:deleteRooms': deleteRooms,
  'db:setTeamMemberHours': setTeamMemberHours,
  'db:setRecallState': setRecallState,
  'db:addClinic': addClinic,
  'db:linkTeamMemberToClinic': linkTeamMemberToClinic,
  'db:teamMemberLocationHours': teamMemberLocationHours,
  'db:recallState': recallState,
  'db:recallAssignment': recallAssignment,
  'db:setRecallAssignment': setRecallAssignment,
  'db:accountRecallAssignee': accountRecallAssignee,
  'db:setRecallAssigneeDefault': setRecallAssigneeDefault,
  'db:teamMemberById': teamMemberById,
  'db:teamMemberDetail': teamMemberDetail,
  'db:createImportedAppointments': createImportedAppointments,
  'db:importedAppointmentsLinks': importedAppointmentsLinks,
  'db:latestInvite': latestInvite,
  'db:acceptInviteAs': acceptInviteAs,
  'db:clinicRow': clinicRow,
  'db:clinicClosures': clinicClosures,
  'db:seedInboxConversations': seedInboxConversations,
  'db:inboxAssignment': inboxAssignment,
  'db:messagesFromNumber': messagesFromNumber,
  'db:setAppointmentStatus': setAppointmentStatus,
  'db:appointmentTasks': appointmentTasks,
  'db:setConfirmationStatus': setConfirmationStatus,
  'db:moveAppointment': moveAppointment,
  'db:checkInAppointment': checkInAppointment,
  'db:setLeadPipelineSettings': setLeadPipelineSettings,
  'db:setCancellationFee': setCancellationFee,
  'db:invoicesFor': invoicesFor,
  'db:appointmentById': appointmentById,
  'db:inboundMessages': inboundMessages,
  'db:setWhatsappAppSecret': setWhatsappAppSecret,
  'db:createApiToken': createApiToken,
  'db:signWhatsappBody': signWhatsappBody,
  'db:addPatientContactNumber': addPatientContactNumber,
  'db:staffPushPreferences': staffPushPreferences,
  'db:logContact': logContact,
  'db:patientContactNumbers': patientContactNumbers,
  'db:clearWhatsappAppSecret': clearWhatsappAppSecret,
  'db:setAccountSecret': setAccountSecret,
  'db:accountSecretOf': accountSecretOf,
  'db:accountWhatsappConnection': accountWhatsappConnection,
  'db:messagingTokenColumnsOf': messagingTokenColumnsOf,
  'db:setWhatsappBusinessAccount': setWhatsappBusinessAccount,
  'db:setBookingTextOverrides': setBookingTextOverrides,
  'db:bookingAndWhatsappSettingsOf': bookingAndWhatsappSettingsOf,
  'db:setAccountWhatsappToken': setAccountWhatsappToken,
  'db:startMetaGraphStub': startMetaGraphStub,
  'db:stopMetaGraphStub': stopMetaGraphStub,
  'db:metaGraphStubSends': metaGraphStubSendsOf,
  'db:metaGraphStubFlowCalls': async () => metaGraphStubFlowCalls,
  'db:metaGraphStubSubscriptions': metaGraphStubSubscriptionsOf,
  'db:metaGraphStubTemplateCreates': metaGraphStubTemplateCreatesOf,
  'db:setAutomaticMessages': setAutomaticMessages,
  'db:appointmentMessageState': appointmentMessageState,
  'db:readAsStaff': readAsStaff,
  'db:rolePermissions': rolePermissions,
  'db:writeAsStaff': writeAsStaff,
  'db:settingsWriteAsStaff': settingsWriteAsStaff,
  'db:selectAsStaff': selectAsStaff,
  'db:rpcAsStaff': rpcAsStaff,
  'db:storageSignAsUser': storageSignAsUser,
  'db:storageObjectExists': storageObjectExists,
  'db:storePosturePhotos': storePosturePhotos,
  'db:insertRows': insertRows,
  'db:updateRows': updateRows,
  'db:deleteRows': deleteRows,
  'db:practiceHubStubLastKey': practiceHubStubLastKeyOf,
  'db:practiceHubKeyColumn': practiceHubKeyColumnOf,
  'db:roleByName': roleByName,
  'db:roleIdsOf': roleIdsOf,
  'db:packagePurchasesFor': packagePurchasesFor,
  'db:setPatientTags': setPatientTags,
  'db:patientTags': patientTags,
  'db:createMembershipTemplate': createMembershipTemplate,
  'db:membershipTemplatesFor': membershipTemplatesFor,
  'db:createReferralSource': createReferralSource,
  'db:bookingAttribution': bookingAttribution,
  'db:homeWidgetAs': homeWidgetAs,
  'db:homeWidgetTokenAs': homeWidgetTokenAs,
  'db:signOutHomeWidgetSession': signOutHomeWidgetSession,
  'db:setPackagePurchasedAt': setPackagePurchasedAt,
  'db:enableAppPayments': enableAppPayments,
  'db:appPaymentsEnabled': appPaymentsEnabled,
  'db:cardPaymentsFor': cardPaymentsFor,
}

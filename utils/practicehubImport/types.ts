import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import type { PracticeHubLocationResult } from '~/utils/importJobReport'

// The shapes every PracticeHub import step shares when it runs on the server
// (server/utils/importJobs.ts), the way utils/quirocitasImport.ts runs
// Quirocitas.
//
// A job first READS PracticeHub's Classic API into import_snapshots -- every
// list below, page by page, de-duplicated by id the way usePracticeHubApi's
// fetchAll does it -- and each step then PLANS from that copy against what is
// already in QuiroFlow, and APPLIES the plan in chunks a slice can stop
// between. A step run twice finds what it wrote the first time by its
// PracticeHub reference and writes only what is missing or changed, which is
// what lets a slice that runs out of time simply plan again next time.
//
// Everything here runs with the service role, so every QuiroFlow read is
// scoped to the account BY HAND (`.eq('account_id', ctx.accountId)`): RLS is
// not there to do it, and a read without it would plan one clinic's import
// against another clinic's rows.

export type PracticeHubStepKind =
  | 'patients' | 'appointment_types' | 'appointments' | 'products' | 'ledger' | 'bonos'
  | 'treatment_notes' | 'care_plans' | 'patient_logs' | 'sticky_notes' | 'custom_form_responses' | 'exercises'
  | 'profile_photos' | 'file_attachments'

// The order a full sync runs them in, which is the order they depend on each
// other: every step finds its patient by patients.external_reference;
// appointment types re-point visits by the appointment's reference, so it
// runs after Appointments has written them; the ledger links invoices to
// visits; and settle_imported_invoices pools family bonos through
// package_purchase_shares, which Bonos writes -- so Bonos settles again after
// it has written shares (see the Bonos planner). Products needs nothing at
// all, and comes early because it is quick. The clinical steps only need
// their patient, and Exercises only theirs. Photos and files go last: they download every byte, and the
// rest is useful to the clinic sooner.
export const PRACTICEHUB_STEPS: PracticeHubStepKind[] = [
  'patients', 'appointments', 'appointment_types', 'products', 'ledger', 'bonos',
  'treatment_notes', 'care_plans', 'patient_logs', 'sticky_notes', 'custom_form_responses', 'exercises',
  'profile_photos', 'file_attachments',
]

// Every list a step plans from. The read walks them in this order, all from
// the Classic API except PRACTICEHUB_V3_LISTS. /files is not here: its signed
// download links expire within the hour, so a copy of them is useless by the
// time a later slice reaches it.
export const PRACTICEHUB_LISTS = [
  '/practitioners',
  '/referral_sources',
  '/appointment_types',
  '/billable_items',
  '/payment_methods',
  '/patients',
  '/appointments',
  '/invoices',
  '/payments',
  '/patient_packages',
  '/clinical_notes',
  '/care_plans',
  '/patient_logs',
  '/custom_form_responses',
  '/v3/patients',
  // Classic's exercise library and every patient's exercises, in one list
  // (utils/practicehubImport/exercises.ts). Last, for the same reason as
  // '/v3/patients' above: a read under way keeps its place by index.
  '/exercises',
  // 2.0's rooms (its "resources": the rooms, tables or benches of a
  // location's calendar), so each visit can come in with its room
  // (utils/practicehubImport/rooms.ts). Last, for the same reason again.
  '/v3/resources',
  // 2.0's locations: each one's name, so the appointments at a location go to
  // the clinic of that name (utils/practicehubImport/locations.ts). Last, for
  // the same reason again.
  '/v3/locations',
  // 2.0's deleted_entities: what was deleted in PracticeHub, and when, so a
  // visit deleted there stops being a booking here (./appointments.ts). Last,
  // for the same reason again.
  '/v3/deleted_entities',
] as const
export type PracticeHubListPath = (typeof PRACTICEHUB_LISTS)[number] | '/files'

// The lists each step's planner reads from the copy, and the only ones a
// slice of that step loads. The copy is the whole clinic, and a slice used to
// load all of it to plan one step: a clinic of 33,342 appointments had 77 MB
// of pages (18 MB of them form responses, 11 MB patient logs), loaded and
// parsed again on every slice of the Appointments step, which needs 23 MB of
// it. No slice got through that and its plan inside a function's 60 seconds
// and memory, so the step was cut off four times running and the import
// failed having written 300 of the appointments (24 Nov 2026).
//
// A list missing here is not loaded, and practiceHubList then throws rather
// than planning against nothing; a list read with `snapshot.lists[...]`
// because it may be absent (2.0's) would instead go quietly missing, which is
// what tests/unit/practicehub-step-lists.test.ts guards against by reading
// each planner's source.
export const PRACTICEHUB_STEP_LISTS: Record<PracticeHubStepKind, readonly PracticeHubListPath[]> = {
  patients: ['/patients', '/practitioners', '/referral_sources', '/v3/patients'],
  appointments: ['/appointments', '/patients', '/practitioners', '/appointment_types', '/v3/resources', '/v3/locations', '/v3/deleted_entities'],
  appointment_types: ['/appointment_types', '/appointments', '/billable_items'],
  products: ['/billable_items'],
  ledger: ['/patients', '/invoices', '/payments', '/payment_methods'],
  bonos: ['/patients', '/patient_packages'],
  treatment_notes: ['/patients', '/clinical_notes'],
  care_plans: ['/patients', '/care_plans', '/appointment_types'],
  patient_logs: ['/patients', '/patient_logs'],
  sticky_notes: ['/patients'],
  custom_form_responses: ['/patients', '/custom_form_responses'],
  exercises: ['/patients', '/exercises'],
  profile_photos: ['/patients'],
  file_attachments: ['/patients', '/files'],
}

// Steps whose list carries pre-signed S3 download links, which expire well
// within the hour: a copy read at the start of a long job is useless by the
// time the step reaches it. So the job reads THIS list again, fresh, right
// before the step -- and again whenever a download says its link has expired
// (the step's apply returns linksExpired) or the fresh copy grows old. The
// step then finds it in snapshot.lists like any other.
export const PRACTICEHUB_LINK_LISTS: Partial<Record<PracticeHubStepKind, PracticeHubListPath>> = {
  profile_photos: '/patients',
  file_attachments: '/files',
}

// Read from PracticeHub 2.0's API (the phk_ key) instead: Classic has no
// /billable_items, and only 2.0's carries the amounts appointment types are
// priced from (utils/practicehubTypePrices.ts) -- and the only one that says
// which items are products (utils/practicehubImport/products.ts). A clinic
// with no 2.0 key saved gets no such list in its copy, and the steps that
// want it say so.
//
// '/v3/patients' is 2.0's own /patients, kept beside Classic's rather than
// instead of it: every step is written against Classic's records, and 2.0's
// are read for the one thing only they carry -- `government_number`, the
// "Social security number" box on the patient file, which is where a Spanish
// clinic keeps the DNI/NIE. Classic's /patients does not send it at all, so a
// clinic of 327 patients with 135 of them filled in arrived with none
// (23 Nov 2026). It is last in the list so that a read already under way when
// this shipped keeps its place by index.
//
// '/v3/resources' is 2.0's /resources: each room's name and location. A
// Classic appointment carries only `resource_id` and `location_id`, and the
// Classic endpoint that would name them is not documented anywhere a clinic's
// key can read, so the names come from 2.0.
//
// '/v3/locations' is 2.0's /locations: each location's name. Optional in the
// read (PRACTICEHUB_OPTIONAL_LISTS): the locations' visits and rooms say
// enough to choose a clinic for each, so a refusal leaves it out of the copy.
//
// '/v3/deleted_entities' is 2.0's tombstone feed: a row for each patient and
// appointment deleted in PracticeHub (`entity_type` 'patient' or
// 'appointment', `entity_id` the same number Classic gives the record,
// `deleted_at`). Read live on 11 Dec 2026, it also holds deletions made in
// Classic, back to 2024 -- but the docs promise only 2.0's, so it can say
// "this was deleted" and its silence still says nothing. Optional, like
// '/v3/locations', and incremental (PRACTICEHUB_V3_INCREMENTAL).
export const PRACTICEHUB_V3_LISTS: ReadonlySet<PracticeHubListPath> = new Set<PracticeHubListPath>(['/billable_items', '/v3/patients', '/v3/resources', '/v3/locations', '/v3/deleted_entities'])

/** Where a list is asked for in 2.0's API when that is not its name in the copy. */
export const PRACTICEHUB_V3_API_PATHS: Partial<Record<PracticeHubListPath, string>> = { '/v3/patients': '/patients', '/v3/resources': '/resources', '/v3/locations': '/locations', '/v3/deleted_entities': '/deleted_entities' }

/**
 * 2.0 lists the read leaves out of the copy when 2.0 refuses them, rather
 * than failing the whole read.
 */
export const PRACTICEHUB_OPTIONAL_LISTS: ReadonlySet<PracticeHubListPath> = new Set<PracticeHubListPath>(['/v3/locations', '/v3/deleted_entities'])

/**
 * How a 2.0 list is sorted when it is not by `created_at`: null for none at
 * all (its /locations declares no sortable field).
 */
export const PRACTICEHUB_V3_SORT: Partial<Record<PracticeHubListPath, string | null>> = { '/v3/locations': null, '/v3/deleted_entities': 'deleted_at:asc' }

/**
 * 2.0 lists read incrementally, and the UTC stamp each is filtered on. The
 * read starts from what the last finished copy held, asks PracticeHub only
 * for records with `<stamp>=gte:<watermark>`, walking by cursor in that
 * order, and leaves as the next watermark the moment it started reading the
 * list, less a few minutes (practiceHubWatermark), as PracticeHub advises:
 * a record stamped while the walk was under way is asked for again next time
 * rather than missed. A record seen twice is one record: the copy keeps one
 * per id.
 *
 * Only for a list that never changes a record it has already given, which
 * the tombstone feed is. A list whose records change (patients, visits)
 * cannot be done this way while every step plans from the whole list: a
 * record the filter misses -- PracticeHub not moving `updated_at` for some
 * change -- would stay wrong in the copy for good.
 */
export const PRACTICEHUB_V3_INCREMENTAL: Partial<Record<PracticeHubListPath, string>> = { '/v3/deleted_entities': 'deleted_at' }

/** How far back of its own start a read sets the next watermark. */
export const PRACTICEHUB_WATERMARK_OVERLAP_MS = 5 * 60_000

/** The next watermark for a read that started at `startedAt` (ms): UTC to the second, ending in Z, as 2.0 filters take it. */
export function practiceHubWatermark(startedAt: number): string {
  return new Date(startedAt - PRACTICEHUB_WATERMARK_OVERLAP_MS).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

export interface PracticeHubSnapshot {
  /** When the read that made this copy finished. */
  readAt: string
  baseUrl: string
  lists: Partial<Record<PracticeHubListPath, unknown[]>>
}

/** One list out of the copy. Throws when the read never finished it, rather than planning against an empty list -- an empty /payments would read as "no money was ever taken". */
export function practiceHubList<T>(snapshot: PracticeHubSnapshot, path: PracticeHubListPath): T[] {
  const rows = snapshot.lists[path]
  if (!rows) throw new Error(`The copy read from PracticeHub has no ${path}. Read PracticeHub again.`)
  return rows as T[]
}

// The same shape as QuirocitasPlan, so the job runner and the preview screens
// treat both sources alike.
export interface PracticeHubPlan {
  stats: { label: string; value: number | string; tone?: 'good' | 'plain' }[]
  columns: { key: string; label: string; wrap?: boolean }[]
  rows: Record<string, string>[]
  warnings: string[]
  /** Units of work Apply will do, for its progress bar. */
  total: number
  /** Appointments only: each PracticeHub location, and the clinic its visits go into. */
  locations?: PracticeHubLocationResult[]
  /**
   * Writes the plan. Calls `progress` with the units done so far, and checks
   * `shouldStop` between chunks: when it says stop, return what was written
   * so far -- the next slice plans again and finds only what is left.
   */
  apply(progress: (done: number) => void, shouldStop: () => boolean): Promise<{
    written: number
    errors: string[]
    linksExpired?: boolean
    /**
     * Work done that finished nothing yet: chunks of a large file copied
     * (ctx.files.copyLarge). Counts as progress, so a step spending several
     * slices on one big file is not stopped as "made no progress".
     */
    progressed?: number
    /** Something was left part-way for the next slice even though this one did not run out of time. */
    more?: boolean
  }>
}

/** Thrown by ctx.files.fetch when PracticeHub's S3 refuses a link because it has expired (it answers 403). */
export class PracticeHubLinkExpired extends Error {
  constructor() { super('That file link has expired') }
}

/**
 * What a step that copies bytes is handed by the server (null in a preview,
 * which never downloads anything). The job's link handling is described at
 * PRACTICEHUB_LINK_LISTS: a step that meets PracticeHubLinkExpired stops,
 * returns `linksExpired: true` without counting those files as errors, and is
 * run again with fresh links.
 */
export interface PracticeHubFileServices {
  /** Downloads one pre-signed PracticeHub S3 link (https, *.amazonaws.com only). Throws PracticeHubLinkExpired on an expired link. */
  fetch(url: string): Promise<{ bytes: Uint8Array; contentType: string | null }>
  /** What /api/patients/files/compress does for a browser upload: re-encode and thumbnail a stored patient_files row (processStoredPatientFile). */
  compressFile(fileId: string): Promise<unknown>
  /** A profile photo made the size and format the browser importer stores (it shrinks on a canvas); null when the bytes are not an image. */
  shrinkPhoto(bytes: Uint8Array): Promise<{ bytes: Uint8Array; contentType: string } | null>
  /**
   * Copies one file too big to hold in a function's memory straight from
   * PracticeHub's S3 into Storage, a few MB at a time, picking up where an
   * earlier call left it. Copies until `shouldStop` says so; `done: false`
   * means call again (next slice) with the same file. Throws
   * PracticeHubLinkExpired like `fetch`, and PracticeHubFileTooLarge when
   * Storage will not take a file that size at all.
   */
  copyLarge?(file: PracticeHubLargeCopy, shouldStop: () => boolean): Promise<{ done: true } | { done: false; moved: number }>
}

/** One file for PracticeHubFileServices.copyLarge. */
export interface PracticeHubLargeCopy {
  /** PracticeHub's file id: what the copy so far is remembered under. */
  phId: number | string
  url: string
  storagePath: string
  contentType: string
}

/** Storage refused a file for its size: the project's upload limit is below it. */
export class PracticeHubFileTooLarge extends Error {
  readonly bytes: number
  constructor(bytes: number) {
    super(`File of ${Math.round(bytes / 1048576)} MB is above Storage's upload limit`)
    this.bytes = bytes
  }
}

export interface PracticeHubImportContext {
  /** The service-role client. RLS does not scope anything: filter by accountId on every read. */
  supabase: SupabaseClient<Database>
  accountId: string
  /**
   * The clinic new patients go into (the browser importer's clinic dropdown),
   * and appointments at a PracticeHub location with no other clinic
   * (./locations.ts).
   */
  clinicId: string | null
  /** import_jobs.options.locationClinics: PracticeHub location id -> clinic id, as chosen in Settings > Import. */
  locationClinics?: Record<string, string> | null
  /** accounts.default_phone_country: the country for a number PracticeHub gives none for. */
  defaultPhoneCountry: string
  t: (en: string, es: string) => string
  /** Downloads, compression and photo shrinking. Null in a preview or dry run: plan, never fetch. */
  files: PracticeHubFileServices | null
}

export type PracticeHubStepPlanner = (ctx: PracticeHubImportContext, snapshot: PracticeHubSnapshot) => Promise<PracticeHubPlan>

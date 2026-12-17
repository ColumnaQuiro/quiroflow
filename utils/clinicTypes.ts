// What kind of clinic an account is (accounts.clinic_types), and what each
// kind starts with. Asked once, at the third step of the sign-up; the canvas
// "Tipo de clínica — qué se enseña a cada profesión" (AegJeeBE…) is the
// source for everything below.
//
// A clinic can be several kinds at once. Where the kinds disagree, the one
// earlier in CLINIC_TYPE_KEYS decides the words (the canvas's preview takes
// the first ticked in list order), and everything any of them uses is
// switched on.
//
// Strings are `{ en, es }` pairs so check:i18n collects them; callers pass
// them through t(pair.en, pair.es).

export const CLINIC_TYPE_KEYS = ['chiropractic', 'physiotherapy', 'osteopathy', 'podiatry', 'psychology', 'nutrition', 'other'] as const
export type ClinicTypeKey = (typeof CLINIC_TYPE_KEYS)[number]

interface Words {
  en: string
  es: string
}

export interface ClinicTypeProfile {
  key: ClinicTypeKey
  label: Words
  /** The visit most of the diary is made of: "Ajuste", "Sesión", "Consulta". */
  visit: Words
  /** The first one, which a new patient books. */
  firstVisit: Words
  /** What the person treating is called. */
  professional: Words
  /** Starting lengths, in minutes, of the first visit and the usual one. */
  firstVisitMinutes: number
  visitMinutes: number
}

export const CLINIC_TYPE_PROFILES: Record<ClinicTypeKey, ClinicTypeProfile> = {
  chiropractic: {
    key: 'chiropractic',
    label: { en: 'Chiropractic', es: 'Quiropráctica' },
    visit: { en: 'Adjustment', es: 'Ajuste' },
    firstVisit: { en: 'First visit', es: 'Primera visita' },
    professional: { en: 'chiropractor', es: 'quiropráctico' },
    firstVisitMinutes: 45,
    visitMinutes: 15,
  },
  physiotherapy: {
    key: 'physiotherapy',
    label: { en: 'Physiotherapy', es: 'Fisioterapia' },
    visit: { en: 'Session', es: 'Sesión' },
    firstVisit: { en: 'First session', es: 'Primera sesión' },
    professional: { en: 'physiotherapist', es: 'fisioterapeuta' },
    firstVisitMinutes: 60,
    visitMinutes: 45,
  },
  osteopathy: {
    key: 'osteopathy',
    label: { en: 'Osteopathy', es: 'Osteopatía' },
    visit: { en: 'Session', es: 'Sesión' },
    firstVisit: { en: 'First session', es: 'Primera sesión' },
    professional: { en: 'osteopath', es: 'osteópata' },
    firstVisitMinutes: 60,
    visitMinutes: 45,
  },
  podiatry: {
    key: 'podiatry',
    label: { en: 'Podiatry', es: 'Podología' },
    visit: { en: 'Consultation', es: 'Consulta' },
    firstVisit: { en: 'First consultation', es: 'Primera consulta' },
    professional: { en: 'podiatrist', es: 'podólogo' },
    firstVisitMinutes: 45,
    visitMinutes: 30,
  },
  psychology: {
    key: 'psychology',
    label: { en: 'Psychology', es: 'Psicología' },
    visit: { en: 'Session', es: 'Sesión' },
    firstVisit: { en: 'First session', es: 'Primera sesión' },
    professional: { en: 'psychologist', es: 'psicólogo' },
    firstVisitMinutes: 60,
    visitMinutes: 50,
  },
  nutrition: {
    key: 'nutrition',
    label: { en: 'Nutrition', es: 'Nutrición' },
    visit: { en: 'Consultation', es: 'Consulta' },
    firstVisit: { en: 'First consultation', es: 'Primera consulta' },
    professional: { en: 'nutritionist', es: 'nutricionista' },
    firstVisitMinutes: 60,
    visitMinutes: 45,
  },
  other: {
    key: 'other',
    label: { en: 'Another kind', es: 'Otra' },
    visit: { en: 'Visit', es: 'Visita' },
    firstVisit: { en: 'First visit', es: 'Primera visita' },
    professional: { en: 'practitioner', es: 'profesional' },
    firstVisitMinutes: 45,
    visitMinutes: 30,
  },
}

/** The keys picked, in list order and once each, whatever order they were ticked in. */
export function orderedClinicTypes(picked: readonly string[]): ClinicTypeKey[] {
  return CLINIC_TYPE_KEYS.filter((k) => picked.includes(k))
}

export interface StartingAppointmentType {
  name: Words
  durationMinutes: number
  /** appointment_types.stage, which Statistics counts by. */
  stage: 'first_visit' | 'adjustment'
}

/**
 * The appointment types a new account starts with: a first visit and the
 * usual one for each kind ticked, without repeating a name two kinds share
 * (physiotherapy and osteopathy both start with "Sesión"). Every first visit
 * comes before every usual one, the order a new clinic books them in.
 *
 * The usual visit takes the 'adjustment' stage whatever it is called: that
 * stage is the Statistics bucket for the ordinary treatment visit.
 */
export function startingAppointmentTypes(picked: readonly string[]): StartingAppointmentType[] {
  const profiles = orderedClinicTypes(picked).map((k) => CLINIC_TYPE_PROFILES[k])
  const seen = new Set<string>()
  const out: StartingAppointmentType[] = []
  const add = (row: StartingAppointmentType) => {
    if (seen.has(row.name.es)) return
    seen.add(row.name.es)
    out.push(row)
  }
  for (const p of profiles) add({ name: p.firstVisit, durationMinutes: p.firstVisitMinutes, stage: 'first_visit' })
  for (const p of profiles) add({ name: p.visit, durationMinutes: p.visitMinutes, stage: 'adjustment' })
  return out
}

export interface ClinicTypeModule {
  key: string
  label: Words
  /** 'extra': a paid add-on. 'soon': on the canvas, not built yet. */
  note?: 'extra' | 'soon'
}

// The canvas's matrix, top to bottom. Which kinds switch each one on.
const MODULES: (ClinicTypeModule & { for: readonly ClinicTypeKey[] | 'all' })[] = [
  { key: 'billing', label: { en: 'Bonos, payments and invoices', es: 'Bonos, cobros y facturas' }, for: 'all' },
  { key: 'forms', label: { en: 'Forms and consents', es: 'Formularios y consentimientos' }, for: 'all' },
  // The canvas leaves the plan off for "Otra"; it cannot be switched off yet
  // (phase 1 switches only the four below), so it is listed for everyone
  // rather than promised away.
  { key: 'plan', label: { en: 'Treatment plan', es: 'Plan de tratamiento' }, for: 'all' },
  { key: 'pain', label: { en: 'Pain on arrival (0 to 10)', es: 'Dolor al llegar (0 a 10)' }, for: ['chiropractic', 'physiotherapy', 'osteopathy', 'podiatry'] },
  { key: 'exercises', label: { en: 'Home exercises', es: 'Ejercicios para casa' }, for: ['chiropractic', 'physiotherapy', 'osteopathy', 'podiatry'] },
  { key: 'posture', label: { en: 'Posture analysis', es: 'Análisis postural' }, for: ['chiropractic', 'physiotherapy', 'osteopathy'] },
  { key: 'listings', label: { en: 'Spinal listings', es: 'Listados vertebrales' }, for: ['chiropractic'] },
  { key: 'rom', label: { en: 'Range of motion', es: 'Rango de movimiento' }, for: ['chiropractic', 'physiotherapy', 'osteopathy'] },
  { key: 'blind_spot', label: { en: 'Blind Spot', es: 'Punto ciego' }, note: 'extra', for: ['chiropractic'] },
  { key: 'private_notes', label: { en: 'Private notes', es: 'Notas privadas' }, note: 'soon', for: ['psychology'] },
  { key: 'scales', label: { en: 'Scored scales', es: 'Escalas con puntuación' }, note: 'soon', for: ['psychology'] },
  { key: 'measurements', label: { en: 'Measurements with a chart', es: 'Mediciones con gráfica' }, note: 'soon', for: ['nutrition'] },
  { key: 'meal_plan', label: { en: 'Meal plan', es: 'Plan de alimentación' }, note: 'soon', for: ['nutrition'] },
]

/**
 * What a clinic of these kinds starts with switched on. Chiropractors call
 * the treatment plan a care plan (the canvas's decision A), so a clinic that
 * includes chiropractic keeps that word.
 */
export function clinicTypeModules(picked: readonly string[]): ClinicTypeModule[] {
  const keys = orderedClinicTypes(picked)
  return MODULES.filter((m) => m.for === 'all' || m.for.some((k) => keys.includes(k))).map(({ for: _for, ...m }) =>
    m.key === 'plan' && keys.includes('chiropractic') ? { ...m, label: { en: 'Care plan', es: 'Plan de cuidados' } } : m,
  )
}

// ---- Modules a clinic can switch off (accounts.hidden_modules) ----
//
// Phase 1 of the canvas: listings, pain on arrival, posture and exercises;
// range of motion joined them on 17 Dec 2026 (canvas Fyh9H8Xf…).
// Switching one off hides it on the web, in the staff app and in the patient
// app; nothing is deleted. The keys are the same as MODULES' above and as the
// database's accounts_hidden_modules_check.

export const CLINIC_MODULE_KEYS = ['pain', 'exercises', 'posture', 'listings', 'rom'] as const
export type ClinicModuleKey = (typeof CLINIC_MODULE_KEYS)[number]

export const CLINIC_MODULE_TEXT: Record<ClinicModuleKey, { label: Words; body: Words }> = {
  pain: {
    label: { en: 'Pain on arrival (0 to 10)', es: 'Dolor al llegar (0 a 10)' },
    body: { en: 'Asks patients how much it hurts when they check in.', es: 'Pregunta al paciente cuánto le duele al registrarse.' },
  },
  exercises: {
    label: { en: 'Home exercises', es: 'Ejercicios para casa' },
    body: { en: 'The exercise library, and routines in the patient app.', es: 'Biblioteca de ejercicios y rutinas en la app del paciente.' },
  },
  posture: {
    label: { en: 'Posture analysis', es: 'Análisis postural' },
    body: { en: 'Photos, body points and the compared report.', es: 'Fotos, puntos del cuerpo e informe comparado.' },
  },
  listings: {
    label: { en: 'Spinal listings', es: 'Listados vertebrales' },
    body: { en: 'The vertebra grid under each note.', es: 'Cuadrícula de vértebras bajo cada nota.' },
  },
  rom: {
    label: { en: 'Range of motion', es: 'Rango de movimiento' },
    body: { en: 'The movement cross beside the note (cervical, thoracic, lumbar) and how it changes in Progress.', es: 'La cruz de movilidad junto a la nota (cervical, dorsal, lumbar) y su evolución en Progreso.' },
  },
}

/**
 * The modules a clinic of these kinds starts with switched off: those none
 * of the kinds uses. With several kinds ticked, what any of them uses is on.
 * NULL or nothing ticked is an account from before the question, which is
 * chiropractic and has everything on.
 */
export function defaultHiddenModules(picked: readonly string[] | null | undefined): ClinicModuleKey[] {
  const keys = effectiveClinicTypes(picked)
  const on = new Set(clinicTypeModules(keys).map((m) => m.key))
  return CLINIC_MODULE_KEYS.filter((k) => !on.has(k))
}

/** The kinds an account is, reading "never asked" as chiropractic (20261214081530_clinic_type_modules.sql). */
export function effectiveClinicTypes(picked: readonly string[] | null | undefined): ClinicTypeKey[] {
  const keys = orderedClinicTypes(picked ?? [])
  return keys.length ? keys : ['chiropractic']
}

/** Whether a module is on, given accounts.hidden_modules. Anything unknown is on. */
export function clinicModuleOn(hidden: readonly string[] | null | undefined, key: ClinicModuleKey): boolean {
  return !(hidden ?? []).includes(key)
}

// ---- The words that change with the kind ----

export interface ClinicWords {
  /** "Ajuste", "Sesión", "Consulta", "Visita": the usual visit. */
  visit: Words
  /** "quiropráctico", "fisioterapeuta"...: the person treating, in lower case. */
  professional: Words
  /** "Plan de cuidados" for chiropractors, "Plan de tratamiento" for everyone else. */
  plan: Words
  /** The plural, for a list or a settings page: "Planes de cuidados". */
  plans: Words
  /** What the clinic does, for a line like "management software for …": "clínicas de quiropráctica". */
  clinics: Words
}

const CLINICS_OF: Record<ClinicTypeKey, Words> = {
  chiropractic: { en: 'chiropractic clinics', es: 'clínicas de quiropráctica' },
  physiotherapy: { en: 'physiotherapy clinics', es: 'clínicas de fisioterapia' },
  osteopathy: { en: 'osteopathy clinics', es: 'clínicas de osteopatía' },
  podiatry: { en: 'podiatry clinics', es: 'clínicas de podología' },
  psychology: { en: 'psychology practices', es: 'consultas de psicología' },
  nutrition: { en: 'nutrition practices', es: 'consultas de nutrición' },
  other: { en: 'health clinics', es: 'centros de salud' },
}

/**
 * The words for an account: the first of its kinds in list order decides
 * (the canvas's preview), and "never asked" is chiropractic -- the words the
 * app has always used.
 */
export function clinicWords(picked: readonly string[] | null | undefined): ClinicWords {
  const keys = effectiveClinicTypes(picked)
  const first = CLINIC_TYPE_PROFILES[keys[0]!]
  return {
    visit: first.visit,
    professional: first.professional,
    plan: keys.includes('chiropractic') ? { en: 'Care plan', es: 'Plan de cuidados' } : { en: 'Treatment plan', es: 'Plan de tratamiento' },
    plans: keys.includes('chiropractic') ? { en: 'Care plans', es: 'Planes de cuidados' } : { en: 'Treatment plans', es: 'Planes de tratamiento' },
    clinics: keys.length > 1 ? { en: 'health clinics', es: 'centros de salud' } : CLINICS_OF[first.key],
  }
}

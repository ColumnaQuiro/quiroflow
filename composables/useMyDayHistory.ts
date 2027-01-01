import { NOTE_SECTIONS, parseVisitNote, type NoteSection } from '../utils/visitNote'
import { noteSections } from '../utils/noteTemplates'
import { formAnswers } from '../utils/formAnswers'
import { uiLocaleTag } from '../utils/uiLanguage'

// The patient's history beside an open visit on Mi Día (the Historial column
// and its expanded panel): earlier notes, forms, files, exercises given and
// posture assessments, newest first, as one timeline. Each is read the way
// the screen that owns it reads it (VisitNotesTab, DocsTab, FilesTab,
// useStaffExercises, PostureSection), under the same RLS, so a role that may
// not see one of them simply has none of it here. Nothing is written.
export type MyDayHistoryKind = 'note' | 'form' | 'file' | 'exercise' | 'posture'
/** What the column and the panel show: everything, or one kind. */
export type MyDayHistoryFilter = 'all' | MyDayHistoryKind
export interface MyDayHistoryLine { k: string; v: string }
export interface MyDayHistoryItem {
  key: string
  kind: MyDayHistoryKind
  at: string
  title: string
  meta: string
  lines: MyDayHistoryLine[]
}

interface NoteRow {
  id: string
  appointment_id: string
  body: string
  fields: unknown
  template_name: string | null
  created_at: string
  appointments: { starts_at: string; appointment_types: { name: string } | null; team_members: { full_name: string } | null; practitioner_name: string | null } | null
}

export function useMyDayHistory(opts: { patientId: () => string; /** Today's visit: its note is the one being written, not history. */ appointmentId: () => string }) {
  const supabase = useSupabaseClient()
  const t = useT()
  const { preference } = useLang()
  const items = ref<MyDayHistoryItem[]>([])
  const loading = ref(true)

  const SECTION_LABEL: Record<NoteSection, () => string> = {
    Subjective: () => t('Subjective', 'Subjetivo'),
    Objective: () => t('Objective', 'Objetivo'),
    Action: () => t('Action', 'Acción'),
    Plan: () => t('Plan', 'Plan'),
  }

  function noteLines(n: NoteRow): MyDayHistoryLine[] {
    if (Array.isArray(n.fields)) {
      return noteSections(n.fields, t).flatMap((s) => s.rows.map((r) => ({ k: r.label || s.title || t('Note', 'Nota'), v: r.text })))
    }
    const parsed = parseVisitNote(n.body)
    if (!parsed.structured) return n.body?.trim() ? [{ k: t('Note', 'Nota'), v: n.body.trim() }] : []
    const lines: MyDayHistoryLine[] = parsed.preamble ? [{ k: t('Note', 'Nota'), v: parsed.preamble }] : []
    for (const label of NOTE_SECTIONS) {
      const text = parsed.sections.find((s) => s.label === label)?.text?.trim()
      if (text) lines.push({ k: SECTION_LABEL[label](), v: text })
    }
    return lines
  }

  async function load() {
    const patientId = opts.patientId()
    loading.value = true
    const [notes, docs, files, exercises, posture] = await Promise.all([
      supabase
        .from('visit_notes')
        .select('id, appointment_id, body, fields, template_name, created_at, appointments!inner(starts_at, patient_id, appointment_types(name), team_members(full_name), practitioner_name)')
        .eq('appointments.patient_id', patientId),
      supabase.from('patient_docs').select('id, title, created_at, completed_at, cancelled_at, fields').eq('patient_id', patientId),
      supabase.from('patient_files').select('id, file_name, created_at, is_xray').eq('patient_id', patientId),
      supabase.from('patient_exercises').select('id, created_at, exercises(name)').eq('patient_id', patientId),
      supabase.from('posture_assessments').select('id, taken_at').eq('patient_id', patientId).eq('kind', 'posture'),
    ])
    if (patientId !== opts.patientId()) return
    const out: MyDayHistoryItem[] = []
    for (const n of (notes.data as unknown as NoteRow[] | null) ?? []) {
      if (n.appointment_id === opts.appointmentId()) continue
      const a = n.appointments
      out.push({
        key: `note:${n.id}`,
        kind: 'note',
        at: a?.starts_at ?? n.created_at,
        title: a?.appointment_types?.name ?? n.template_name ?? t('Visit', 'Visita'),
        meta: a?.team_members?.full_name ?? a?.practitioner_name ?? '',
        lines: noteLines(n),
      })
    }
    for (const d of (docs.data as { id: string; title: string; created_at: string; completed_at: string | null; cancelled_at: string | null; fields: unknown }[] | null) ?? []) {
      out.push({
        key: `form:${d.id}`,
        kind: 'form',
        at: d.completed_at ?? d.created_at,
        title: d.title,
        meta: d.completed_at ? t('completed', 'completado') : d.cancelled_at ? t('cancelled', 'cancelado') : t('not completed', 'sin completar'),
        lines: d.completed_at ? formAnswers(d.fields, t).map((x) => ({ k: x.label, v: x.text })) : [],
      })
    }
    for (const f of (files.data as { id: string; file_name: string; created_at: string; is_xray: boolean }[] | null) ?? []) {
      out.push({ key: `file:${f.id}`, kind: 'file', at: f.created_at, title: f.file_name, meta: f.is_xray ? t('X-ray', 'RX') : t('file', 'archivo'), lines: [] })
    }
    // Exercises given on the same day are one entry: they were one decision.
    const byDay = new Map<string, { at: string; names: string[] }>()
    for (const e of (exercises.data as unknown as { id: string; created_at: string; exercises: { name: string } | null }[] | null) ?? []) {
      const day = e.created_at.slice(0, 10)
      const entry = byDay.get(day) ?? { at: e.created_at, names: [] }
      if (e.exercises?.name && !entry.names.includes(e.exercises.name)) entry.names.push(e.exercises.name)
      byDay.set(day, entry)
    }
    for (const [day, e] of byDay) out.push({ key: `exercise:${day}`, kind: 'exercise', at: e.at, title: t('Exercises assigned', 'Ejercicios asignados'), meta: e.names.join(' · '), lines: [] })
    for (const p of (posture.data as { id: string; taken_at: string }[] | null) ?? []) {
      out.push({ key: `posture:${p.id}`, kind: 'posture', at: p.taken_at, title: t('Posture assessment', 'Valoración postural'), meta: '', lines: [] })
    }
    items.value = out.sort((a, b) => b.at.localeCompare(a.at))
    loading.value = false
  }
  watch(opts.patientId, () => void load(), { immediate: true })

  const counts = computed(() => {
    const c: Record<MyDayHistoryKind, number> = { note: 0, form: 0, file: 0, exercise: 0, posture: 0 }
    for (const i of items.value) c[i.kind]++
    return c
  })
  const firstAt = computed(() => items.value[items.value.length - 1]?.at ?? null)

  /** "30 nov", with the year when it is not this one. */
  function day(iso: string) {
    const d = new Date(iso)
    const sameYear = d.getFullYear() === new Date().getFullYear()
    return d.toLocaleDateString(uiLocaleTag(preference.value), sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' }).replace('.', '')
  }
  /** "hace 2 semanas", as the expanded panel says it under the date. */
  function ago(iso: string) {
    const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
    if (days <= 0) return t('today', 'hoy')
    if (days === 1) return t('yesterday', 'ayer')
    if (days < 14) return t(`${days} days ago`, `hace ${days} días`)
    if (days < 60) return t(`${Math.floor(days / 7)} weeks ago`, `hace ${Math.floor(days / 7)} semanas`)
    if (days < 730) return t(`${Math.floor(days / 30)} months ago`, `hace ${Math.floor(days / 30)} meses`)
    return t(`${Math.floor(days / 365)} years ago`, `hace ${Math.floor(days / 365)} años`)
  }

  return { items, loading, counts, firstAt, load, day, ago }
}

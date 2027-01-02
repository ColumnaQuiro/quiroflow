import { LEAD_STAGE_OPTIONS, say, waitEventDef } from './automationCatalog'
import { runEventDetailText } from './automationFallback'

// The engine writes what happened in a run in English, for the log
// (automation_run_events.detail). This is the same thing for whoever reads
// it in the app: in their language, with a date instead of a timestamp and
// the event by its name ("Hasta que reserve" rather than
// "appointment.booked"). Anything it does not know is shown as it was stored.

type Translate = (en: string, es: string) => string

const FIXED: readonly (readonly [string, string])[] = [
  ['Yes', 'Sí'],
  ['No', 'No'],
  ['Nobody to notify: no team member matches this step.', 'Nadie a quien avisar: nadie del equipo coincide con este paso.'],
  ['Skipped by a person on the team.', 'Lo omitió alguien del equipo.'],
  ['The step they were on was removed; moved on to the next one.', 'Se quitó el paso en el que estaba; pasó al siguiente.'],
  ['The step they were on was removed and nothing came after it.', 'Se quitó el paso en el que estaba y no había ninguno después.'],
  ['Tags apply to patients, not leads.', 'Las etiquetas son para pacientes, no para leads.'],
  ['Patient types apply to patients, not leads.', 'Los tipos son para pacientes, no para leads.'],
  ['Exercises are for patients, not leads.', 'Los ejercicios son para pacientes, no para leads.'],
  ['This step only applies to leads.', 'Este paso es solo para leads.'],
  ['The programme is empty or no longer exists.', 'El programa está vacío o ya no existe.'],
  ['Started the schedule.', 'Empezó la pauta.'],
  ['Already following a schedule; left as it is.', 'Ya seguía una pauta; se deja como está.'],
  ['Already had every exercise in the programme.', 'Ya tenía todos los ejercicios del programa.'],
  ['Became a patient', 'Se convirtió en paciente'],
  ['Already a patient (matched by phone or email)', 'Ya era paciente (mismo teléfono o email)'],
  ['Lead was deleted', 'Se eliminó el lead'],
  ['Lead was marked lost', 'El lead se marcó como perdido'],
  ['Lead has no phone or email', 'El lead no tiene teléfono ni email'],
  ['Patient was deleted', 'Se eliminó el paciente'],
  ['Left the automation when an exit event happened', 'Salió porque pasó algo que la termina'],
  ['Taken out by someone on the team', 'Lo sacó alguien del equipo'],
  ['The step they were on was removed from the automation', 'Se quitó de la automatización el paso en el que estaba'],
  ['The appointment it was about was deleted', 'Se eliminó la cita'],
  ['The appointment it was reminding them of was cancelled', 'Se canceló la cita que le recordaba'],
  ['The patient already confirmed the appointment or asked to change it', 'Ya confirmó la cita o pidió cambiarla'],
  ['The patient asked not to be contacted (WhatsApp reply)', 'Pidió que no le escriban (por WhatsApp)'],
  ['The patient asked to be written to later (WhatsApp reply)', 'Pidió que le escriban más adelante (por WhatsApp)'],
]

const ISO = '(\\d{4}-\\d\\d-\\d\\dT[\\d:.]+(?:Z|[+-]\\d\\d:?\\d\\d))'

export function runDetailText(t: Translate, detail: string, localeTag: string, timeZone?: string): string {
  const fixed = FIXED.find(([en]) => en === detail)
  if (fixed) return t(fixed[0], fixed[1])

  const when = (iso: string) => new Date(iso).toLocaleString(localeTag, { timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const event = (value: string) => {
    const def = waitEventDef(value)
    return def ? say(t, def.met) : value
  }
  const stage = (title: string) => {
    const def = LEAD_STAGE_OPTIONS.find((s) => s.label[0] === title)
    return def ? say(t, def.label) : title
  }
  let m: RegExpExecArray | null
  const is = (re: string) => (m = new RegExp(`^${re}$`).exec(detail))

  // A failed try: what went wrong, then what happens next.
  if (is('([\\s\\S]*) -- attempt (\\d+) of (\\d+); (stopped until someone retries it|trying again.*)\\.')) {
    const [, why, n, max, next] = m!
    const reason = runDetailText(t, why!, localeTag, timeZone)
    return next!.startsWith('stopped') ? t(`${reason} · stopped after ${n} tries`, `${reason} · parado tras ${n} intentos`) : t(`${reason} · try ${n} of ${max}`, `${reason} · intento ${n} de ${max}`)
  }
  if (is(`Quiet hours: sending at ${ISO}\\.`)) return t(`Outside sending hours: goes out ${when(m![1]!)}`, `Fuera del horario de envío: sale el ${when(m![1]!)}`)
  if (is(`Until ${ISO}(?: \\(before the visit at .*\\))?`)) return t(`Until ${when(m![1]!)}`, `Hasta el ${when(m![1]!)}`)
  if (is(`Until ([a-z_.]+), or ${ISO}`)) return t(`At the latest, until ${when(m![2]!)}`, `Como mucho, hasta el ${when(m![2]!)}`)
  if (is('([a-z_]+\\.[a-z_]+) happened')) return event(m![1]!)
  if (is('No ([a-z_.]+) before the deadline')) return t('It did not happen in time', 'No ocurrió a tiempo')
  if (is('Added the tag "(.*)"\\.')) return t(`Tag "${m![1]}" added`, `Etiqueta «${m![1]}» añadida`)
  if (is('Removed the tag "(.*)"\\.')) return t(`Tag "${m![1]}" removed`, `Etiqueta «${m![1]}» quitada`)
  if (is('Already tagged "(.*)"\\.')) return t(`Already had the tag "${m![1]}"`, `Ya tenía la etiqueta «${m![1]}»`)
  if (is('Did not have the tag "(.*)"\\.')) return t(`Did not have the tag "${m![1]}"`, `No tenía la etiqueta «${m![1]}»`)
  if (is('Notified (\\d+) team member\\(s\\) on \\d+ device\\(s\\)\\..*')) return t(`People on the team told: ${m![1]}`, `Personas del equipo avisadas: ${m![1]}`)
  if (is('Assigned (\\d+) exercise\\(s\\)\\.')) return t(`Exercises assigned: ${m![1]}`, `Ejercicios asignados: ${m![1]}`)
  if (is('Moved to ([^.]+)\\.')) return t(`Moved to "${stage(m![1]!)}"`, `Pasó a «${stage(m![1]!)}»`)
  if (is('Already in ([^.]+)\\.')) return t(`Already in "${stage(m![1]!)}"`, `Ya estaba en «${stage(m![1]!)}»`)
  return runEventDetailText(t, detail)
}

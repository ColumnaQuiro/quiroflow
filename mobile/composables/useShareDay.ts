import { printDaySheets, printPeople, type PrintPerson, type PrintVisit } from '../../utils/calendarPrint'
import { formatMoney } from '../../utils/money'
import { dayPdf } from '../utils/dayPdf'

// "Imprimir o compartir el día": the web's day sheet (components/print,
// utils/calendarPrint) as a PDF in the phone's share sheet, whose own Print
// sends it to a printer. A sheet per practitioner, a line per visit with its
// note. Patients' names leave the app, so it goes in the access log.
export function useShareDay() {
  const t = useT()
  const logAccess = useAccessLog()
  const { showToast } = useToast()
  const sharing = ref(false)

  async function shareDay(o: {
    /** YYYY-MM-DD */
    date: string
    timeZone: string
    clinic: string
    visits: PrintVisit[]
    members: { id: string; full_name: string }[]
    /** The one diary on screen; null for the whole clinic. */
    only: PrintPerson | null
    /** What a visit with nobody is called here. */
    noOne: string
  }) {
    if (sharing.value) return
    sharing.value = true
    try {
      const locale = regionalLocale(t('en-GB', 'es-ES'))
      const time = (iso: string) => clockLabel(clinicTimeLabel(new Date(iso), o.timeZone))
      const day = new Date(`${o.date}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
      const now = new Date()
      const people = printPeople(o.visits, o.members, o.only)
      // Nobody booked at all: one sheet that says so.
      const sheets = printDaySheets(o.visits, people.length ? people : [{ id: '', name: o.clinic }])
      const pdf = dayPdf(sheets, {
        title: day.charAt(0).toUpperCase() + day.slice(1),
        sub: (s) => [...new Set([s.person.name || o.noOne, o.clinic])].concat(t(`${s.count} appointments`, `${s.count} citas`)).join(' · '),
        time,
        gap: (from, to) => t(`No appointments from ${time(from)} to ${time(to)}`, `Sin citas de ${time(from)} a ${time(to)}`),
        empty: t('No appointments', 'Sin citas'),
        facts: (v) =>
          [
            v.typeName,
            v.bono ? (v.bono.choices > 1 ? t(`${v.bono.choices} bonos`, `${v.bono.choices} bonos`) : `${v.bono.packageName} · ${t(`${v.bono.remaining} left`, `quedan ${v.bono.remaining}`)}`) : null,
            v.owesCents > 0 ? t(`Owes ${formatMoney(v.owesCents)}`, `Debe ${formatMoney(v.owesCents)}`) : null,
          ]
            .filter(Boolean)
            .join(' · '),
        footer: t(`Printed on ${now.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })} at ${time(now.toISOString())}`, `Impreso el ${now.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })} a las ${time(now.toISOString())}`),
      })
      const result = await shareReportFile(new Blob([pdf], { type: 'application/pdf' }), `${t('agenda', 'agenda')}-${o.date}.pdf`, 'application/pdf', t('The day', 'El día'))
      if (result.ok && result.status !== 'closed') logAccess('export', null, { export: 'calendar_day', rows: o.visits.length })
      const message = shareReportMessage(result, t)
      if (message) showToast(message)
    } finally {
      sharing.value = false
    }
  }

  return { shareDay }
}

import type { PatientMonth } from '../utils/calendarMonths'

// "Faltan 2 citas en dic y 3 en ene": the hovered patient's visits still
// ahead in the months on screen. Months already over have none left, so when
// that is all there is it says how many they had instead.
export function usePatientMonthsSummary() {
  const t = useT()
  const short = (d: Date) => d.toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { month: 'short' }).replace('.', '')
  return (rows: PatientMonth[], state: 'ready' | 'loading' | 'failed') => {
    if (state === 'loading') return t('Looking up their visits…', 'Buscando sus citas…')
    if (state === 'failed') return t('Could not load their visits', 'No se han podido cargar sus citas')
    const live = rows.filter((r) => !r.over)
    if (!live.length) {
      const had = rows.filter((r) => r.total > 0)
      const [a, b] = had.length ? had : rows.slice(0, 1)
      if (!a) return ''
      const one = `${short(a.month)}`
      if (b) return t(`${a.total} ${a.total === 1 ? 'visit' : 'visits'} in ${one} and ${b.total} in ${short(b.month)}`, `${a.total} ${a.total === 1 ? 'cita' : 'citas'} en ${one} y ${b.total} en ${short(b.month)}`)
      return t(`${a.total} ${a.total === 1 ? 'visit' : 'visits'} in ${one}`, `${a.total} ${a.total === 1 ? 'cita' : 'citas'} en ${one}`)
    }
    const ahead = live.filter((r) => r.remaining > 0)
    const [a, b] = ahead
    if (a && b) return t(`${a.remaining} ${a.remaining === 1 ? 'visit' : 'visits'} left in ${short(a.month)} and ${b.remaining} in ${short(b.month)}`, `${a.remaining === 1 ? 'Falta' : 'Faltan'} ${a.remaining} ${a.remaining === 1 ? 'cita' : 'citas'} en ${short(a.month)} y ${b.remaining} en ${short(b.month)}`)
    if (a) return t(`${a.remaining} ${a.remaining === 1 ? 'visit' : 'visits'} left in ${short(a.month)}`, `${a.remaining === 1 ? 'Falta' : 'Faltan'} ${a.remaining} ${a.remaining === 1 ? 'cita' : 'citas'} en ${short(a.month)}`)
    const [m, n] = live
    if (m && n) return t(`No visits left in ${short(m.month)} or ${short(n.month)}`, `No le quedan citas en ${short(m.month)} ni en ${short(n.month)}`)
    return t(`No visits left in ${short(m!.month)}`, `No le quedan citas en ${short(m!.month)}`)
  }
}

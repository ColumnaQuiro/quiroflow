import { describe, expect, it } from 'vitest'
import {
  asksAboutBonos,
  asksPartOfDay,
  bookedWeekRefusal,
  bookedWeeksNote,
  partOfDayOf,
  usualPartOfDay,
  visitInWeekOf,
  visitToKeep,
  visitsInOtherWeeks,
  weekStartOf,
} from '~/utils/receptionistHabits'
import { laterPricesSection, rescheduleSection, type PromptType } from '~/utils/receptionistTypes'

describe('a move stays in its own week', () => {
  it('finds the Monday of a week', () => {
    expect(weekStartOf('2026-12-23')).toBe('2026-12-21') // Wednesday
    expect(weekStartOf('2026-12-21')).toBe('2026-12-21') // Monday
    expect(weekStartOf('2026-12-27')).toBe('2026-12-21') // Sunday
    expect(weekStartOf('2027-01-01')).toBe('2026-12-28')
  })

  it('counts their other visits in other weeks, not those in the moved one\'s own week', () => {
    // Two a week: Monday and Wednesday, this week and next.
    const visits = ['2026-12-21 10:00', '2026-12-23 10:00', '2026-12-28 10:00', '2026-12-30 10:00']
    expect(visitsInOtherWeeks(visits, '2026-12-23 10:00')).toEqual(['2026-12-28 10:00', '2026-12-30 10:00'])
  })

  it('drops a time in a week that already has a visit, and keeps one in the moved visit\'s week', () => {
    const others = visitsInOtherWeeks(['2026-12-23 10:00', '2026-12-30 10:00'], '2026-12-23 10:00')
    expect(visitInWeekOf('2026-12-24', others)).toBeNull() // Thursday this week
    expect(visitInWeekOf('2026-12-29', others)).toBe('2026-12-30 10:00') // Tuesday next week
    expect(visitInWeekOf('2027-01-05', others)).toBeNull() // a week with nothing booked
  })

  it('suggests keeping the next visit after the one being moved', () => {
    expect(visitToKeep('2026-12-23 10:00', ['2026-12-30 10:00', '2026-12-16 10:00'])).toBe('2026-12-30 10:00')
    expect(visitToKeep('2026-12-23 10:00', ['2026-12-16 10:00'])).toBe('2026-12-16 10:00')
  })

  it('tells the model to ask whether they keep that visit, and to cancel this one on a yes', () => {
    const text = bookedWeekRefusal('2026-12-23 10:00', '2026-12-30 10:00')
    expect(text).toContain('Wednesday 30 December at 10:00')
    expect(text).toContain('do not look in other weeks')
    expect(text).toContain('cancel the one on 2026-12-23 10:00 with cancel_appointment')
  })

  it('says nothing in find_free_times with no visits in other weeks', () => {
    expect(bookedWeeksNote('2026-12-23 10:00', [])).toBe('')
    expect(bookedWeeksNote('2026-12-23 10:00', ['2026-12-30 10:00'])).toContain('A move stays in the week of the visit being moved')
  })

  it('puts the rule in the prompt only for someone with more than one visit booked', () => {
    const one = rescheduleSection([{ startsAt: '2026-12-23T09:00:00Z', typeName: 'Ajuste' }], 'Europe/Madrid', { listVisits: true, canBook: true })
    const two = rescheduleSection([{ startsAt: '2026-12-23T09:00:00Z', typeName: 'Ajuste' }, { startsAt: '2026-12-30T09:00:00Z', typeName: 'Ajuste' }], 'Europe/Madrid', { listVisits: true, canBook: true })
    expect(one).not.toContain('A move stays in the week')
    expect(two).toContain('A move stays in the week')
  })
})

describe('the part of the day they usually come', () => {
  it('splits the day at 14:00', () => {
    expect(partOfDayOf('13:59')).toBe('morning')
    expect(partOfDayOf('14:00')).toBe('afternoon')
  })

  it('reads mornings from visits at different morning hours', () => {
    expect(usualPartOfDay(['2026-12-23 09:00', '2026-12-16 11:30', '2026-12-09 10:15', '2026-12-02 12:00'])).toBe('morning')
  })

  it('reads afternoons, allowing one morning in four', () => {
    expect(usualPartOfDay(['2026-12-23 18:00', '2026-12-16 17:30', '2026-12-09 10:00', '2026-12-02 19:00'])).toBe('afternoon')
  })

  it('says nothing for someone who comes at either, or with too few visits', () => {
    expect(usualPartOfDay(['2026-12-23 18:00', '2026-12-16 10:00', '2026-12-09 17:00', '2026-12-02 11:00'])).toBeNull()
    expect(usualPartOfDay(['2026-12-23 18:00', '2026-12-16 17:00'])).toBeNull()
  })

  it('reads only their latest ten visits', () => {
    const latest = Array.from({ length: 10 }, (_, i) => `2026-12-${String(20 - i).padStart(2, '0')} 18:00`)
    const older = Array.from({ length: 10 }, (_, i) => `2026-11-${String(20 - i).padStart(2, '0')} 09:00`)
    expect(usualPartOfDay([...latest, ...older])).toBe('afternoon')
  })

  it('reads the part of the day they ask for themselves', () => {
    expect(asksPartOfDay(['Mejor por la tarde si puede ser'])).toBe('afternoon')
    expect(asksPartOfDay(['¿Tenéis algo por la mañana?'])).toBe('morning')
    expect(asksPartOfDay(['Las mañanas me van mejor'])).toBe('morning')
    // "mañana" alone is tomorrow, not a morning.
    expect(asksPartOfDay(['¿Mañana tenéis hueco?'])).toBeNull()
    expect(asksPartOfDay(['Quiero cambiar la cita'])).toBeNull()
  })
})

describe('bono prices only when they ask about bonos', () => {
  const session: PromptType = { name: 'Ajuste', durationMinutes: 15, priceCents: 5500 }
  const packages = [{ name: 'Bono 10 sesiones', sessions: 10, priceCents: 46000 }]

  it('reads a question about bonos', () => {
    expect(asksAboutBonos(['¿Tenéis bonos?'])).toBe(true)
    expect(asksAboutBonos(['¿Y si cojo 10 sesiones sale más barato?'])).toBe(true)
    expect(asksAboutBonos(['¿Hay algún pack?'])).toBe(true)
    expect(asksAboutBonos(['¿Cuánto cuesta la sesión?'])).toBe(false)
  })

  it('says there are bonos, without their price, until they ask', () => {
    const text = laterPricesSection({ sessions: [session], packages })
    expect(text).toContain('- Ajuste: 15 min, 55 €')
    expect(text).toContain('y también tenemos bonos')
    expect(text).not.toContain('460')
    expect(text).not.toContain('Bono 10 sesiones')
  })

  it('gives the bonos once they ask', () => {
    const text = laterPricesSection({ sessions: [session], packages, bonosAsked: true })
    expect(text).toContain('- Bono 10 sesiones: 10 sessions for 460 € paid at once (46 € a session)')
  })

  it('says nothing about bonos at a clinic with none', () => {
    expect(laterPricesSection({ sessions: [session], packages: [] })).not.toMatch(/bonos too|tambi[eé]n tenemos bonos/)
  })
})

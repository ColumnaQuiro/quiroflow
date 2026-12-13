import { describe, expect, it } from 'vitest'
import { clinicTypeModules, orderedClinicTypes, startingAppointmentTypes } from '../../utils/clinicTypes'

const names = (picked: string[]) => startingAppointmentTypes(picked).map((r) => r.name.es)
const modules = (picked: string[]) => clinicTypeModules(picked).map((m) => m.key)

describe('clinic types', () => {
  it('orders the kinds as the list does, whatever order they were ticked in, and drops unknown keys', () => {
    expect(orderedClinicTypes(['nutrition', 'physiotherapy', 'nonsense'])).toEqual(['physiotherapy', 'nutrition'])
  })

  it('starts a chiropractic clinic with a first visit and an adjustment', () => {
    expect(startingAppointmentTypes(['chiropractic'])).toEqual([
      { name: { en: 'First visit', es: 'Primera visita' }, durationMinutes: 45, stage: 'first_visit' },
      { name: { en: 'Adjustment', es: 'Ajuste' }, durationMinutes: 15, stage: 'adjustment' },
    ])
  })

  it('gives each name once when two kinds share it, first visits before the usual ones', () => {
    expect(names(['osteopathy', 'physiotherapy'])).toEqual(['Primera sesión', 'Sesión'])
    expect(names(['nutrition', 'physiotherapy'])).toEqual(['Primera sesión', 'Primera consulta', 'Sesión', 'Consulta'])
    // "Otra" and chiropractic both start with "Primera visita".
    expect(names(['other', 'chiropractic'])).toEqual(['Primera visita', 'Ajuste', 'Visita'])
  })

  it('switches on what any ticked kind uses', () => {
    expect(modules(['psychology'])).toEqual(['billing', 'forms', 'plan', 'private_notes', 'scales'])
    expect(modules(['other'])).toEqual(['billing', 'forms'])
    expect(modules(['podiatry', 'nutrition'])).toEqual(['billing', 'forms', 'plan', 'pain', 'exercises', 'measurements', 'meal_plan'])
  })

  it('calls the plan a care plan only when the clinic includes chiropractic', () => {
    const plan = (picked: string[]) => clinicTypeModules(picked).find((m) => m.key === 'plan')?.label.es
    expect(plan(['chiropractic', 'physiotherapy'])).toBe('Plan de cuidados')
    expect(plan(['physiotherapy'])).toBe('Plan de tratamiento')
  })
})

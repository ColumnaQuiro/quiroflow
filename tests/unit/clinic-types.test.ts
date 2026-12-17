import { describe, expect, it } from 'vitest'
import { clinicModuleOn, clinicTypeModules, clinicWords, defaultHiddenModules, effectiveClinicTypes, orderedClinicTypes, startingAppointmentTypes } from '../../utils/clinicTypes'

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
    expect(modules(['other'])).toEqual(['billing', 'forms', 'plan'])
    expect(modules(['podiatry', 'nutrition'])).toEqual(['billing', 'forms', 'plan', 'pain', 'exercises', 'measurements', 'meal_plan'])
  })

  it('calls the plan a care plan only when the clinic includes chiropractic', () => {
    const plan = (picked: string[]) => clinicTypeModules(picked).find((m) => m.key === 'plan')?.label.es
    expect(plan(['chiropractic', 'physiotherapy'])).toBe('Plan de cuidados')
    expect(plan(['physiotherapy'])).toBe('Plan de tratamiento')
  })

  it('starts each kind with what it does not use switched off', () => {
    expect(defaultHiddenModules(['chiropractic'])).toEqual([])
    expect(defaultHiddenModules(['physiotherapy'])).toEqual(['listings'])
    expect(defaultHiddenModules(['podiatry'])).toEqual(['posture', 'listings', 'rom'])
    expect(defaultHiddenModules(['psychology'])).toEqual(['pain', 'exercises', 'posture', 'listings', 'rom'])
    // Several kinds: what any of them uses is on.
    expect(defaultHiddenModules(['psychology', 'physiotherapy'])).toEqual(['listings'])
  })

  it('reads an account that was never asked as chiropractic with everything on', () => {
    expect(effectiveClinicTypes(null)).toEqual(['chiropractic'])
    expect(effectiveClinicTypes([])).toEqual(['chiropractic'])
    expect(defaultHiddenModules(null)).toEqual([])
    expect(clinicModuleOn(null, 'listings')).toBe(true)
    expect(clinicModuleOn(['listings'], 'listings')).toBe(false)
    expect(clinicModuleOn(['listings'], 'pain')).toBe(true)
  })

  it('takes the words from the first kind, and the care plan from chiropractic', () => {
    expect(clinicWords(null).visit.es).toBe('Ajuste')
    expect(clinicWords(null).plan.es).toBe('Plan de cuidados')
    expect(clinicWords(['physiotherapy']).professional.es).toBe('fisioterapeuta')
    expect(clinicWords(['physiotherapy']).plans.es).toBe('Planes de tratamiento')
    expect(clinicWords(['physiotherapy', 'chiropractic']).visit.es).toBe('Ajuste')
    expect(clinicWords(['physiotherapy', 'chiropractic']).plan.es).toBe('Plan de cuidados')
    expect(clinicWords(['psychology']).clinics.en).toBe('psychology practices')
    expect(clinicWords(['physiotherapy', 'nutrition']).clinics.es).toBe('centros de salud')
  })
})

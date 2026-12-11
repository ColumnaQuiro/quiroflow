import { describe, expect, it } from 'vitest'
import { practiceHubLocationClinics, practiceHubLocationSummaries } from '../../utils/practicehubImport/locations'
import { planPracticeHubAppointmentRows } from '../../utils/practicehubImport/appointments'

// Which clinic each PracticeHub location's appointments go into. The clinics
// and people are invented.

const clinics = [
  { id: 'main', name: 'Centro Demo' },
  { id: 'gym', name: 'Laura Gym' },
  { id: 'gym-twin', name: 'Otra Demo' },
]

describe('PracticeHub locations', () => {
  it('counts the visits at each location, busiest first, with its rooms and name', () => {
    const summaries = practiceHubLocationSummaries({
      appointments: [{ id: 1, location_id: 1 }, { id: 2, location_id: '1' }, { id: 3, location_id: 4 }, { id: 4, location_id: null }],
      resources: [{ id: 41, location_id: 4, name: 'LAURA GYM' }, { id: 42, location_id: 4, name: 'LAURA GYM' }, { id: 9, location_id: 9, name: 'Nunca' }],
      locations: [{ id: 4, name: ' Gimnasio ' }],
    })
    expect(summaries).to.deep.equal([
      { id: '1', name: null, visits: 2, rooms: [] },
      { id: '4', name: 'Gimnasio', visits: 1, rooms: ['LAURA GYM'] },
    ])
  })

  it('takes the chosen clinic, then the same name, then a room named after a clinic, then the default', () => {
    const map = practiceHubLocationClinics({
      locations: [
        { id: '1', name: null, visits: 10, rooms: ['1', '2', 'FV'] },
        { id: '4', name: null, visits: 5, rooms: ['LAURA GYM', 'LAURA GYM 2'] },
        { id: '5', name: 'Centro  demo', visits: 3, rooms: ['Table 1 Amazon'] },
        { id: '6', name: null, visits: 2, rooms: [] },
        { id: '7', name: null, visits: 1, rooms: [] },
      ],
      clinics,
      chosen: { 6: 'gym-twin', 7: 'archived-or-gone' },
      defaultClinicId: 'main',
    })
    expect(Object.fromEntries(map)).to.deep.equal({
      1: { clinicId: 'main', how: 'default' },
      4: { clinicId: 'gym', how: 'name' },
      5: { clinicId: 'main', how: 'name' },
      6: { clinicId: 'gym-twin', how: 'chosen' },
      7: { clinicId: 'main', how: 'default' },
    })
  })

  it('does not guess when rooms point at two clinics', () => {
    const map = practiceHubLocationClinics({
      locations: [{ id: '2', name: null, visits: 1, rooms: ['Laura Gym', 'Otra Demo'] }],
      clinics,
      defaultClinicId: 'main',
    })
    expect(map.get('2')).to.deep.equal({ clinicId: 'main', how: 'default' })
  })
})

describe('planning rows with a clinic per location', () => {
  it("inserts a location-2 visit into clinic 2, read at that clinic's wall clock", () => {
    const row = (id: string, location: string) => ({ 'Internal Appt ID': id, 'Patient Number': '77', 'Start': '2026-09-09 10:00:00', 'End': '2026-09-09 10:15:00', 'Practitioner': 'Ana Demo', 'Appointment Type': '', 'Status': 'Pending', 'Note': '', 'Location': location })
    const p = planPracticeHubAppointmentRows({
      rows: [row('1', '1'), row('2', '2'), row('3', '')],
      patientByRef: new Map([['77', 'pat-1']]),
      existing: [],
      accountId: 'acc',
      clinicId: 'main',
      timeZone: 'Europe/Madrid',
      targetFor: (loc) => (loc === '2' ? { clinicId: 'canarias', timeZone: 'Atlantic/Canary' } : null),
      practitionerIdFor: () => 'tm-1',
      typeIdFor: () => null,
    })
    expect(p.inserts.map((i) => [i.ref, i.appointment.clinic_id, i.appointment.starts_at])).to.deep.equal([
      ['1', 'main', '2026-09-09T08:00:00.000Z'],
      ['2', 'canarias', '2026-09-09T09:00:00.000Z'],
      ['3', 'main', '2026-09-09T08:00:00.000Z'],
    ])
    expect(p.links).to.deep.equal([{ team_member_id: 'tm-1', clinic_id: 'main' }, { team_member_id: 'tm-1', clinic_id: 'canarias' }])
  })
})

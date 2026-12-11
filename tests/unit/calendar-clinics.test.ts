import { describe, it, expect } from 'vitest'
import { clinicOfNoRoomColumn, columnOf, isNoRoomColumn, noRoomColumn, reachableClinics, roomOfColumn, showsClinicMenu } from '../../utils/calendarClinics'

// «Todas las clínicas» in the calendar (utils/calendarClinics): who is offered
// it, and how a grouped day tells one clinic's «Sin asignar» from another's.

const CLINICS = [{ id: 'centro' }, { id: 'norte' }, { id: 'playa' }]

describe('reachableClinics', () => {
  it('gives an owner every clinic, whatever they are assigned to', () => {
    expect(reachableClinics(CLINICS, { id: 'ana', is_owner: true }, [{ team_member_id: 'ana', clinic_id: 'norte' }])).toEqual(CLINICS)
  })
  it('gives anyone else the clinics they are assigned to', () => {
    const rows = [
      { team_member_id: 'luis', clinic_id: 'centro' },
      { team_member_id: 'luis', clinic_id: 'playa' },
      { team_member_id: 'otra', clinic_id: 'norte' },
    ]
    expect(reachableClinics(CLINICS, { id: 'luis' }, rows).map((c) => c.id)).toEqual(['centro', 'playa'])
  })
  it('treats somebody assigned to no clinic as working across all of them', () => {
    expect(reachableClinics(CLINICS, { id: 'eva', is_owner: false }, [{ team_member_id: 'otra', clinic_id: 'norte' }])).toEqual(CLINICS)
  })
  it('gives nobody signed in nothing', () => {
    expect(reachableClinics(CLINICS, null, [])).toEqual([])
  })
})

describe('showsClinicMenu', () => {
  it('needs two clinics on the account and two the person reaches', () => {
    expect(showsClinicMenu(1, 1)).toBe(false)
    expect(showsClinicMenu(3, 1)).toBe(false)
    expect(showsClinicMenu(3, 2)).toBe(true)
  })
})

describe('day columns', () => {
  it('keeps the one «Sin asignar» of a single clinic as it was', () => {
    expect(noRoomColumn('centro', false)).toBe('__none')
    expect(columnOf(null, 'centro', false)).toBe('__none')
  })
  it('gives each clinic of a grouped day its own «Sin asignar»', () => {
    expect(columnOf(null, 'centro', true)).not.toBe(columnOf(null, 'norte', true))
    expect(clinicOfNoRoomColumn(columnOf(null, 'norte', true))).toBe('norte')
  })
  it('draws a visit with a room in that room, grouped or not', () => {
    expect(columnOf('sala-1', 'centro', true)).toBe('sala-1')
    expect(roomOfColumn('sala-1')).toBe('sala-1')
    expect(clinicOfNoRoomColumn('sala-1')).toBeNull()
  })
  it('turns either kind of «Sin asignar» back into no room', () => {
    expect(isNoRoomColumn('__none')).toBe(true)
    expect(isNoRoomColumn(noRoomColumn('playa', true))).toBe(true)
    expect(roomOfColumn(noRoomColumn('playa', true))).toBeNull()
    expect(roomOfColumn('__none')).toBeNull()
  })
})

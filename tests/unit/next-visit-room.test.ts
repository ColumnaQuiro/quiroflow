import { describe, expect, it } from 'vitest'
import { everyRoomTaken, nextVisitRoom, roomsFreeBetween, type RoomBusyRow } from '../../utils/nextVisitRoom'

const H = 3600_000
const day = (n: number) => Date.UTC(2026, 11, 21 + n)
const at = (n: number, hour: number) => day(n) + hour * H
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const row = (start: number, hours: number, who: string | null, room: string | null): RoomBusyRow => ({ start, end: start + hours * H, who, room })
const rooms = ['r1', 'r2', 'r3']
const base = { roomIds: rooms, dayOf, todayWho: 'sara', todayRoomId: 'r1' }

describe('nextVisitRoom', () => {
  it("keeps today's room with today's practitioner when it is free", () => {
    const c = nextVisitRoom({ ...base, rows: [], start: at(0, 10), end: at(0, 10.5), who: 'sara' })
    expect(c).toMatchObject({ roomId: 'r1', reason: 'today', takenRoomId: null })
  })

  it('puts another practitioner in the room they work in that day, not today’s', () => {
    const rows = [row(at(0, 9), 1, 'alex', 'r2'), row(at(-7, 9), 1, 'alex', 'r3')]
    const c = nextVisitRoom({ ...base, rows, start: at(0, 16), end: at(0, 16.5), who: 'alex' })
    expect(c).toMatchObject({ roomId: 'r2', reason: 'theirs' })
  })

  it('falls back to the room they use most when they have nothing that day', () => {
    const rows = [row(at(1, 9), 1, 'alex', 'r3'), row(at(2, 9), 1, 'alex', 'r3'), row(at(3, 9), 1, 'alex', 'r2')]
    const c = nextVisitRoom({ ...base, rows, start: at(0, 16), end: at(0, 16.5), who: 'alex' })
    expect(c).toMatchObject({ roomId: 'r3', reason: 'theirs' })
  })

  it('takes the first free room and says which one was taken', () => {
    const rows = [row(at(0, 9), 1, 'alex', 'r2'), row(at(0, 16), 1, 'eva', 'r2'), row(at(0, 16), 1, 'sara', 'r1')]
    const c = nextVisitRoom({ ...base, rows, start: at(0, 16), end: at(0, 16.5), who: 'alex' })
    expect(c).toMatchObject({ roomId: 'r3', reason: 'free', takenRoomId: 'r2', freeRoomIds: ['r3'] })
  })

  it('leaves it without a room when none is free', () => {
    const rows = rooms.map((r) => row(at(0, 16), 1, null, r))
    const c = nextVisitRoom({ ...base, rows, start: at(0, 16), end: at(0, 16.5), who: 'sara' })
    expect(c).toMatchObject({ roomId: null, reason: 'none', takenRoomId: 'r1', freeRoomIds: [] })
  })

  it('ignores rooms of another clinic', () => {
    const rows = [row(at(0, 9), 1, 'alex', 'elsewhere')]
    const c = nextVisitRoom({ ...base, rows, start: at(0, 16), end: at(0, 16.5), who: 'alex' })
    expect(c).toMatchObject({ roomId: 'r1', reason: 'free', takenRoomId: null })
  })
})

describe('roomsFreeBetween / everyRoomTaken', () => {
  it('lists the rooms with nothing in them, in order', () => {
    expect(roomsFreeBetween(rooms, [row(at(0, 10), 1, 'x', 'r2')], at(0, 10.5), at(0, 11))).toEqual(['r1', 'r3'])
  })

  it('is busy only where every room is taken at once', () => {
    const rows = [row(at(0, 10), 2, 'a', 'r1'), row(at(0, 11), 2, 'b', 'r2'), row(at(0, 9), 3, null, 'r3'), row(at(0, 11.5), 0.5, 'c', 'r3')]
    expect(everyRoomTaken(rooms, rows)).toEqual([{ start: at(0, 11), end: at(0, 12) }])
  })

  it('is nothing without rooms, or with a room always free', () => {
    expect(everyRoomTaken([], [row(at(0, 10), 1, 'a', null)])).toEqual([])
    expect(everyRoomTaken(['r1', 'r2'], [row(at(0, 10), 1, 'a', 'r1')])).toEqual([])
  })
})

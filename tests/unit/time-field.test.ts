import { describe, expect, it } from 'vitest'
import { isWholeTypedTime, parseTypedTime, shiftTime } from '../../utils/timeField'
import { countriesIn, countryNameIn } from '../../utils/countries'
import { FREQUENT_ZONES, searchZones, zoneFromId, zoneNameIn } from '../../utils/timeZones'

describe('parseTypedTime', () => {
  it.each([
    ['9', '09:00'], ['930', '09:30'], ['0930', '09:30'], ['1500', '15:00'], ['13:00', '13:00'], ['9:05', '09:05'],
    ['9.30', '09:30'], ['9h30', '09:30'], ['9h', '09:00'], ['01:00', '01:00'], ['3:30 pm', '15:30'], ['12 am', '00:00'], ['12:15 PM', '12:15'], ['', ''],
  ])('reads %s as %s', (typed, time) => expect(parseTypedTime(typed, 'eu')).toBe(time))

  it.each(['24:00', '9:60', '99', 'abc', '13 pm', '12345'])('refuses %s', (typed) => expect(parseTypedTime(typed, 'eu')).toBeNull())

  it('takes the working half of the day on a 12-hour clock', () => {
    expect(parseTypedTime('2:30', 'us')).toBe('14:30')
    expect(parseTypedTime('9:30', 'us')).toBe('09:30')
    expect(parseTypedTime('12:00', 'us')).toBe('12:00')
    expect(parseTypedTime('02:30', 'us')).toBe('02:30')
    expect(parseTypedTime('2:30 AM', 'us')).toBe('02:30')
  })
})

it('knows a time still being typed from a whole one', () => {
  expect(['1', '15', '15:', '15:3', '930', ''].some(isWholeTypedTime)).toBe(false)
  expect(['15:30', '9:30', '1530', '3:30 PM'].every(isWholeTypedTime)).toBe(true)
})

it('moves a time within the day', () => {
  expect(shiftTime('09:00', 15)).toBe('09:15')
  expect(shiftTime('00:05', -15)).toBe('00:00')
  expect(shiftTime('23:50', 15)).toBe('23:59')
})

it('names countries and zones in the language of the screen', () => {
  expect(countryNameIn('DE', 'es-ES')).toBe('Alemania')
  expect(countryNameIn('ES', 'de-DE')).toBe('Spanien')
  expect(countryNameIn('not a code', 'es-ES')).toBe('not a code')
  expect(countriesIn('es-ES').slice(0, 3).map((c) => c.name)).toEqual(['España', 'Albania', 'Alemania'])
  expect(zoneNameIn(zoneFromId('Europe/London'), 'en').city).toBe('London')
  expect(zoneNameIn(zoneFromId('Europe/London'), 'es').city).toBe('Londres')
  expect(searchZones(FREQUENT_ZONES, 'canary islands', 'en').map((z) => z.id)).toEqual(['Atlantic/Canary'])
  expect(searchZones(FREQUENT_ZONES, 'canarias', 'en').map((z) => z.id)).toEqual(['Atlantic/Canary'])
})

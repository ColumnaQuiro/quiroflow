import { describe, expect, it } from 'vitest'
import { announcesNoTimes, bookedOnlineText, closedDayAndNothingElse, deniesForTheWeek, fitsAsked, noteToSelf, offersToWrite, oneColleague, onlyTheirPractitioner, saysTheyMissedIt, saysTheyWillWrite, teamGender, unansweredQuestion, weekdaysAsked, withRightWeek, withTeamGender, withoutClinicWord, withoutEmptyAnnouncement, withoutNotesToSelf, withoutOfferToWrite, withoutRepeats, wrongWeek } from '../../utils/receptionistReplyChecks'

// The slips of 17-25 Dec 2026, in words shaped on the real replies, with
// invented names.

describe('the same sentence twice', () => {
  it('goes once, whatever is around it', () => {
    const reply = 'No trabajamos directamente con tu seguro, pero te damos factura.\n\nNo trabajamos directamente con tu seguro, pero te damos factura. Las dos horas siguen libres: el lunes 4 de enero a las 19:00 o el martes 5 de enero a las 17:00. ¿Cuál te viene mejor?'
    expect(withoutRepeats(reply)).toBe('No trabajamos directamente con tu seguro, pero te damos factura.\n\nLas dos horas siguen libres: el lunes 4 de enero a las 19:00 o el martes 5 de enero a las 17:00. ¿Cuál te viene mejor?')
  })
  it('does not say twice who the times are with', () => {
    expect(withoutRepeats('Ese día tengo dos huecos con Marta: a las 18:30 o a las 18:45. ¿Cuál prefieres?\n\nEsos dos huecos son con Marta.')).toBe('Ese día tengo dos huecos con Marta: a las 18:30 o a las 18:45. ¿Cuál prefieres?')
    // Said nowhere else, it stays.
    expect(withoutRepeats('Tengo las 18:30 o las 18:45. Los dos huecos son con Marta.')).toContain('con Marta')
  })
  it('leaves any other reply byte for byte', () => {
    for (const text of ['Hola, Ana. Abrimos a las 9.30 h.\n\n- lunes 4\n- martes 5\n\n¿Cuál prefieres?', 'Sin problema.', 'Sí. Sí.', 'Línea sin punto\notra línea', '']) expect(withoutRepeats(text)).toBe(text)
  })
})

describe('mi compañera, once', () => {
  it('drops the second', () => {
    expect(oneColleague('Se lo paso a mi compañera y mi compañera te escribirá mañana.')).toBe('Se lo paso a mi compañera y te escribirá mañana.')
    expect(oneColleague('Mi compañera lo revisa. Mi compañera te contestará el lunes.')).toBe('Mi compañera lo revisa. Te contestará el lunes.')
  })
  it('does not pair her with "mi compañero, el quiropráctico"', () => {
    expect(oneColleague('Se lo paso a mi compañera. Mi compañero, el quiropráctico, lo verá.')).toBe('Se lo paso a mi compañera. El quiropráctico, lo verá.')
  })
  it('leaves one alone', () => {
    expect(oneColleague('Mi compañera te escribirá el lunes.')).toBe('Mi compañera te escribirá el lunes.')
    expect(oneColleague('Te verá mi compañero Matteo, el quiropráctico.')).toBe('Te verá mi compañero Matteo, el quiropráctico.')
  })
})

describe('the word clinic', () => {
  it('is Spanish, with its article', () => {
    expect(withoutClinicWord('La política de cancelación del clinic')).toBe('La política de cancelación de la clínica')
    expect(withoutClinicWord('El clinic te escribirá')).toBe('La clínica te escribirá')
    expect(withoutClinicWord('Ven al clinic')).toBe('Ven a la clínica')
    expect(withoutClinicWord('si encaja con el clínica')).toBe('si encaja con la clínica')
  })
  it('leaves names and good Spanish alone', () => {
    for (const text of ['Estamos en Sol Clinic', 'el historial clínico', 'del equipo clínico', 'la clínica']) expect(withoutClinicWord(text)).toBe(text)
  })
})

describe('el quiropráctico o la quiropráctica', () => {
  it('reads it from what the clinic wrote, then from the names', () => {
    expect(teamGender(['Manou'], 'El equipo: Un quiropráctico: Emmanuel Pérez (Manou).')).toBe('male')
    expect(teamGender(['Marta Ruiz', 'Lucía Gil'])).toBe('female')
    expect(teamGender(['Marta Ruiz', 'Matteo Gil'])).toBeNull()
    expect(teamGender(['Xeno'])).toBe('male')
    expect(teamGender(['Yael'])).toBeNull()
    expect(teamGender([])).toBeNull()
  })
  it('puts it right for a man', () => {
    expect(withTeamGender('Mi compañera, la quiropráctica, valorará tu espalda.', 'male', 'Manou')).toBe('Manou, el quiropráctico, valorará tu espalda.')
    expect(withTeamGender('Se lo paso a la quiropráctica y la quiropráctica te escribirá.', 'male')).toBe('Se lo paso al quiropráctico y el quiropráctico te escribirá.')
  })
  it('leaves the profession alone', () => {
    const text = 'La quiropráctica se usa para mejorar la movilidad, y la quiropráctica te ayuda con la postura.'
    expect(withTeamGender(text, 'male')).toBe(text)
    expect(withTeamGender(text, 'female')).toBe(text)
  })
  it('puts it right for a woman, and never says quiropractora', () => {
    expect(withTeamGender('Se lo paso al quiropráctico. El quiropráctico te dirá.', 'female')).toBe('Se lo paso a la quiropráctica. La quiropráctica te dirá.')
    expect(withTeamGender('La quiropractora te verá.', null)).toBe('La quiropráctica te verá.')
  })
})

describe('after booking, only whose visit it is', () => {
  const team = ['Marion Durand', 'Matteo Riva']
  it('names the one it is with', () => {
    expect(onlyTheirPractitioner('Reservado con Matteo. Marion, la quiropráctica, valorará tus migrañas.', 'Matteo Riva', team)).toBe('Reservado con Matteo. Matteo, el quiropráctico, valorará tus migrañas.')
  })
  it('keeps somebody they asked about', () => {
    const text = 'Reservado con Matteo. Marion no pasa consulta ese día.'
    expect(onlyTheirPractitioner(text, 'Matteo Riva', team, '¿Puede ser con Marion?')).toBe(text)
    expect(onlyTheirPractitioner(text, null, team)).toBe(text)
  })
})

describe('what was not for them', () => {
  it('is found and cut', () => {
    for (const s of ['Las dos opciones se ofrecen con quién las atiende:', 'La quiropráctica no; el quiropráctico Manou te verá.', 'Perdón, no lo digo: la cita es el lunes.', 'Tu compañera lo dejará grabado.', 'Llamo a offer_times.']) expect(noteToSelf(`Hola. ${s}`)).toBe(s)
    expect(withoutNotesToSelf('Tu cita es el lunes 4. Tu compañera lo dejará grabado. Hasta entonces.')).toBe('Tu cita es el lunes 4. Hasta entonces.')
    expect(withoutNotesToSelf('Tu compañera lo dejará grabado.')).toBe('Tu compañera lo dejará grabado.')
  })
  it('is not an ordinary reply', () => {
    for (const s of ['Mi compañera lo dejará apuntado.', 'La quiropráctica no trabaja los lunes.', 'Tengo dos horas con Marta.']) expect(noteToSelf(s)).toBeNull()
  })
})

describe('times announced and not given', () => {
  it('is caught, and becomes a question', () => {
    const text = 'La primera visita son 50 €. Estas son las citas más próximas:'
    expect(announcesNoTimes(text)).toBe('Estas son las citas más próximas:')
    expect(withoutEmptyAnnouncement(text, 'es')).toBe('La primera visita son 50 €. ¿Qué días y a qué hora te vendría bien?')
  })
  it('is not one that gives them', () => {
    expect(announcesNoTimes('Estas son las citas más próximas:\n- lunes 4 a las 19:00')).toBeNull()
    expect(announcesNoTimes('Para la primera visita: ropa cómoda.')).toBeNull()
  })
})

describe('the question asked, answered', () => {
  it('sees a price or a place left out', () => {
    expect(unansweredQuestion('¿Cuánto cuesta?', 'Tengo el lunes 4 a las 19:00. ¿Te viene bien?')).toBe('price')
    expect(unansweredQuestion('¿Dónde estáis?', 'Tengo el lunes 4 a las 19:00. ¿Te viene bien?')).toBe('place')
  })
  it('takes any answer, a no included', () => {
    expect(unansweredQuestion('¿Cuánto cuesta?', 'La primera visita son 70 €.')).toBeNull()
    expect(unansweredQuestion('¿Qué precio tiene?', 'El precio del plan te lo explica el quiropráctico.')).toBeNull()
    expect(unansweredQuestion('¿Dónde estáis?', 'Estamos en Calle Mayor 1.')).toBeNull()
    expect(unansweredQuestion('Vale, qué vale entonces', 'Perfecto')).toBeNull()
  })
})

describe('a closed day and nothing else', () => {
  it('wants a way to come', () => {
    expect(closedDayAndNothingElse('Los viernes la clínica no atiende, así que no podemos reservar el 15 de enero.', 'Solo tengo disponible el día 15, viernes.')).toBe(true)
    expect(closedDayAndNothingElse('Los viernes no atendemos. ¿Podrías otro día a primera hora?', 'Solo el viernes')).toBe(false)
    expect(closedDayAndNothingElse('Los viernes no atendemos. Tengo el jueves 14 a las 9:00.', 'Solo el viernes')).toBe(false)
    expect(closedDayAndNothingElse('El 25 está cerrado.', '¿Me mandáis la factura?')).toBe(false)
  })
})

describe('la semana que viene', () => {
  const friday = '2026-12-25'
  const offered = [{ date: '2027-01-04', time: '19:00' }, { date: '2027-01-05', time: '17:00' }]
  it('is not the week after it', () => {
    const text = 'No tenemos huecos antes de la semana que viene. Lo más pronto es el lunes 4 de enero a las 19:00.'
    expect(wrongWeek(text, offered, friday)).toBe('No tenemos huecos antes de la semana que viene.')
    expect(withRightWeek(text, offered)).toBe('No tenemos huecos antes del lunes 4 de enero. Lo más pronto es el lunes 4 de enero a las 19:00.')
    expect(wrongWeek('Tengo dos huecos para la semana que viene: el lunes 4 a las 19:00 o el martes 5 a las 17:00.', offered, friday)).not.toBeNull()
  })
  it('is right when it is right', () => {
    expect(wrongWeek('Tengo dos huecos para la semana que viene.', [{ date: '2026-12-29' }], friday)).toBeNull()
    expect(wrongWeek('La semana que viene no me queda nada. Tengo el lunes 4.', offered, friday)).toBeNull()
    expect(wrongWeek('Esta semana no tengo nada.', offered, friday)).toBeNull()
    expect(wrongWeek('Tengo el lunes 4 a las 19:00.', offered, friday)).toBeNull()
  })
})

describe('they said they would write', () => {
  it('is read as they say it', () => {
    for (const s of ['ya te diré la semana', 'ya os digo algo', 'De aquí un rato te escribo', 'Luego te aviso', 'mañana te digo', 'te confirmo mañana', "I'll let you know"]) expect(saysTheyWillWrite([s])).toBe(true)
    for (const s of ['vuelvo el 2 de enero', 'escríbeme el lunes', '¿te aviso mañana?', 'te escribo porque me duele la espalda', 'quiero cita']) expect(saysTheyWillWrite([s])).toBe(false)
  })
  it('is not answered with an offer to write', () => {
    expect(offersToWrite('Sin problema. ¿Te escribo yo el lunes por la mañana y lo vemos?')).toBe(true)
    expect(offersToWrite('Te escribiré el lunes.')).toBe(false)
    expect(withoutOfferToWrite('Sin problema. ¿Te escribo yo el lunes y lo vemos?')).toBe('Sin problema.')
    expect(withoutOfferToWrite('¿Te escribo yo el lunes?')).toBeNull()
  })
})

describe('what they asked of the times', () => {
  it('reads weekdays spoken of in general', () => {
    expect(weekdaysAsked(['lunes o viernes por la mañana'])).toEqual([1, 5])
    expect(weekdaysAsked(['un martes a partir del mediodía'])).toEqual([2])
    expect(weekdaysAsked(['los jueves me va bien'])).toEqual([4])
  })
  it('not one day, a date, or a day they cannot', () => {
    for (const s of ['el viernes', 'el martes 5 a las 9:00', 'el lunes no puedo', 'gracias']) expect(weekdaysAsked([s])).toEqual([])
  })
  it('tells what fits', () => {
    expect(fitsAsked({ date: '2027-01-04', time: '10:00' }, [1, 5], 'morning')).toBe(true)
    expect(fitsAsked({ date: '2027-01-04', time: '17:00' }, [1, 5], 'morning')).toBe(false)
    expect(fitsAsked({ date: '2027-01-06', time: '10:00' }, [1, 5], 'morning')).toBe(false)
  })
  it('reads a visit missed', () => {
    expect(saysTheyMissedIt(['Perdona, no pude ir ayer'])).toBe(true)
    expect(saysTheyMissedIt(['se me pasó la cita'])).toBe(true)
    expect(saysTheyMissedIt(['no podré ir mañana'])).toBe(false)
  })
  it('sees a day refused for its week', () => {
    expect(deniesForTheWeek('El 29 y el 30 caen en la semana siguiente; así que no puedo cambiarla.')).toBe(true)
    expect(deniesForTheWeek('La semana que viene tengo el martes a las 10:00.')).toBe(false)
  })
})

it('tells somebody who booked online about their own visit', () => {
  expect(bookedOnlineText({ date: '2027-01-04', time: '19:00' }, 'Marta Ruiz', 'es')).toBe('Veo que acabas de reservar tu cita para el lunes 4 de enero a las 19:00, con Marta. Te esperamos; si necesitas otra hora, dímelo y te la cambio.')
})

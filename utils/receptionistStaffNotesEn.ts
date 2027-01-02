// The receptionist's notes to the team, in English, for a clinic in the US.
//
// They are written in Spanish where each thing happens (receptionistBooking.ts,
// receptionistSend.ts and the jobs beside them), whatever the clinic's
// language, and a desk in Texas cannot act on "Ha enviado una nota de voz:
// escúchala y contéstale". Put in English here, at the one place a note is
// saved (receptionistSend.ts). A note not listed stays as it was written: a
// note in Spanish beats none.
//
// The openings are fixed: receptionistEventKind and latestHandoverReason read
// what a note records from them.

import { toUsWords } from './receptionistUsClinic'

export const HANDOVER_NOTE_PREFIX_EN = 'I passed this conversation to a person. Reason: '

const DAYS: Record<string, string> = { lunes: 'Monday', martes: 'Tuesday', miércoles: 'Wednesday', jueves: 'Thursday', viernes: 'Friday', sábado: 'Saturday', domingo: 'Sunday' }
const MONTHS: Record<string, string> = { enero: 'January', febrero: 'February', marzo: 'March', abril: 'April', mayo: 'May', junio: 'June', julio: 'July', agosto: 'August', septiembre: 'September', octubre: 'October', noviembre: 'November', diciembre: 'December' }
const DATE = new RegExp(`(?:(${Object.keys(DAYS).join('|')}),? )?(\\d{1,2}) de (${Object.keys(MONTHS).join('|')})(?:,| a las)? ?(\\d{1,2}:\\d{2})?`, 'gi')

const datesInEnglish = (text: string) =>
  text.replace(DATE, (_all, day: string | undefined, n: string, month: string, time: string | undefined) => `${day ? `${DAYS[day.toLowerCase()]}, ` : ''}${MONTHS[month.toLowerCase()]} ${n}${time ? ` at ${time}` : ''}`)

// Whole sentences first, then the pieces a note is put together from.
const SENTENCES: [RegExp, string][] = [
  [/^He pasado esta conversación a una persona\. Motivo: /, HANDOVER_NOTE_PREFIX_EN],
  [/^He reservado (.+?) para (.+?) el (?=[A-Z])/, 'I booked $1 for $2 on '],
  [/^He reservado (.+?) el (?=[A-Z])/, 'I booked $1 on '],
  [/^He movido su (.+?) del (?=[A-Z])(.+?) al (?=[A-Z])/, 'I moved their $1 from $2 to '],
  [/^He cancelado su (.+?) del (?=[A-Z])/, 'I cancelled their $1 on '],
  [/^He apuntado a la lista de espera para /, 'I added them to the waiting list for '],
  [/^He pasado su (.+?) del (?=[A-Z])(.+?) a nombre de (.+?) \(/, "I put their $1 on $2 in $3's name ("],
  [/^Le escribiré el (.+?) por la (mañana|tarde) para buscarle cita, como hemos quedado\./, 'I will text them on $1 ($2) to find them an appointment, as agreed.'],
  [/Cita del (.+?) cancelada automáticamente: pidió cambiarla \(.+?\) y no eligió otra hora en (\d+) minutos\./, 'Appointment on $1 cancelled automatically: they asked to change it and chose no other time within $2 minutes.'],
  [/Cita del (.+?) cancelada automáticamente: el depósito no se pagó a tiempo\./, 'Appointment on $1 cancelled automatically: the deposit was not paid in time.'],
  [/Ha escrito: «(.+?)»\. Describe un síntoma de alarma: que lo valore la quiropráctica o el quiropráctico\./, 'They wrote: "$1". That describes a warning sign: have the chiropractor assess it.'],
  [/Quiere poner una queja\. Ha escrito: «(.+?)»\./, 'They want to make a complaint. They wrote: "$1".'],
  [/Pide que le devuelvan dinero\. Ha escrito: «(.+?)»\./, 'They are asking for their money back. They wrote: "$1".'],
  [/Ha enviado una nota de voz: escúchala y contéstale\./, 'They sent a voice note: listen to it and answer them.'],
  [/Ha enviado una imagen o un documento de su cuerpo o de una prueba médica\..+?antes de contestarle\./, 'They sent a picture or document of their body or of a medical test. I did not comment on it: add it to their record and have the chiropractor review it before answering.'],
  [/La recepcionista no ha podido responder a su último mensaje\. Le he dicho que mi compañera le contestará\./, 'I could not answer their last message. I told them my colleague will.'],
  [/La recepcionista no ha podido responder a su último mensaje\./, 'I could not answer their last message.'],
  [/No he contestado porque esta persona respondió STOP y no se le pueden enviar SMS\. Llámala\./, 'I did not reply: this person replied STOP, so they cannot be texted. Call them.'],
  [/No he podido enviar mi respuesta( \(.+?\))?\. Te la he dejado como borrador: revísala y envíasela tú\./, 'I could not send my reply$1. It is there as a draft: check it and send it yourself.'],
  [/No ha dicho por qué: lee su último mensaje y contéstale\./, 'No reason was given: read their last message and answer them.'],
  [/Le he dicho: «(.+?)»\. Encárgate tú\./, 'I told them: "$1" Please take care of it.'],
  [/Mi respuesta ofrecía una hora de hoy que ya había pasado; la he dejado como borrador para que la revises\./, 'My reply offered a time today that had already passed; it is there as a draft for you to check.'],
  [/Ha escrito desde un número que está en la ficha de un menor.+?contéstale tú\./, 'They wrote from a number on a minor\'s record, and I do not answer minors. There is a draft: see who is writing and answer them yourself.'],
  [/Escribió cuando había alguien del equipo.+?envíaselo\./, 'They wrote while somebody from the team was in the conversation, and nobody has answered since. There is a draft: check it and send it.'],
  [/Escribió en una conversación que lleva alguien del equipo.+?Contéstale tú\./, 'They wrote in a conversation somebody from the team has, and nobody has answered in an hour. Please answer them.'],
  [/Tiene un mensaje sin contestar desde hace más de una hora\..+?contéstale tú\./, 'Their message has gone unanswered for over an hour. There is a draft: check it and send it, or answer them yourself.'],
  [/Ha escrito en una conversación que tienes en pausa.+?Contéstale tú\./, 'They wrote in a conversation where the receptionist is paused, and nobody has answered in an hour. Please answer them.'],
  [/Su mensaje nos llegó con mucho retraso.+?escríbele tú\./, 'Their message reached us very late and the receptionist does not answer late messages by itself. Nobody has answered them: please write to them.'],
  [/Quedé en escribirle hoy para buscarle cita y no puedo:.+$/, 'I agreed to text them today to find them an appointment and could not. Please write to them.'],
  [/Le ofrecí horas y no ha contestado\. Escríbele tú\./, 'I offered them times and they have not answered. Please write to them.'],
  [/Eligió la hora que le ofrecí, el (.+?); le pedí los datos.+$/, 'They chose the time I offered, $1; I asked for the details I need to book it and they have not answered. The time is held for a few hours: book it or write to them.'],
  [/Aceptó la hora que le ofrecí, el (.+?), y esa cita no está en la agenda\..+$/, 'They accepted the time I offered, $1, and that appointment is not in the calendar. Book it or answer them.'],
  [/Aceptó el (.+?), que le propusisteis por WhatsApp, y esa cita no está en la agenda\. Resérvasela\./, 'They accepted $1, which your team offered them, and that appointment is not in the calendar. Please book it.'],
  [/Le pregunté si le quitaba la cita del (.+?) y no ha contestado; sigue reservada\..+$/, 'I asked whether to cancel their appointment on $1 and they have not answered; it is still booked. Write to them or call before it.'],
  [/Pidió cambiar la cita del (.+?); le ofrecí otras horas y no ha contestado.+$/, 'They asked to change their appointment on $1; I offered other times and they have not answered, and it is still booked. Write to them or call before it.'],
  [/Tiene la cita a las (\d{1,2}:\d{2}), escribe hace (\d+) minutos o más y nadie le ha contestado/, 'Their appointment is at $1, they wrote $2 minutes ago or more and nobody has answered'],
  [/La cita la he cancelado yo, a las (\d{1,2}:\d{2}), porque lo pidió\./, 'I cancelled the appointment myself, at $1, because they asked.'],
  [/No he podido crear el depósito de esta cita \((.+?)\); revisad el cobro desde su ficha\./, 'I could not create the deposit for this appointment ($1); check the charge from their record.'],
]
const PIECES: [RegExp, string][] = [
  [/ Puede estar de camino\./, ' They may be on their way.'],
  [/ Se queda con su cita del (.+?)\./, ' They keep their appointment on $1.'],
  [/ Lo que cuenta \(anotado en la cita\): «(.+?)»\./, ' What they describe (noted on the appointment): "$1".'],
  [/ Aviso con (.+?) de antelación(?:;.+?)?: revisa si se aplica vuestra norma de cancelación\./, ' Notice given: $1. Check whether your cancellation policy applies.'],
  [/ Se le ha avisado por SMS\./, ' They were told by text.'],
  [/ Se le ha avisado\./, ' They were told.'],
  [/ No se le ha podido avisar.*?\./, ' They could not be told: write to them or call.'],
  [/ Sin cargo de cancelación: si corresponde, cóbralo desde el calendario\./, ' No cancellation fee was charged: if one applies, charge it from the calendar.'],
  [/ \(marcado como menor, con quien escribe como tutor\)/, ' (marked as a minor, with the person texting as guardian)'],
  [/ \(ficha nueva, menor, con quien escribe como tutor\)/, ' (new record, a minor, with the person texting as guardian)'],
  [/ \(familiar en su ficha\)/, ' (family on their record)'],
  [/ ?\(?ficha nueva, referida por quien escribe\)/, ' (new record, referred by the person texting)'],
  [/ \(referido por un paciente, anotado en su ficha\)/, ' (referred by a patient, noted on their record)'],
  [/ \(solo se le ofrecen huecos (.+?)\)/, ' (only offered times: $1)'],
]

/** A note as the team of a US clinic reads it. */
export function staffNoteInEnglish(note: string): string {
  let text = datesInEnglish(note)
  const before = text
  for (const [pattern, words] of [...SENTENCES, ...PIECES]) text = text.replace(pattern, words)
  if (text === before) return toUsWords(note)
  // "on Monday, January 4 con Ana en Dallas."
  if (/^I (?:booked|moved|put)/.test(text)) text = text.replace(/((?:[AP]M|:\d{2})) con /, '$1 with ').replace(/((?:[AP]M|:\d{2})(?: with [^.]+?)?) en /, '$1 at ')
  return toUsWords(text.replace('(mañana)', '(morning)').replace('(tarde)', '(afternoon)'))
}

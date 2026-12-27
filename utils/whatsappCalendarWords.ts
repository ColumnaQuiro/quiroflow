import type { ChoiceLanguage } from './cancellationReason'
import type { AccountRegion } from './money'
import { isOtherDayTap } from './receptionistOffers'
import { clockHourOptions } from './regionalClock'
import { regionalLocale } from './uiLanguage'

// Everything the calendar inside WhatsApp says to a patient, in the languages
// the clinic writes to patients in (choiceLanguage). The screens at Meta hold
// no words of their own except the title and a dropdown's label, which Meta
// does not let a server fill: every other one arrives with the screen.

export interface CalendarVisitWords {
  type: string
  practitioner: string | null
}

const withPerson = (language: ChoiceLanguage, name: string) => ({ es: `con ${name}`, en: `with ${name}`, fr: `avec ${name}` })[language]

/** "Seguimiento con Marta Soler", or the type alone when it is with whoever is on duty. */
export function calendarVisitLine(language: ChoiceLanguage, visit: CalendarVisitWords): string {
  return visit.practitioner ? `${visit.type} ${withPerson(language, visit.practitioner)}` : visit.type
}

const LOCALE: Record<ChoiceLanguage, string> = { es: 'es-ES', en: 'en-GB', fr: 'fr-FR' }

/** "jueves, 8 de enero", from a calendar date. */
export function calendarDayWords(language: ChoiceLanguage, date: string, region: AccountRegion = 'eu'): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString(regionalLocale(LOCALE[language], region), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
}

/** "10:45", or "10:45 AM" at a US clinic, from the "HH:MM" the diary uses. */
export function calendarTimeWords(language: ChoiceLanguage, time: string, region: AccountRegion = 'eu'): string {
  return new Date(`2026-01-05T${time}:00Z`).toLocaleTimeString(regionalLocale(LOCALE[language], region), { ...clockHourOptions(region), minute: '2-digit', timeZone: 'UTC' })
}

/** "jueves, 8 de enero, 10:45". */
export function calendarWhenWords(language: ChoiceLanguage, date: string, time: string, region: AccountRegion = 'eu'): string {
  return `${calendarDayWords(language, date, region)}, ${calendarTimeWords(language, time, region)}`
}

const WORDS = {
  es: {
    offerBody: 'Aquí tienes todos los días con horas libres.',
    offerButton: 'Elegir otro día',
    moveBody: 'Elige aquí el día y la hora que mejor te vengan.',
    moveButton: 'Cambiar la cita',
    bookBody: 'Elige el día que mejor te venga.',
    bookButton: 'Reservar cita',
    whatDoYouNeed: '¿Qué necesitas?',
    visitType: 'Tipo de visita',
    withWhom: '¿Con quién?',
    anyone: 'Con quien tenga hora antes',
    continue: 'Continuar',
    chooseDay: 'Elige el día',
    noDayWrite: '¿No te va bien ningún día? Escríbenos por el chat.',
    seeTimes: 'Ver horas',
    noTimeWrite: '¿No te va bien ninguna? Escríbenos por el chat.',
    review: 'Revisa tu cita',
    before: 'Antes',
    now: 'Ahora',
    when: 'Cuándo',
    visit: 'Visita',
    practitioner: 'Profesional',
    where: 'Dónde',
    payment: 'Pago',
    confirmMove: 'Confirmar el cambio',
    confirmBooking: 'Confirmar cita',
    backToChat: 'Volver al chat',
    sameVisit: 'Tu cita sigue igual',
    limitText: 'Para cambiarla otra vez, escríbenos por el chat y lo vemos contigo.',
    limitBookText: 'Para pedir otra cita, escríbenos por el chat y lo vemos contigo.',
    noTimesTitle: 'Ahora no hay horas libres',
    noTimesText: 'Escríbenos por el chat y te buscamos una.',
    expiredTitle: 'Este calendario ya no sirve',
    expiredText: 'Escríbenos por el chat y te mandamos otro.',
    doneTitle: 'Tu cita ya está guardada',
    doneText: 'Si necesitas cambiarla, escríbenos por el chat.',
    goneTitle: 'Esta cita ya no se puede cambiar aquí',
    goneText: 'Escríbenos por el chat y lo vemos contigo.',
    pickDay: 'Elige un día para ver sus horas.',
    pickTime: 'Elige una hora.',
    saving: 'Estamos guardando tu cita. Espera un momento.',
    failed: 'No hemos podido guardar la cita. Inténtalo otra vez o escríbenos por el chat.',
    doneChange: 'Si necesitas cambiarla, escríbenos por aquí.',
  },
  en: {
    offerBody: 'Here are all the days with free times.',
    offerButton: 'Choose another day',
    moveBody: 'Choose the day and time that suit you best here.',
    moveButton: 'Change the visit',
    bookBody: 'Choose the day that suits you best.',
    bookButton: 'Book a visit',
    whatDoYouNeed: 'What do you need?',
    visitType: 'Type of visit',
    withWhom: 'Who with?',
    anyone: 'Whoever is free first',
    continue: 'Continue',
    chooseDay: 'Choose the day',
    noDayWrite: 'No day suits you? Write to us in the chat.',
    seeTimes: 'See times',
    noTimeWrite: 'None of them suit you? Write to us in the chat.',
    review: 'Check your visit',
    before: 'Before',
    now: 'Now',
    when: 'When',
    visit: 'Visit',
    practitioner: 'Practitioner',
    where: 'Where',
    payment: 'Payment',
    confirmMove: 'Confirm the change',
    confirmBooking: 'Confirm the visit',
    backToChat: 'Back to the chat',
    sameVisit: 'Your visit has not changed',
    limitText: 'To change it again, write to us in the chat and we will sort it out with you.',
    limitBookText: 'To book another visit, write to us in the chat and we will sort it out with you.',
    noTimesTitle: 'There are no free times right now',
    noTimesText: 'Write to us in the chat and we will find you one.',
    expiredTitle: 'This calendar no longer works',
    expiredText: 'Write to us in the chat and we will send you another.',
    doneTitle: 'Your visit is already saved',
    doneText: 'If you need to change it, write to us in the chat.',
    goneTitle: 'This visit can no longer be changed here',
    goneText: 'Write to us in the chat and we will sort it out with you.',
    pickDay: 'Choose a day to see its times.',
    pickTime: 'Choose a time.',
    saving: 'We are saving your visit. One moment.',
    failed: 'We could not save the visit. Try again, or write to us in the chat.',
    doneChange: 'If you need to change it, write to us here.',
  },
  fr: {
    offerBody: 'Voici tous les jours avec des horaires libres.',
    offerButton: 'Choisir un autre jour',
    moveBody: 'Choisissez ici le jour et l’heure qui vous conviennent.',
    moveButton: 'Changer le RDV',
    bookBody: 'Choisissez le jour qui vous convient.',
    bookButton: 'Prendre rendez-vous',
    whatDoYouNeed: 'De quoi avez-vous besoin ?',
    visitType: 'Type de visite',
    withWhom: 'Avec qui ?',
    anyone: 'Le premier disponible',
    continue: 'Continuer',
    chooseDay: 'Choisissez le jour',
    noDayWrite: 'Aucun jour ne vous convient ? Écrivez-nous dans le chat.',
    seeTimes: 'Voir les horaires',
    noTimeWrite: 'Aucun ne vous convient ? Écrivez-nous dans le chat.',
    review: 'Vérifiez votre rendez-vous',
    before: 'Avant',
    now: 'Maintenant',
    when: 'Quand',
    visit: 'Visite',
    practitioner: 'Praticien',
    where: 'Où',
    payment: 'Paiement',
    confirmMove: 'Confirmer le changement',
    confirmBooking: 'Confirmer le rendez-vous',
    backToChat: 'Retour au chat',
    sameVisit: 'Votre rendez-vous ne change pas',
    limitText: 'Pour le changer à nouveau, écrivez-nous dans le chat.',
    limitBookText: 'Pour prendre un autre rendez-vous, écrivez-nous dans le chat.',
    noTimesTitle: 'Aucun horaire libre pour le moment',
    noTimesText: 'Écrivez-nous dans le chat et nous en chercherons un.',
    expiredTitle: 'Ce calendrier n’est plus valable',
    expiredText: 'Écrivez-nous dans le chat et nous en enverrons un autre.',
    doneTitle: 'Votre rendez-vous est déjà enregistré',
    doneText: 'Si vous devez le changer, écrivez-nous dans le chat.',
    goneTitle: 'Ce rendez-vous ne peut plus être changé ici',
    goneText: 'Écrivez-nous dans le chat.',
    pickDay: 'Choisissez un jour pour voir ses horaires.',
    pickTime: 'Choisissez une heure.',
    saving: 'Nous enregistrons votre rendez-vous. Un instant.',
    failed: 'Le rendez-vous n’a pas pu être enregistré. Réessayez ou écrivez-nous dans le chat.',
    doneChange: 'Si vous devez le changer, écrivez-nous ici.',
  },
} satisfies Record<ChoiceLanguage, Record<string, string>>

export const calendarWords = (language: ChoiceLanguage) => WORDS[language]

/** Under the calendar: what a crossed-out day is. */
export function calendarNoTimesOnDay(language: ChoiceLanguage, practitioner: string | null): string {
  const first = practitioner?.split(' ')[0]
  if (!first) return { es: 'Los días tachados no tienen horas libres.', en: 'Crossed-out days have no free times.', fr: 'Les jours barrés n’ont plus d’horaire libre.' }[language]
  return { es: `Los días tachados no tienen horas libres con ${first}.`, en: `Crossed-out days have no free times with ${first}.`, fr: `Les jours barrés n’ont plus d’horaire libre avec ${first}.` }[language]
}

export function calendarFreeTimesLabel(language: ChoiceLanguage, practitioner: string | null): string {
  if (!practitioner) return { es: 'Horas libres', en: 'Free times', fr: 'Horaires libres' }[language]
  return { es: `Horas libres con ${practitioner}`, en: `Free times with ${practitioner}`, fr: `Horaires libres avec ${practitioner}` }[language]
}

export function calendarTaken(language: ChoiceLanguage, time: string): string {
  return { es: `Las ${time} se acaban de ocupar. Elige otra hora.`, en: `${time} has just been taken. Choose another time.`, fr: `${time} vient d’être pris. Choisissez une autre heure.` }[language]
}

export function calendarChangesMade(language: ChoiceLanguage, used: number): string {
  if (used === 1) return { es: 'Ya has hecho 1 cambio', en: 'You have already made 1 change', fr: 'Vous avez déjà fait 1 changement' }[language]
  return { es: `Ya has hecho ${used} cambios`, en: `You have already made ${used} changes`, fr: `Vous avez déjà fait ${used} changements` }[language]
}

export function calendarMinutes(name: string, minutes: number): string {
  return `${name}, ${minutes} min`
}

/** "Una sesión de tu bono. Te quedarán 4." */
export function calendarBonoLine(language: ChoiceLanguage, leftNow: number): string {
  const left = Math.max(0, leftNow - 1)
  return {
    es: `Una sesión de tu bono. ${left === 1 ? 'Te quedará 1.' : `Te quedarán ${left}.`}`,
    en: `One session of your package. You will have ${left} left.`,
    fr: `Une séance de votre forfait. Il vous en restera ${left}.`,
  }[language]
}

/** What the chat says once it is saved: the visit, never the diary behind it. */
export function calendarDoneMessage(
  language: ChoiceLanguage,
  done: { kind: 'move' | 'book'; firstName: string | null; when: string; visit: string; address: string | null },
): string {
  const name = done.firstName?.trim() ? `, ${done.firstName.trim()}` : ''
  const opening = {
    es: done.kind === 'move' ? 'Cita cambiada' : 'Cita confirmada',
    en: done.kind === 'move' ? 'Visit changed' : 'Visit confirmed',
    fr: done.kind === 'move' ? 'Rendez-vous modifié' : 'Rendez-vous confirmé',
  }[language]
  return [`${opening}${name}.`, '', `*${done.when}*`, done.visit, ...(done.address ? [done.address] : []), '', WORDS[language].doneChange].join('\n')
}

/** What the patient's side of the conversation reads once they finish. */
export function calendarChosenLine(language: ChoiceLanguage, when: string): string {
  return { es: `He elegido: ${when}`, en: `I have chosen: ${when}`, fr: `J’ai choisi : ${when}` }[language]
}

/** The message's text and its button, by where the calendar appears. */
export function calendarMessage(language: ChoiceLanguage, source: 'offer' | 'reminder' | 'recall'): { body: string; button: string } {
  const w = WORDS[language]
  if (source === 'offer') return { body: w.offerBody, button: w.offerButton }
  if (source === 'reminder') return { body: w.moveBody, button: w.moveButton }
  return { body: w.bookBody, button: w.bookButton }
}

/** What went under the receptionist's times, unasked, until 27 Dec 2026: still in the conversations of those days. */
const LINES_UNDER_TIMES = ['Si no te va bien ninguno, aquí tienes todos los días.', 'If none of those suit you, here are all the days.', 'Si aucun ne vous convient, voici tous les jours.']

/**
 * The conversation as the receptionist reads it: without a tap on «Otro día»
 * that the calendar has answered, nor the calendar. Her offer is still the
 * last thing she said, so there is nothing to answer, and one of its times
 * tapped afterwards is still a time accepted from it.
 *
 * A tap with something else of theirs still unanswered before it stays: that
 * is hers to answer, and the tap is the newest thing they said.
 */
export function withoutAnsweredOtherDay<T extends { direction: string; body: string; sent_by_ai?: boolean | null }>(turns: T[]): T[] {
  const kept: T[] = []
  for (const turn of turns) {
    const ours = turn.direction === 'outbound' && turn.sent_by_ai === true
    if (ours && LINES_UNDER_TIMES.some((line) => turn.body.startsWith(line))) continue
    if (ours && Object.values(WORDS).some((w) => turn.body.startsWith(w.offerBody))) {
      const [before, tap] = kept.slice(-2)
      if (tap?.direction === 'inbound' && isOtherDayTap(tap.body) && before?.direction === 'outbound') kept.pop()
      continue
    }
    kept.push(turn)
  }
  return kept
}

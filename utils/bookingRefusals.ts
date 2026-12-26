import type { BookingLanguage } from './bookingLanguage'

// create_public_booking's refusals are English sentences, which the page used
// to show as they were -- to Spanish patients too. Each is said here in the
// page's language; one not listed is still shown as the function wrote it.
export const BOOKING_REFUSALS: Record<string, Record<BookingLanguage, string>> = {
  'An email address is required to book': { es: 'Indique su correo electrónico.', en: 'Please enter your email address.', fr: 'Veuillez indiquer votre adresse e-mail.' },
  'Email required': { es: 'Indique su correo electrónico.', en: 'Please enter your email address.', fr: 'Veuillez indiquer votre adresse e-mail.' },
  'A phone number is required to book': { es: 'Indique su número de móvil.', en: 'Please enter your mobile number.', fr: 'Veuillez indiquer votre numéro de portable.' },
  'That phone number does not look right': { es: 'Ese número no parece correcto. Revíselo, por favor.', en: 'That number does not look right. Please check it.', fr: 'Ce numéro ne semble pas correct. Veuillez le vérifier.' },
  'First name required': { es: 'Indique su nombre.', en: 'Please enter your first name.', fr: 'Veuillez indiquer votre prénom.' },
  'That time is no longer available': { es: 'Esa hora ya no está disponible. Elija otra, por favor.', en: 'That time is no longer available. Please choose another.', fr: 'Ce créneau n’est plus disponible. Veuillez en choisir un autre.' },
  'That time is too soon to book online': { es: 'Esa hora es demasiado pronto para reservar online. Elija una más adelante, por favor.', en: 'That time is too soon to book online. Please choose a later one.', fr: 'Ce créneau est trop proche pour réserver en ligne. Veuillez en choisir un plus tard.' },
  'Cannot book a time in the past': { es: 'Esa hora ya ha pasado. Elija otra, por favor.', en: 'That time has already passed. Please choose another.', fr: 'Ce créneau est déjà passé. Veuillez en choisir un autre.' },
  'That date is too far in advance to book online': { es: 'Esa fecha está demasiado lejos para reservar online. Elija una más cercana, por favor.', en: 'That date is too far ahead to book online. Please choose an earlier one.', fr: 'Cette date est trop éloignée pour réserver en ligne. Veuillez en choisir une plus proche.' },
  'That class is not on at that time': { es: 'Esa sesión no se imparte a esa hora.', en: 'That session is not on at that time.', fr: 'Cette séance n’a pas lieu à cette heure-là.' },
  // Raised by appointments_class_place when the last place went while the
  // patient was filling in the form.
  'That class is full': { es: 'Esa sesión se acaba de completar. Elija otra, por favor.', en: 'That session has just filled up. Please choose another one.', fr: 'Cette séance vient d’être complète. Veuillez en choisir une autre.' },
  'That class has been cancelled': { es: 'Esa sesión se ha cancelado. Elija otra, por favor.', en: 'That session has been cancelled. Please choose another one.', fr: 'Cette séance a été annulée. Veuillez en choisir une autre.' },
  // They cancelled more often than the clinic allows without coming (20261226193000).
  'No changes left -- please contact the clinic': { es: 'Esta cita no se puede reservar online. Llame o escriba a la clínica, por favor.', en: 'This appointment cannot be booked online. Please call or message the clinic.', fr: 'Ce rendez-vous ne peut pas être réservé en ligne. Veuillez appeler le cabinet ou lui écrire.' },
  'This appointment type is only available to new patients': { es: 'Este servicio solo pueden reservarlo pacientes nuevos.', en: 'This service can only be booked by new patients.', fr: 'Ce service est réservé aux nouveaux patients.' },
  // A first-visit type, booked by someone with a completed visit on record,
  // whatever the type's own "who can book" says.
  'A first visit is only for patients who have not been before': { es: 'Ya ha venido antes a la clínica, y la primera visita es solo para pacientes nuevos. Para su próxima cita, llame o escriba a la clínica.', en: 'You have been to the clinic before, and a first visit is only for new patients. For your next appointment, please call or message the clinic.', fr: 'Vous êtes déjà venu au cabinet, et la première visite est réservée aux nouveaux patients. Pour votre prochain rendez-vous, appelez ou écrivez au cabinet.' },
  // Refused when no record has this email, or the record has it but not this
  // mobile number: both have to match what the clinic holds.
  'This appointment type is only available to existing patients': { es: 'Este servicio es solo para pacientes de la clínica. Si ya lo es, use el correo y el móvil que tiene registrados en la clínica, o llame para reservar.', en: 'This service is only for existing patients. If you are one, use the email and mobile number the clinic has for you, or call to book.', fr: 'Ce service est réservé aux patients du cabinet. Si vous l’êtes, utilisez l’e-mail et le numéro de portable que le cabinet a enregistrés, ou appelez pour réserver.' },
  'Invalid or expired discount code': { es: 'El código de descuento no es válido o ha caducado.', en: 'That discount code is not valid or has expired.', fr: 'Ce code de réduction n’est pas valide ou a expiré.' },
  'This discount code has reached its usage limit': { es: 'Ese código de descuento ya no puede usarse más.', en: 'That discount code has reached its usage limit.', fr: 'Ce code de réduction a atteint sa limite d’utilisation.' },
  'Practitioner not available': { es: 'Ese profesional ya no está disponible. Elija otra hora, por favor.', en: 'That practitioner is no longer available. Please choose another time.', fr: 'Ce praticien n’est plus disponible. Veuillez choisir un autre créneau.' },
  'Appointment type not available': { es: 'Ese servicio ya no se puede reservar online.', en: 'That service can no longer be booked online.', fr: 'Ce service ne peut plus être réservé en ligne.' },
  'Clinic not available for online booking': { es: 'Esta clínica no acepta reservas online ahora mismo.', en: 'This clinic is not taking online bookings right now.', fr: 'Ce cabinet n’accepte pas de réservations en ligne pour le moment.' },
  'Not found': { es: 'Esta clínica no acepta reservas online ahora mismo.', en: 'This clinic is not taking online bookings right now.', fr: 'Ce cabinet n’accepte pas de réservations en ligne pour le moment.' },
}

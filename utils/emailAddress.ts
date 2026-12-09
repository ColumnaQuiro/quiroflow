/**
 * The address an email can actually be sent to, or null when what is stored
 * cannot be one.
 *
 * Patient and lead addresses are typed by hand at the desk, imported, or
 * written by the WhatsApp receptionist, so a stored value can be "maria@",
 * "maria@gmail" or two addresses in one field. Resend refuses all of those
 * ("Invalid `to` field"), and an automation that hands it one fails the step,
 * retries it on every run and reports each attempt as an error -- although no
 * retry can change the address. Deliberately permissive: anything with one
 * @, no spaces or separators, and a dot in the domain passes, so a real
 * address is never held back by this check.
 */
export function sendableEmailAddress(raw: string | null | undefined): string | null {
  const email = (raw ?? '').trim()
  if (!email) return null
  return /^[^\s@<>,;:"()[\]]+@[^\s@<>,;:"()[\]]+\.[^\s@<>,;:"()[\].]{2,}$/.test(email) ? email : null
}

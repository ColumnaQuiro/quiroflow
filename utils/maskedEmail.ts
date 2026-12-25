/**
 * An email address short enough to recognise as one's own and not to read as
 * somebody else's: `ra…@gmail.com`. For the sign-in screen, which anybody
 * holding the phone can see. Null for anything that is not an address.
 */
export function maskedEmail(email: string | null | undefined): string | null {
  const at = email?.lastIndexOf('@') ?? -1
  if (!email || at < 1 || at === email.length - 1) return null
  const name = email.slice(0, at)
  return `${name.slice(0, name.length > 3 ? 2 : 1)}…${email.slice(at)}`
}

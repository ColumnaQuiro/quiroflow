/**
 * Which copy of a form a patient is sent.
 *
 * A patient has one open copy of a form at a time. Every message that carried
 * one used to make its own (welcome, first notice, each reminder), so the
 * patient filled in one and the others stayed "Awaiting patient" for good:
 * at one clinic, 21 of the 24 patients who had filled theirs in still showed
 * one pending, and staff asked them to do it again.
 */
export interface OpenFormCopy {
  created_at: string
  updated_at: string
  language: string | null
}

/** Somebody has answered in it, or staff changed it, since it was made. */
export function formCopyStarted(copy: Pick<OpenFormCopy, 'created_at' | 'updated_at'>): boolean {
  return new Date(copy.updated_at).getTime() > new Date(copy.created_at).getTime()
}

/**
 * The open copy to send again, of the ones this patient has of one form, or
 * null to make a new one. One already started is always kept: a new copy
 * would lose its answers. One nobody touched is replaced when the clinic has
 * changed the form since, or when it is now sent in another language.
 */
export function openCopyToReuse<T extends OpenFormCopy>(copies: T[], form: { updatedAt: string | null; language: string | null }): T | null {
  const newest = [...copies].sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
  const started = newest.find(formCopyStarted)
  if (started) return started
  return (
    newest.find(
      (c) =>
        (c.language ?? 'es') === (form.language ?? 'es') &&
        (!form.updatedAt || new Date(c.created_at).getTime() >= new Date(form.updatedAt).getTime()),
    ) ?? null
  )
}

/** Whether a copy completed then still counts, for a form with this validity (doc_templates.valid_months; none = for good). */
export function formStillValid(completedAt: string, validMonths: number | null | undefined, now = new Date()): boolean {
  if (!validMonths) return true
  const until = new Date(completedAt)
  until.setMonth(until.getMonth() + validMonths)
  return until.getTime() > now.getTime()
}

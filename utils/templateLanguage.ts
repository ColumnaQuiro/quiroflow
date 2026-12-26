// Which language of a WhatsApp template a person is sent.
//
// Meta approves a template one language at a time, all under the same name
// ("revision_review_request" in es and en). A step set to send in the
// patient's language takes theirs when that variant is approved: the exact
// code first, then the base language, so a patient marked 'en' gets 'en_US'.
// Null when there is no such variant, and the step's own language is used.

export function templateVariantForLanguage(candidates: { language: string; status?: string }[], language: string | null | undefined): string | null {
  if (!language) return null
  const approved = candidates.filter((t) => !t.status || t.status === 'APPROVED')
  const base = (l: string) => l.split('_')[0]!.toLowerCase()
  return (approved.find((t) => t.language === language) ?? approved.find((t) => base(t.language) === base(language)))?.language ?? null
}

// The language a step's template is sent in, whatever the patient speaks.
// A step can be set to 'es' while Meta only holds the template as 'es_ES'
// (or the reverse): the same message, under a code Meta will not accept for
// it. Sending the step's code anyway is refused with (#132001) "template name
// does not exist in the translation" (Sentry JAVASCRIPT-NUXT-4K), while the
// body and buttons were already being read from the regional variant. So the
// exact code when Meta has it, else an approved variant of the same base
// language, else the step's own code unchanged.
export function templateLanguageToSend(candidates: { language: string; status?: string }[], configured: string): string {
  if (candidates.some((t) => t.language === configured)) return configured
  return templateVariantForLanguage(candidates, configured) ?? configured
}

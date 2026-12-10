import { TemplateCreateError, createWhatsAppTemplate } from '~/server/utils/whatsappTemplateCreate'
import { WhatsAppTemplatesError, fetchWhatsAppTemplates } from '~/server/utils/whatsappTemplates'
import { DEFAULT_TEMPLATES, defaultTemplateDraft, defaultTemplateProblems, findDefaultTemplate, type DefaultTemplateResult } from '~/utils/whatsappDefaultTemplates'
import { TEMPLATE_LANGUAGES } from '~/utils/whatsappTemplateDraft'

// Sends QuiroFlow's own templates to Meta for a clinic, one language at a
// time under the default's fixed name, and puts each one in the account
// column of the message it is for -- so a reminder starts using it the moment
// Meta approves it, with nothing more to choose.

export interface DefaultTemplateRequest {
  key: string
  /** The body for each language to send, {{n}} numbered as the default's slots. */
  bodies: Record<string, string>
}

/**
 * The PDF a document header is reviewed with. Meta wants a sample file with
 * the template; any one-page PDF will do, and the real receipt replaces it on
 * every send. Made here, so a clinic sending the defaults has nothing to upload.
 */
async function samplePdf(): Promise<{
  data: Buffer
  type: string
  filename: string
}> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib')
  const doc = await PDFDocument.create()
  const page = doc.addPage([420, 595])
  const font = await doc.embedFont(StandardFonts.Helvetica)
  page.drawText('Recibo / Receipt R-0042', { x: 48, y: 520, size: 16, font })
  page.drawText('Ajuste / Adjustment          45,00 EUR', {
    x: 48,
    y: 480,
    size: 11,
    font,
  })
  return {
    data: Buffer.from(await doc.save()),
    type: 'application/pdf',
    filename: 'recibo-ejemplo.pdf',
  }
}

export async function sendDefaultTemplates(admin: any, accountId: string, requests: DefaultTemplateRequest[], origin: string): Promise<DefaultTemplateResult[]> {
  let atMeta
  try {
    atMeta = await fetchWhatsAppTemplates(admin, accountId)
  } catch (err) {
    if (err instanceof WhatsAppTemplatesError)
      throw createError({
        statusCode: err.statusCode,
        statusMessage: err.message,
      })
    throw err
  }

  // Only the columns a default can be put in: what is chosen there already.
  const columns = [...new Set(DEFAULT_TEMPLATES.flatMap((d) => (d.columns ? [d.columns.name] : [])))]
  const { data: account } = await admin.from('accounts').select(columns.join(', ')).eq('id', accountId).maybeSingle()
  const results: DefaultTemplateResult[] = []
  let pdf: Awaited<ReturnType<typeof samplePdf>> | null = null

  for (const request of requests) {
    const d = findDefaultTemplate(request.key)
    if (!d)
      throw createError({
        statusCode: 400,
        statusMessage: `Unknown template: ${request.key}`,
      })
    const result: DefaultTemplateResult = {
      key: d.key,
      name: d.name,
      created: [],
      existing: [],
      failed: [],
      assigned: false,
    }

    for (const [language, rawBody] of Object.entries(request.bodies ?? {})) {
      const body = String(rawBody ?? '').trim()
      if (!TEMPLATE_LANGUAGES.some((l) => l.code === language)) {
        result.failed.push({
          language,
          problem: {
            en: 'That language is not offered.',
            es: 'Ese idioma no se ofrece.',
          },
        })
        continue
      }
      // Already there, approved or not: sending it again would be refused
      // ("content in this language already exists") and change nothing.
      if (atMeta.some((t) => t.name === d.name && t.language === language)) {
        result.existing.push(language)
        continue
      }
      const problem = defaultTemplateProblems(d, language, body)[0]
      if (problem) {
        result.failed.push({ language, problem })
        continue
      }
      if (d.header === 'document' && !pdf) pdf = await samplePdf()
      try {
        await createWhatsAppTemplate(admin, accountId, defaultTemplateDraft(d, language, body), d.header === 'document' ? pdf : null, origin)
        result.created.push(language)
      } catch (err) {
        if (!(err instanceof TemplateCreateError)) throw err
        result.failed.push({
          language,
          problem: err.problem ?? { en: err.message, es: err.message },
        })
      }
    }

    // Put in its message's column, unless the clinic already chose one there:
    // a template of its own is never replaced by this.
    const sent = [...result.created, ...result.existing]
    if (d.columns && sent.length && !String(account?.[d.columns.name] ?? '').trim()) {
      const language = sent.includes('es') ? 'es' : sent[0]!
      const { error } = await admin
        .from('accounts')
        .update({ [d.columns.name]: d.name, [d.columns.language]: language })
        .eq('id', accountId)
      if (error) console.error(`[whatsapp] default ${d.key} not assigned:`, error.message)
      else {
        result.assigned = true
        if (account) account[d.columns.name] = d.name
      }
    }
    results.push(result)
  }
  return results
}

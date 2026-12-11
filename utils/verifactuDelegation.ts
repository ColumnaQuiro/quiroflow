// "QuiroFlow envía por ti" by signed document (colaboración social): where a
// clinic's delegation stands, when someone is reminded, what the emails say,
// and the text of the document itself. Pure, so it is unit-tested; the server
// routes and server/utils/verifactuAlerts.ts do the reading and sending.

export type DelegationRoute = 'apoderamiento' | 'colaboracion_social'

export interface DelegationFacts {
  route: DelegationRoute
  requestedAt: string
  signedDocumentUploadedAt: string | null
  acceptedAt: string | null
  returnedAt: string | null
}

/**
 * - to-sign    QuiroFlow chosen, no document yet
 * - returned   QuiroFlow sent the document back; the clinic uploads again
 * - in-review  a document is waiting for QuiroFlow
 * - confirmed  QuiroFlow confirmed it; records go with the platform certificate
 *
 * An apoderamiento has no document: it is in review from the moment it is
 * asked for, until QuiroFlow confirms it.
 */
export type DelegationState = 'to-sign' | 'returned' | 'in-review' | 'confirmed'

export function delegationState(d: DelegationFacts): DelegationState {
  if (d.acceptedAt) return 'confirmed'
  if (d.route === 'apoderamiento') return 'in-review'
  if (d.returnedAt) return 'returned'
  return d.signedDocumentUploadedAt ? 'in-review' : 'to-sign'
}

/** Days after choosing QuiroFlow (or a return) before the clinic is reminded to upload. */
export const DELEGATION_UPLOAD_REMINDER_DAYS = 3
/** Working days a document may wait for QuiroFlow before its owners are told. */
export const DELEGATION_REVIEW_WORKING_DAYS = 2

/** `from` plus `days` working days (Monday to Friday, by the UTC calendar). */
export function addWorkingDays(from: Date, days: number): Date {
  const d = new Date(from.getTime())
  let left = days
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1)
    const wd = d.getUTCDay()
    if (wd !== 0 && wd !== 6) left--
  }
  return d
}

export interface DelegationAlert {
  kind: 'upload-reminder' | 'review'
  /** Stored in verifactu_alerts (kind 'delegation'), so each goes once. */
  key: string
}

/**
 * The delegation alerts due now, not counting those already sent.
 *  - upload-reminder: to the clinic, three days after QuiroFlow was chosen (or
 *    the document returned) with nothing uploaded since.
 *  - review: to QuiroFlow, when a document has waited more than two working
 *    days for it.
 */
export function delegationAlertsDue(d: DelegationFacts, now: Date, alreadySent: Set<string>): DelegationAlert[] {
  if (d.route !== 'colaboracion_social') return []
  const state = delegationState(d)
  const out: DelegationAlert[] = []
  if (state === 'to-sign' || state === 'returned') {
    const since = state === 'returned' ? d.returnedAt! : d.requestedAt
    const key = `upload-reminder:${since}`
    if (now.getTime() - new Date(since).getTime() >= DELEGATION_UPLOAD_REMINDER_DAYS * 86_400_000 && !alreadySent.has(key)) {
      out.push({ kind: 'upload-reminder', key })
    }
  }
  if (state === 'in-review' && d.signedDocumentUploadedAt) {
    const key = `review:${d.signedDocumentUploadedAt}`
    if (now.getTime() > addWorkingDays(new Date(d.signedDocumentUploadedAt), DELEGATION_REVIEW_WORKING_DAYS).getTime() && !alreadySent.has(key)) {
      out.push({ kind: 'review', key })
    }
  }
  return out
}

/**
 * True when records waiting for the AEAT are only waiting for QuiroFlow to
 * confirm a document it already has. The 15-minute "not accepted" alert stays
 * quiet then: the clinic has done its part, and QuiroFlow has its own alert.
 */
export function recordsAlertSilenced(d: DelegationFacts | null): boolean {
  return !!d && d.route === 'colaboracion_social' && delegationState(d) === 'in-review'
}

// --- the document --------------------------------------------------------------

/** A company (sociedad) rather than a person: Spanish NIFs of legal entities start with one of these letters. */
export function nifIsCompany(nif: string | null | undefined): boolean {
  return /^[ABCDEFGHJNPQRSUVW]/i.test((nif ?? '').trim())
}

/**
 * "C/ de Colón 12, Valencia" → street "C/ de Colón", number "12", town
 * "Valencia". Only a first guess for the form, which the person corrects.
 */
export function splitFiscalAddress(address: string | null | undefined): { street: string; number: string; town: string } {
  const text = (address ?? '').trim()
  if (!text) return { street: '', number: '', town: '' }
  const parts = text.split(',').map((p) => p.trim()).filter(Boolean)
  const first = parts[0] ?? ''
  // The town is the last part without the postcode in front of it.
  const town = parts.length > 1 ? parts[parts.length - 1]!.replace(/^\d{5}\s*/, '') : ''
  const m = first.match(/^(.*?)[\s,]+(?:n\.?º\s*)?(\d+[a-z]?)\b(.*)$/i)
  if (m) return { street: m[1]!.trim(), number: m[2]!, town }
  return { street: first, number: '', town }
}

export interface AnnexInput {
  company: boolean
  /** The clinic, as the obligado tributario. */
  legalName: string
  nif: string
  town: string
  street: string
  number: string
  /** Who signs for it (company), or the person themselves. */
  signerName: string
  signerNif: string
  signerTown: string
  signerStreet: string
  signerNumber: string
  /** QuiroFlow's company, the representative. */
  platformName: string
  platformNif: string
  place: string
  date: Date
}

// Two paragraphs held apart from the sections, so the i18n extractor does not
// read a two-string array as an [English, Spanish] pair: this text is Spanish
// only, and the AEAT's.
const DATA_PROCESSING: string[] = []
DATA_PROCESSING.push(
  'El tratamiento de los datos se realizará conforme al Reglamento (UE) 2016/679 del Parlamento Europeo y del Consejo, de 27 de abril de 2016, relativo a la protección de las personas físicas en lo que respecta al tratamiento de datos personales y a la libre circulación de estos datos y por el que se deroga la Directiva 95/46/CE, y a la Ley Orgánica 3/2018, de 5 de diciembre, de Protección de Datos Personales y garantía de los derechos digitales, y la finalidad de dicho tratamiento es la aplicación del sistema tributario y aduanero.',
  'El colaborador social facilitará la información prevista en el artículo 13 del RGPD en los términos del artículo 11 de la LOPDGDD.',
)

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const blank = (v: string, dots = 20) => (v.trim() ? v.trim() : '.'.repeat(dots))

/**
 * Anexo I of the Resolución of 18 Dec 2024 (BOE-A-2024-27600), word for word,
 * with the clinic's details filled in. "El texto de este documento normalizado
 * no podrá ser modificado": only the blanks change. A company fills the
 * second paragraph and a person the first; the other is left out.
 */
export function representationAnnex(input: AnnexInput): { title: string; sections: { heading: string; paragraphs: string[] }[]; place: string; notes: string[] } {
  const grantor = input.company
    ? `La Entidad (razón social) ${blank(input.legalName, 40)} NIF ${blank(input.nif)}, con domicilio fiscal en (municipio) ${blank(input.town)} (vía pública) ${blank(input.street, 30)} n.º ${blank(input.number, 6)} y en su nombre don/doña ${blank(input.signerName, 40)} como representante legal según documento justificativo que se adjunta, con NIF ${blank(input.signerNif)}, y domicilio fiscal en (municipio) ${blank(input.signerTown)} (vía pública) ${blank(input.signerStreet, 30)} n.º ${blank(input.signerNumber, 6)}`
    : `Don/doña ${blank(input.signerName || input.legalName, 40)} NIF ${blank(input.signerNif || input.nif)}, con domicilio fiscal en (municipio) ${blank(input.town)} (vía pública) ${blank(input.street, 30)} n.º ${blank(input.number, 6)}`
  const d = input.date
  const when = `En ${blank(input.place)} a ${d.getDate()} de ${MONTHS[d.getMonth()]} de ${d.getFullYear()}`
  return {
    title:
      'Modelo de otorgamiento de la representación directa de los obligados tributarios a empresas suministradoras de software para la remisión de ficheros que contienen registros de facturación generados por sistemas de emisión de facturas, en la Sede electrónica de la Agencia Estatal de Administración Tributaria',
    sections: [
      {
        heading: 'Otorgamiento de la representación:',
        paragraphs: [
          grantor,
          `Otorga su representación a ${input.platformName}, NIF ${input.platformNif}, como firmante o adherido al Acuerdo de colaboración entre la Agencia Estatal de Administración Tributaria y ${input.platformName}, para la remisión de ficheros que contienen registros de facturación generados por sistemas de emisión de facturas, en la Sede electrónica de la Agencia Tributaria.`,
          'La presente autorización se circunscribe al mencionado envío electrónico, sin que confiera al remisor la condición de representante del otorgante para intervenir en otros actos o para recibir todo tipo de comunicaciones de la Administración Tributaria en nombre del obligado tributario, aun cuando éstas fueran consecuencia del envío realizado.',
          'Asimismo, la persona otorgante autoriza a que sus datos personales sean tratados de manera automatizada a los exclusivos efectos de la remisión por medios telemáticos.',
        ],
      },
      {
        heading: 'Aceptación de la representación:',
        paragraphs: [
          'Con la firma del presente escrito la persona representante acepta la representación conferida y responde de la autenticidad de la firma de la persona otorgante, así como de la copia del DNI (1) de la misma que acompaña a este documento. Sólo se acreditará esta representación ante la Administración Tributaria cuando ésta lo inste al representante.',
        ],
      },
      {
        heading: 'Tratamiento de datos:',
        paragraphs: [
          ...DATA_PROCESSING,
        ],
      },
      {
        heading: 'Normas aplicables:',
        paragraphs: [
          'Ley General Tributaria (Ley 58/2003). Representación voluntaria: artículo 46.',
          'Ley 39/2015, de 1 de octubre, del Procedimiento Administrativo Común de las Administraciones Públicas. Representación: artículo 5.',
          'Reglamento (UE) 2016/679 del Parlamento Europeo y del Consejo, de 27 de abril de 2016, relativo a la protección de las personas físicas en lo que respecta al tratamiento de datos personales y a la libre circulación de estos datos y por el que se deroga la Directiva 95/46/CE (RGPD). Información que deberá facilitarse cuando los datos personales se obtengan del interesado: artículo 13.',
          'Ley Orgánica 3/2018, de 5 de diciembre, de Protección de Datos Personales y garantía de los derechos digitales (LOPDGDD). Transparencia e información al afectado: artículo 11.',
        ],
      },
    ],
    place: when,
    notes: [
      'El texto de este documento normalizado no podrá ser modificado, sin perjuicio de la facultad de los interesados de otorgar su representación en términos diferentes, acreditándola por cualquier otro medio válido en Derecho.',
      '(1) DNI o documento equivalente de identificación de personas extranjeras.',
      '(2) Si es persona jurídica deberá figurar también el sello de la entidad, salvo que conste la firma con un certificado electrónico de persona jurídica.',
    ],
  }
}

// --- the emails (Spanish: everything a clinic is SENT is, CLAUDE.md) -------------

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const wrap = (body: string[]) => ['<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#111">', ...body, '</div>'].join('')

/** To QuiroFlow's owners: a clinic uploaded its signed document. */
export function delegationUploadedEmail(input: { clinicName: string; nif: string | null; signerName: string | null; settingsUrl: string }): { subject: string; html: string } {
  return {
    subject: `VeriFactu: ${input.clinicName} ha subido su documento de representación`,
    html: wrap([
      `<p><strong>${escapeHtml(input.clinicName)}</strong>${input.nif ? ` (${escapeHtml(input.nif)})` : ''} ha subido el documento de representación firmado${input.signerName ? ` por ${escapeHtml(input.signerName)}` : ''}, con su DNI.</p>`,
      '<p>Revísalo y confírmalo, o devuélvelo con el motivo. Hasta entonces no se envía nada a la AEAT por esta clínica.</p>',
      `<p><a href="${escapeHtml(input.settingsUrl)}">Abrir Ajustes → VeriFactu</a></p>`,
    ]),
  }
}

/** To the clinic's owners: QuiroFlow confirmed the document. */
export function delegationConfirmedEmail(input: { clinicName: string; settingsUrl: string }): { subject: string; html: string } {
  return {
    subject: 'VeriFactu: QuiroFlow ya envía tus facturas a la AEAT',
    html: wrap([
      `<p>Hemos revisado y confirmado el documento de representación de <strong>${escapeHtml(input.clinicName)}</strong>.</p>`,
      '<p>Desde ahora QuiroFlow envía tus registros de facturación a la AEAT en tu nombre, empezando por los que estaban pendientes. No tienes que hacer nada más.</p>',
      `<p><a href="${escapeHtml(input.settingsUrl)}">Ver Ajustes → VeriFactu</a></p>`,
    ]),
  }
}

/** To the clinic's owners: QuiroFlow sent the document back. */
export function delegationReturnedEmail(input: { clinicName: string; reason: string; settingsUrl: string }): { subject: string; html: string } {
  return {
    subject: 'VeriFactu: hay que corregir el documento de representación',
    html: wrap([
      `<p>No hemos podido confirmar el documento de representación de <strong>${escapeHtml(input.clinicName)}</strong>:</p>`,
      `<blockquote style="margin:0 0 12px;padding:8px 12px;border-left:3px solid #ddd;color:#333">${escapeHtml(input.reason)}</blockquote>`,
      '<p>Corrígelo y vuelve a subirlo. Mientras, las facturas se siguen registrando y se enviarán todas al confirmarlo.</p>',
      `<p><a href="${escapeHtml(input.settingsUrl)}">Subirlo en Ajustes → VeriFactu</a></p>`,
    ]),
  }
}

/** To the clinic's owners: QuiroFlow was chosen and nothing is uploaded yet. */
export function delegationUploadReminderEmail(input: { clinicName: string; returned: boolean; settingsUrl: string }): { subject: string; html: string } {
  return {
    subject: 'VeriFactu: falta el documento firmado',
    html: wrap([
      input.returned
        ? `<p>Hace ${DELEGATION_UPLOAD_REMINDER_DAYS} días te devolvimos el documento de representación de <strong>${escapeHtml(input.clinicName)}</strong> y todavía no se ha vuelto a subir.</p>`
        : `<p>Elegiste que QuiroFlow envíe a la AEAT las facturas de <strong>${escapeHtml(input.clinicName)}</strong>, pero todavía falta el documento de representación firmado.</p>`,
      '<p>Hasta que lo subas no se envía nada a la AEAT. Las facturas se siguen registrando y se enviarán todas cuando lo confirmemos.</p>',
      `<p><a href="${escapeHtml(input.settingsUrl)}">Firmar el documento en Ajustes → VeriFactu</a></p>`,
    ]),
  }
}

/** To QuiroFlow's owners: a document has waited more than two working days. */
export function delegationReviewOverdueEmail(input: { clinicName: string; uploadedAt: string; settingsUrl: string }): { subject: string; html: string } {
  const when = new Date(input.uploadedAt).toLocaleDateString('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'long' })
  return {
    subject: `VeriFactu: el documento de ${input.clinicName} lleva más de ${DELEGATION_REVIEW_WORKING_DAYS} días laborables sin revisar`,
    html: wrap([
      `<p><strong>${escapeHtml(input.clinicName)}</strong> subió su documento de representación el ${escapeHtml(when)} y sigue sin confirmar ni devolver.</p>`,
      '<p>Sus registros no se envían a la AEAT hasta entonces.</p>',
      `<p><a href="${escapeHtml(input.settingsUrl)}">Revisarlo en Ajustes → VeriFactu</a></p>`,
    ]),
  }
}

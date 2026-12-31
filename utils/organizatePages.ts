import { parse as parseHtml, type HTMLElement } from 'node-html-parser'

// Organízate's pages, read. Which pages, and why each one is safe to open, is
// in server/utils/organizate.ts; this is only the parsing, kept apart so it
// can be tested on its own. Only the import job loads it, on demand
// (server/utils/organizateImportJob.ts): the parser has no place in the chunk
// every request evaluates.

// \s covers the non-breaking spaces the pages are full of.
const squash = (s: string) => s.replace(/\s+/g, ' ').trim()
const textOf = (el: HTMLElement | null | undefined) => (el ? squash(el.structuredText) : '')

// --- the HTML itself -----------------------------------------------------------------

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])
const TABLE_PARTS = new Set(['td', 'th', 'tr', 'thead', 'tbody', 'tfoot'])
/** Opening one of these ends the open one before it, as in a browser. */
const SIBLINGS: Record<string, string[]> = { option: ['option'], li: ['li'], td: ['td', 'th'], th: ['td', 'th'], tr: ['tr', 'td', 'th'] }
/** What a list of those sits in: a table inside a cell does not end that cell. */
const HOLDERS = new Set(['table', 'select', 'ul', 'ol'])
// A quote only opens a value right after its =. Elsewhere it is a stray one, as
// in a patient's tabs (style="display:none""), and the tag still ends at its >.
const TAG = /<!--[\s\S]*?-->|<(script|style|textarea)\b[\s\S]*?<\/\1\s*>|<(\/?)([a-z][a-z0-9]*)((?:=\s*(?:"[^"]*"|'[^']*')|=(?!\s*["'])|[^=>])*)>/gi

/**
 * The same page with every tag closed where a browser would close it.
 * Organízate leaves some open (a <label> in the Morosidad form, an <i> in each
 * of its rows) and the parser then loses what they were in: the whole form, or
 * the row, which reads as nobody owing anything.
 */
export function organizateBalanced(html: string): string {
  const open: string[] = []
  const closeTo = (n: number) => open.splice(n).reverse().map((t) => `</${t}>`).join('')
  const out = html.replace(TAG, (whole, raw: string | undefined, slash: string | undefined, name: string | undefined) => {
    if (raw || !name) return whole
    const tag = name.toLowerCase()
    if (VOID.has(tag)) return slash ? '' : whole
    if (!slash) {
      let from = open.length
      for (let i = open.length - 1; SIBLINGS[tag] && i >= 0 && !HOLDERS.has(open[i]!); i--) if (SIBLINGS[tag].includes(open[i]!)) from = i
      const ended = closeTo(from)
      open.push(tag)
      return ended + whole
    }
    // A stray closing tag does not reach outside the cell or table it is in.
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i] === tag) return closeTo(i)
      if (open[i] === 'table' || (tag !== 'table' && !TABLE_PARTS.has(tag) && (open[i] === 'td' || open[i] === 'th'))) break
    }
    return ''
  })
  return out + closeTo(0)
}

const parse = (html: string) => parseHtml(organizateBalanced(html))

// --- forms and tables ---------------------------------------------------------------

type Field = { value: string; label: string }

/** Every named control of a form as the page shows it: a select is its chosen option, an unticked box is absent. */
export function organizateForm(root: HTMLElement): Map<string, Field> {
  const out = new Map<string, Field>()
  for (const el of root.querySelectorAll('input, textarea, select')) {
    const name = el.getAttribute('name')
    if (!name) continue
    const tag = el.tagName.toLowerCase()
    if (tag === 'select') {
      const options = el.querySelectorAll('option')
      const chosen = options.find((o) => o.hasAttribute('selected'))
      // A list with nothing chosen shows its first option in a browser, and
      // here that is a placeholder ("Seleccione…"): nothing was chosen.
      if (chosen) out.set(name, { value: chosen.getAttribute('value') ?? textOf(chosen), label: textOf(chosen) })
      continue
    }
    if (tag === 'textarea') { out.set(name, { value: el.textContent.trim(), label: '' }); continue }
    const type = (el.getAttribute('type') ?? 'text').toLowerCase()
    if (['submit', 'button', 'image', 'file', 'password'].includes(type)) continue
    if ((type === 'checkbox' || type === 'radio') && !el.hasAttribute('checked')) continue
    out.set(name, { value: el.getAttribute('value') ?? (type === 'checkbox' ? '1' : ''), label: '' })
  }
  return out
}

const headerKey = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/**
 * The page's data table that has all of `columns`, as rows by header. Headers
 * are compared without accents or case ("Última visita" is "ultima visita").
 * Null when the page has no such table: that is a page that changed, or the
 * wrong page, and must not read as "no rows".
 */
export function organizateTable(html: string, columns: string[]): Record<string, string>[] | null {
  for (const table of parse(html).querySelectorAll('table')) {
    const head = table.querySelectorAll('tr').find((tr) => tr.querySelectorAll('th').length > 1)
    if (!head) continue
    const keys = head.querySelectorAll('th, td').map((c) => headerKey(textOf(c)))
    if (!columns.every((c) => keys.includes(c))) continue
    return table.querySelectorAll('tr').filter((tr) => tr !== head).flatMap((tr) => {
      const cells = tr.querySelectorAll('td')
      if (cells.length !== keys.length) return []
      return [Object.fromEntries(keys.map((k, i) => [k, textOf(cells[i])]))]
    })
  }
  return null
}

// --- a patient's details --------------------------------------------------------------

export interface OrganizatePatient {
  id: string
  nombre: string
  apellidos: string
  apodo: string
  dni: string
  codigo: string
  nacimiento: string
  sexo: string
  observaciones: string
  importante: string
  /** The four numbers, each with the note beside it ("madre", "trabajo"). */
  telefonos: { numero: string; nota: string }[]
  email: string
  direccion: string
  cp: string
  localidad: string
  provincia: string
  profesion: string
  conocer: string
  tutores: { etiqueta: string; nombre: string; dni: string; telefono: string; email: string }[]
  /** Which messages the patient agreed to, by channel: reminders, birthdays, advertising. */
  envios: { canal: 'email' | 'sms' | 'whatsapp'; tipo: 'rec' | 'cum' | 'pub' }[]
}

/** Null when the page is not that patient's details. */
export function parseOrganizatePatient(html: string, id: string): OrganizatePatient | null {
  const root = parse(html)
  const form = root.querySelectorAll('form').find((f) => f.querySelector('[name="apellidos"]') && f.querySelector('[name="nombre"]'))
  if (!form) return null
  const f = organizateForm(form)
  const v = (name: string) => (f.get(name)?.value ?? '').trim()
  if (v('id_pac') && v('id_pac') !== id) return null
  const chosen = (name: string) => { const c = f.get(name); return c && c.value && c.value !== '0' ? c.label : '' }
  const tutores = [1, 2, 3, 4].flatMap((n) => {
    const t = {
      etiqueta: v(`tut_etiqueta[${n}]`), nombre: [v(`tut_nombre[${n}]`), v(`tut_apellidos[${n}]`)].filter(Boolean).join(' '),
      dni: v(`tut_dni[${n}]`), telefono: v(`tut_telefono[${n}]`), email: v(`tut_email[${n}]`),
    }
    return t.nombre || t.telefono || t.email ? [t] : []
  })
  const envios: OrganizatePatient['envios'] = []
  for (const name of f.keys()) {
    const m = name.match(/^pacientes_envios\[\d+\]\[(email|sms|whatsapp)_(rec|cum|pub)\]$/)
    if (m) envios.push({ canal: m[1] as 'email', tipo: m[2] as 'rec' })
  }
  return {
    id,
    nombre: v('nombre'), apellidos: v('apellidos'), apodo: v('apodo'), dni: v('cifnif'), codigo: v('codigo_aux'), nacimiento: v('fechanac'), sexo: v('sexo'),
    observaciones: v('observaciones'), importante: v('importante'),
    telefonos: ([['tlffijo', 'ref_t1'], ['tlfmovil', 'ref_t2'], ['tlf3', 'ref_t3'], ['tlf4', 'ref_t4']] as const).flatMap(([n, ref]) => (v(n) ? [{ numero: v(n), nota: v(ref) }] : [])),
    email: v('email'), direccion: v('direccion'), cp: v('codigopostal'), localidad: v('localidad'), provincia: v('provincia'),
    profesion: chosen('profesion') || v('profesion'), conocer: chosen('id_formaconocer'),
    tutores, envios,
  }
}

// --- the lists the app itself shows ---------------------------------------------------
// A list is a page with a filter form; the rows come from posting that form.
// Its fields go back exactly as the page rendered them, with the filter and
// "every row" on top, and nothing else.

/** The filter form of a list or report, as the page would send it. Null when the page has none. */
export function organizateListForm(html: string): [string, string][] | null {
  return formFields(parse(html).querySelectorAll('form').find((f) => f.querySelector('[name="pag_act"]')))
}

/** The form that filters a patient's history, the same way. */
export function organizateHistoryForm(html: string): [string, string][] | null {
  return formFields(parse(html).querySelectorAll('form').find((f) => f.querySelector('[name="codigo"]') && f.querySelector('[name="filtros[]"]')))
}

function formFields(form: HTMLElement | undefined): [string, string][] | null {
  if (!form) return null
  const out: [string, string][] = []
  for (const el of form.querySelectorAll('input, textarea, select')) {
    const name = el.getAttribute('name')
    if (!name) continue
    const tag = el.tagName.toLowerCase()
    if (tag === 'select') {
      const chosen = el.querySelectorAll('option').filter((o) => o.hasAttribute('selected'))
      const sent = el.hasAttribute('multiple') ? chosen : chosen.length ? chosen.slice(-1) : el.querySelectorAll('option').slice(0, 1)
      for (const o of sent) out.push([name, o.getAttribute('value') ?? textOf(o)])
      continue
    }
    if (tag === 'textarea') { out.push([name, el.textContent]); continue }
    const type = (el.getAttribute('type') ?? 'text').toLowerCase()
    if (['submit', 'button', 'image', 'file', 'reset'].includes(type)) continue
    if ((type === 'checkbox' || type === 'radio') && !el.hasAttribute('checked')) continue
    out.push([name, el.getAttribute('value') ?? ''])
  }
  return out
}

export interface OrganizateListPatient { id: string; nombre: string; apellidos: string; dni: string; primera: string; ultima: string }

/** The "Listado de pacientes" report: everybody, with the number every other page knows them by. */
export function parseOrganizatePatientList(html: string): OrganizateListPatient[] | null {
  const rows = organizateTable(html, ['no', 'nombre', 'apellidos']) ?? organizateTable(html, ['n', 'nombre', 'apellidos'])
  return rows?.flatMap((r) => {
    const id = (r.no ?? r.n ?? '').trim()
    return /^\d+$/.test(id) ? [{ id, nombre: r.nombre ?? '', apellidos: r.apellidos ?? '', dni: r.dni ?? '', primera: r['primera visita'] ?? '', ultima: r['ultima visita'] ?? '' }] : []
  }) ?? null
}

export interface OrganizateTreatment { nombre: string; minutos: number; importe: string }

export function parseOrganizateTreatments(html: string): OrganizateTreatment[] | null {
  return organizateTable(html, ['nombre', 'duracion', 'importe'])?.flatMap((r) => {
    const m = r.duracion?.match(/^(\d{1,2}):(\d{2})$/)
    return r.nombre ? [{ nombre: r.nombre, minutos: m ? Number(m[1]) * 60 + Number(m[2]) : 0, importe: r.importe ?? '' }] : []
  }) ?? null
}

export interface OrganizateBonoType { nombre: string; precio: string; sesiones: number }

export function parseOrganizateBonoTypes(html: string): OrganizateBonoType[] | null {
  for (const table of parse(html).querySelectorAll('table')) {
    const head = table.querySelectorAll('th').map((c) => headerKey(textOf(c)))
    if (head[0] !== 'nombre' || head[1] !== 'precio') continue
    return table.querySelectorAll('tr').flatMap((tr) => {
      const cells = tr.querySelectorAll('td').map(textOf)
      // The sessions have no header of their own: "24 ses."
      const n = cells.map((c) => c.match(/^(\d+) ses\.?/i)?.[1]).find(Boolean)
      return cells.length > 2 && cells[0] ? [{ nombre: cells[0], precio: cells[1]!, sesiones: Number(n ?? 0) }] : []
    })
  }
  return null
}

/** One row of the "Citas - General" report. It names the patient and nothing more. */
export interface OrganizateAppointment { fecha: string; hora: string; agenda: string; paciente: string; tratamiento: string; precio: string; bono: boolean; estado: string }

export function parseOrganizateAppointments(html: string): OrganizateAppointment[] | null {
  return organizateTable(html, ['fecha', 'hora', 'agenda', 'paciente', 'tratamiento', 'estado'])?.map((r) => ({
    fecha: r.fecha!, hora: r.hora!, agenda: r.agenda!, paciente: r.paciente!, tratamiento: r.tratamiento!, precio: r.precio ?? '', bono: !!r.bono, estado: r.estado!,
  })) ?? null
}

/** One row of the "Cancelaciones" report: a cancelled appointment is on no other list. */
export interface OrganizateCancellation { fecha: string; hora: string; agenda: string; paciente: string; tratamiento: string; motivo: string }

export function parseOrganizateCancellations(html: string): OrganizateCancellation[] | null {
  return organizateTable(html, ['fecha', 'hora', 'agenda', 'paciente', 'tratamiento', 'motivo'])?.map((r) => ({
    fecha: r.fecha!, hora: r.hora!, agenda: r.agenda!, paciente: r.paciente!, tratamiento: r.tratamiento!, motivo: r.motivo!,
  })) ?? null
}

/** One payment of Caja > Resumen: the money, what it was for, and the day of what it was for. */
export interface OrganizatePayment { id: string; fecha: string; dni: string; paciente: string; concepto: string; fechasConcepto: string[]; importe: string; forma: string }

export function parseOrganizatePayments(html: string): OrganizatePayment[] | null {
  for (const table of parse(html).querySelectorAll('table')) {
    const keys = table.querySelectorAll('th').map((c) => headerKey(textOf(c)))
    const at = (k: string) => keys.indexOf(k)
    if (['fecha', 'paciente', 'concepto', 'importe', 'forma de pago'].some((k) => at(k) < 0)) continue
    return table.querySelectorAll('tr').flatMap((tr) => {
      const cells = tr.querySelectorAll('td')
      // The payment's own number is only on its buttons.
      const id = tr.outerHTML.match(/btn_ticket\(\s*'?(\d+)/)?.[1] ?? tr.outerHTML.match(/'pago_edit'\s*,\s*'(\d+)'/)?.[1]
      if (!id || cells.length !== keys.length) return []
      const cell = (k: string) => (at(k) < 0 ? '' : textOf(cells[at(k)]))
      const fechasConcepto = tr.querySelectorAll('[data-original-title], [title]')
        .flatMap((e) => [e.getAttribute('data-original-title'), e.getAttribute('title')])
        .filter((v): v is string => !!v && /^\d{2}\/\d{2}\/\d{4}$/.test(v.trim())).map((v) => v.trim())
      return [{ id, fecha: cell('fecha'), dni: cell('dni cif'), paciente: cell('paciente'), concepto: cell('concepto'), fechasConcepto: [...new Set(fechasConcepto)], importe: cell('importe'), forma: cell('forma de pago') }]
    })
  }
  return null
}

/** One line of Caja > Morosidad, by concept: what a visit or a bono cost, and what is still owed on it. */
export interface OrganizateDebt { paciente: string; tipo: string; fecha: string; total: string; restante: string }

export function parseOrganizateDebts(html: string): OrganizateDebt[] | null {
  return organizateTable(html, ['paciente', 'tipo', 'fecha', 'total', 'restante'])?.map((r) => ({
    paciente: r.paciente!, tipo: r.tipo!, fecha: r.fecha!, total: r.total!, restante: r.restante!,
  })) ?? null
}

// --- a patient's bonos ----------------------------------------------------------------

export interface OrganizateBono {
  codigo: string
  nombre: string
  comprado: string
  caduca: string
  /** "11/24" on the page is what is LEFT of the total, with every booked visit already taken off, the ones still to come included. */
  quedan: number
  total: number
  /** The visits it pays for, past and to come: "05/01/27 11:30". */
  sesiones: string[]
}

/** Empty for a patient with no bonos; null when the page is not the bonos page. */
export function parseOrganizateBonos(html: string): OrganizateBono[] | null {
  const root = parse(html)
  const table = root.querySelectorAll('table').find((t) => {
    const keys = t.querySelectorAll('th').map((c) => headerKey(textOf(c)))
    return ['codigo', 'bono', 'sesiones', 'caducidad'].every((k) => keys.includes(k))
  })
  if (!table) return null
  // The day it was bought is only in the label over the list:
  // "02/12/2026 (195) - BONO 24 INICIO 11 / 24".
  const bought = new Map([...textOf(root).matchAll(/(\d{2}\/\d{2}\/\d{4}) \((\d+)\) - /g)].map((m) => [m[2]!, m[1]!]))
  const out: OrganizateBono[] = []
  for (const tr of table.querySelectorAll('tr')) {
    const cells = tr.querySelectorAll('td').map(textOf)
    if (tr.classList.contains('group')) {
      const i = cells.findIndex((c) => /^-?\d+\s*\/\s*\d+$/.test(c))
      if (i < 2) continue
      const [quedan, total] = cells[i]!.split('/').map(Number) as [number, number]
      out.push({ codigo: cells[i - 2]!, nombre: cells[i - 1]!, comprado: bought.get(cells[i - 2]!) ?? '', caduca: cells[i + 1] ?? '', quedan, total, sesiones: [] })
      continue
    }
    const when = cells.map((c) => c.match(/\d{2}\/\d{2}\/\d{2,4} \d{1,2}:\d{2}/)?.[0]).find(Boolean)
    if (when) out[out.length - 1]?.sesiones.push(when)
  }
  return out
}

// --- documents in the history -----------------------------------------------------------

/** The months a patient's history has something in, newest first as the page lists them: "2026-12". */
export const parseOrganizateMonths = (html: string) => [...new Set([...html.matchAll(/mostrar_mes\(\s*'(\d{4}-\d{2})'/g)].map((m) => m[1]!))]

export interface OrganizateDoc {
  /** The entry's own two numbers ("10-131"): the kind of entry, and which one. */
  id: string
  fecha: string
  titulo: string
  texto: string
  /** The query of the page that hands out its PDF, when it has one. */
  pdf: string | null
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** One month of a patient's history, filtered to documents and notes. The page writes the day and month; the year is the one asked for. */
export function parseOrganizateDocs(html: string, month: string): OrganizateDoc[] {
  return parse(html).querySelectorAll('.post-timelines').flatMap((card) => {
    const star = card.querySelectorAll('[id]').map((e) => e.getAttribute('id')!.match(/^star_(\d+)_(\d+)$/)).find(Boolean)
    if (!star) return []
    const all = textOf(card)
    const day = all.match(/(\d{1,2}) de ([A-Za-zñ]+)/)
    const mm = day ? MONTHS.indexOf(day[2]!.toLowerCase()) + 1 : 0
    const fecha = mm ? `${day![1]!.padStart(2, '0')}/${String(mm).padStart(2, '0')}/${month.slice(0, 4)}` : `01/${month.slice(5)}/${month.slice(0, 4)}`
    // Only a page that hands out a PDF, never one that prints, e-mails or edits.
    const pdf = card.querySelectorAll('a[href]').map((a) => a.getAttribute('href')!.replace(/&amp;/g, '&'))
      .map((h) => h.match(/^(?:\.?\/)?index\.php\?(opcion=[a-z_]+&vista=[a-z_]*pdf[a-z_]*(?:&[a-z_]+=[\w-]+)*)$/i)?.[1])
      .find((q) => !!q && !/mail|enviar|imprimir|borrar|del/i.test(q)) ?? null
    const texto = textOf(card.querySelector('.social-msg'))
    const titulo = texto.replace(/\s*Documento\.pdf\s*$/i, '').trim()
    return [{ id: `${star[1]}-${star[2]}`, fecha, titulo: titulo || 'Documento', texto, pdf }]
  })
}

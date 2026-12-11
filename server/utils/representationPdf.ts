import type { PDFFont, PDFPage } from 'pdf-lib'
import { type AnnexInput, representationAnnex } from '~/utils/verifactuDelegation'

// The Anexo I representation document as a one- or two-page A4 PDF, filled in
// and ready to sign: with a certificate (AutoFirma and the like sign a PDF as
// it is) or by hand. pdf-lib is loaded here, not at the top: server/utils is
// evaluated on every cold start (CLAUDE.md), and only this route needs it.

const MARGIN = 56
const WIDTH = 595.28
const HEIGHT = 841.89

function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word
    if (font.widthOfTextAtSize(next, size) > maxWidth && line) {
      lines.push(line)
      line = word
    } else {
      line = next
    }
  }
  if (line) lines.push(line)
  return lines
}

export async function representationPdf(input: AnnexInput): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  const doc = await PDFDocument.create()
  doc.setTitle('Documento de representación — VERI*FACTU')
  doc.setSubject('Anexo I, Resolución de 18 de diciembre de 2024 (BOE-A-2024-27600)')
  doc.setCreator('QuiroFlow')
  const regular = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const ink = rgb(0.07, 0.07, 0.07)
  const grey = rgb(0.4, 0.4, 0.4)
  const annex = representationAnnex(input)

  let page: PDFPage = doc.addPage([WIDTH, HEIGHT])
  let y = HEIGHT - MARGIN
  const maxWidth = WIDTH - MARGIN * 2

  function write(text: string, opts: { font?: PDFFont; size?: number; color?: ReturnType<typeof rgb>; gap?: number } = {}) {
    const font = opts.font ?? regular
    const size = opts.size ?? 9.5
    const leading = size * 1.4
    for (const line of wrap(text, font, size, maxWidth)) {
      if (y - leading < MARGIN) {
        page = doc.addPage([WIDTH, HEIGHT])
        y = HEIGHT - MARGIN
      }
      page.drawText(line, { x: MARGIN, y: y - size, size, font, color: opts.color ?? ink })
      y -= leading
    }
    y -= opts.gap ?? 6
  }

  write('ANEXO I', { font: bold, size: 11, gap: 4 })
  write(annex.title, { font: bold, size: 10, gap: 14 })
  for (const section of annex.sections) {
    write(section.heading, { font: bold, size: 9.5, gap: 4 })
    for (const p of section.paragraphs) write(p)
    y -= 6
  }

  // The two signatures side by side, as in the model.
  if (y - 110 < MARGIN) {
    page = doc.addPage([WIDTH, HEIGHT])
    y = HEIGHT - MARGIN
  }
  const col = maxWidth / 2
  for (const [i, label] of ['Otorgante (2)', 'Representante (2)'].entries()) {
    const x = MARGIN + i * col
    const lines = wrap(annex.place, regular, 9, col - 16)
    lines.forEach((line, n) => page.drawText(line, { x, y: y - 9 - n * 12, size: 9, font: regular, color: ink }))
    page.drawText(label, { x, y: y - 9 - lines.length * 12 - 6, size: 9, font: bold, color: ink })
    page.drawLine({ start: { x, y: y - 100 }, end: { x: x + col - 24, y: y - 100 }, thickness: 0.5, color: grey })
  }
  y -= 120

  for (const note of annex.notes) write(note, { size: 8, color: grey, gap: 3 })

  return await doc.save()
}

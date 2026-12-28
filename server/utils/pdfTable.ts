/**
 * How tall a table row is: its tallest cell plus the gap, never less than the
 * one-line height the table is drawn at. The rows used to advance by that
 * fixed height, so a description that wrapped was printed under the next one.
 * Measured in the font the row is about to be drawn in.
 */
export function pdfRowHeight(doc: PDFKit.PDFDocument, cells: { text: string; width: number }[], oneLine: number, gap = 6): number {
  return Math.max(oneLine, ...cells.map((c) => doc.heightOfString(c.text || ' ', { width: c.width }) + gap))
}

/**
 * Where to draw something `height` tall that would start at y: right there, or
 * at the top of a new page when it does not fit. Without it pdfkit opens a page
 * for each cell that falls past the bottom: 45 lines came out as 53 pages.
 */
export function pdfFitOnPage(doc: PDFKit.PDFDocument, y: number, height: number): number {
  if (y + height <= doc.page.height - 50) return y
  doc.addPage()
  return 50
}

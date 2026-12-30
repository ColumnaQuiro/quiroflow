import type { ImportedBlockSummary } from '../utils/importedInvoices'

// How the blocks of utils/importedInvoices.ts are named on screen. "Factura"
// only for what was one in the other program.
export function useImportedLabels() {
  const t = useT()

  function title(b: Pick<ImportedBlockSummary, 'program' | 'kind'>): string {
    if (!b.program) return t('Charges imported from another program', 'Cargos importados de otro programa')
    return b.kind === 'factura' ? t(`Facturas issued in ${b.program}`, `Facturas emitidas en ${b.program}`) : t(`Charges imported from ${b.program}`, `Cargos importados de ${b.program}`)
  }

  function caveat(b: Pick<ImportedBlockSummary, 'program' | 'kind' | 'numbersUnknown'>, taxName = 'IVA'): string {
    if (b.kind === 'cargo') return t('These are not facturas: they are charges in the patient’s account, and can include bono sessions paid for earlier. They are in no other total.', 'No son facturas: son cargos en la cuenta del paciente y pueden incluir sesiones de bono pagadas antes. No se suman a ningún otro total.')
    const apart = taxName === 'IVA'
      ? t('With their original numbering and amount. They are not added to QuiroFlow’s totals or to its IVA.', 'Con su numeración y su importe originales. No se suman a los totales de QuiroFlow ni a su IVA.')
      : t(`With their original numbering and amount. They are not added to QuiroFlow’s totals or to its ${taxName}.`, `Con su numeración y su importe originales. No se suman a los totales de QuiroFlow ni a su ${taxName}.`)
    return b.numbersUnknown ? `${apart} ${t(`${b.numbersUnknown} show the number QuiroFlow gave them (PHI-): the printed one is known once the original PDFs are imported.`, `${b.numbersUnknown} muestran el número que les dio QuiroFlow (PHI-): el impreso se sabe al importar los PDF originales.`)}` : apart
  }

  function countLine(b: Pick<ImportedBlockSummary, 'count' | 'kind'>): string {
    if (b.kind === 'factura') return b.count === 1 ? t('1 factura', '1 factura') : t(`${b.count} facturas`, `${b.count} facturas`)
    return b.count === 1 ? t('1 charge', '1 cargo') : t(`${b.count} charges`, `${b.count} cargos`)
  }

  return { title, caveat, countLine }
}

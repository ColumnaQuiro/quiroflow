// Whether an account issues Spanish facturas (with their VeriFactu record) for
// the money it takes. A clinic in the United States does not: its receipt
// (INV-) is the document the patient gets, and a superbill is what they send
// to their insurer (server/utils/superbillData.ts). Everything that issues a
// factura or a rectificativa asks this first -- useFacturas() at the desk and
// in the app, issueFacturaServer() for money that arrives with nobody at a
// screen -- and issue_factura() refuses in the database as well.
//
// Relative imports only: utils/ is auto-imported by mobile/ too.
import { accountRegion } from './money'

export function issuesFacturas(region: string | null | undefined): boolean {
  return accountRegion(region) !== 'us'
}

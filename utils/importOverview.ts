// Settings › Import, proposal B (canvas «Ajustes 10», 18 Dec 2026): what the
// page keeps of «Comprobar la migración» between visits, so its table can say
// how many records PracticeHub holds beside how many came across.
//
// That check reads every patient, payment, invoice and bono from PracticeHub,
// which takes minutes on a large clinic, so it is not run on every page load.
// Its last answer is kept in this browser, per clinic, until it is run again.

export interface PracticeHubReconcileSummary {
  /** The reconciliation's row: patients, payments, invoices or packages. */
  key: string
  phCount: number
  /** In PracticeHub, not here. */
  missing: number
  /** Here with a PracticeHub reference PracticeHub no longer has. */
  extra: number
  /** Left out on purpose, and why. */
  leftOut: { count: number; why: string } | null
}

export interface PracticeHubReconcileSnapshot {
  at: string
  rows: PracticeHubReconcileSummary[]
}

const reconcileStorageKey = (accountId: string) => `qf-import-reconcile:${accountId}`

export function readPracticeHubReconcile(accountId: string | null | undefined): PracticeHubReconcileSnapshot | null {
  if (!accountId || !import.meta.client) return null
  try {
    const raw = localStorage.getItem(reconcileStorageKey(accountId))
    const parsed = raw ? (JSON.parse(raw) as PracticeHubReconcileSnapshot) : null
    return parsed && Array.isArray(parsed.rows) ? parsed : null
  } catch {
    return null
  }
}

export function savePracticeHubReconcile(accountId: string | null | undefined, rows: PracticeHubReconcileSummary[]): PracticeHubReconcileSnapshot | null {
  if (!accountId || !import.meta.client) return null
  const snapshot = { at: new Date().toISOString(), rows }
  try {
    localStorage.setItem(reconcileStorageKey(accountId), JSON.stringify(snapshot))
  } catch {
    // Private mode or a full quota: the table shows it until the page is left.
  }
  return snapshot
}

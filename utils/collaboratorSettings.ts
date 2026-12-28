// The clinic's switches for working with collaborators (accounts.*, Ajustes ›
// Cuentas y colaboradores), as get_my_bootstrap hands them to the web's
// account store and to the app's context.
export interface CollaboratorSettings {
  /** Off for every clinic until its owner turns it on: with it off nobody sees any of it. */
  enabled: boolean
  /** A Bizum, card or transfer needs its proof before it can be charged at the visit. */
  receiptsRequired: boolean
  /** Collaborators see their own month and invoice draft. */
  seeSummary: boolean
  /** What a new pay plan withholds. */
  irpfPct: number
}

export const NO_COLLABORATORS: CollaboratorSettings = { enabled: false, receiptsRequired: false, seeSummary: false, irpfPct: 0 }

export interface CollaboratorColumns { collaborators_enabled?: boolean | null; collaborator_receipts_required?: boolean | null; collaborators_see_summary?: boolean | null; collaborator_irpf_pct?: number | string | null }

export function collaboratorSettings(account: CollaboratorColumns | null | undefined): CollaboratorSettings {
  if (!account?.collaborators_enabled) return { ...NO_COLLABORATORS }
  return {
    enabled: true,
    receiptsRequired: !!account.collaborator_receipts_required,
    seeSummary: account.collaborators_see_summary !== false,
    irpfPct: Number(account.collaborator_irpf_pct ?? 0),
  }
}

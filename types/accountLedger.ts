import type { LedgerIconName } from '../components/patients/LedgerIcon.vue'

/** What a line of the account ledger lets staff do (composables/useAccountLedger.ts). */
export interface LedgerAction {
  key: string
  label: string
  icon: LedgerIconName
  /** Mono figure after the label: what the action will move. */
  amount?: string
  tone?: 'primary' | 'default' | 'danger'
  /** A link rather than a button (Open receipt). */
  to?: string
  disabled?: boolean
  /** Why it is disabled, as a tooltip. */
  title?: string
  /** Plain text standing where the action was, e.g. "Receipt sent". */
  textOnly?: boolean
  dataCy?: string
  run?: () => void
}
export interface LedgerActionGroup {
  key: string
  danger?: boolean
  /** One line under the group, for an action whose effect is not obvious. */
  hint?: string
  actions: LedgerAction[]
}

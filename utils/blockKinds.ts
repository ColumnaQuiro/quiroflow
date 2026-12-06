// What a "Bloquear horario" block is for: PracticeHub's "Type"
// (availability_blocks.kind, 20261206054634_availability_block_kind.sql).
//
// It is a label, not a rule: a break blocks booking exactly as a block does.
// The calendar shows its name on a block that has no note. Null -- every
// block written before the column, and every writer that does not set it
// (staff absences, public holidays, the mobile app) -- reads as 'block'.
//
// Plain data, no imports, so the web and mobile calendars both load it.

export type BlockKind = 'block' | 'break' | 'training' | 'meeting'

export const BLOCK_KINDS: { value: BlockKind; en: string; es: string }[] = [
  { value: 'block', en: 'Blockout', es: 'Bloqueo' },
  { value: 'break', en: 'Break', es: 'Descanso' },
  { value: 'training', en: 'Training', es: 'Formación' },
  { value: 'meeting', en: 'Meeting', es: 'Reunión' },
]

/** The stored kind as one of the four; anything else (null included) is a plain block. */
export function blockKindOf(kind: string | null | undefined): BlockKind {
  return BLOCK_KINDS.some((k) => k.value === kind) ? (kind as BlockKind) : 'block'
}

/** The kind's name, for a block that is not a plain block; null for a plain one. */
export function blockKindName(kind: string | null | undefined): { en: string; es: string } | null {
  const k = blockKindOf(kind)
  if (k === 'block') return null
  return BLOCK_KINDS.find((x) => x.value === k)!
}

// Classes shared by the Automations panels («lujo y simplicidad»): a grey
// label over each field, hairlines between sections, black marks, and no
// boxes around anything that is not a field.

export const LABEL = 'flex flex-col gap-2 text-[13px] font-normal text-ink-muted'
export const HINT = 'text-[13px] font-normal leading-snug text-ink-muted'
export const SECTION = 'text-[13px] font-normal text-ink-muted'
/** A hairline between two parts of a panel. */
export const DIVIDER = 'h-px w-full bg-line-divider'
/** The words beside a checkbox or a radio, and any plain line of a panel. */
export const LINE = 'text-[14.5px] leading-snug text-ink-900'
/** A checkbox or a radio with its words: `CHECK` on the input. */
export const CHECK_ROW = 'flex cursor-pointer items-start gap-3 text-[14.5px] leading-snug text-ink-900 touch:min-h-11'
export const CHECK = 'mt-[2px] h-4 w-4 shrink-0 cursor-pointer accent-ink-900 disabled:cursor-not-allowed'
/** A list of lines with a hairline under each. */
export const ROWS = 'flex flex-col border-t border-line-divider [&>*]:border-b [&>*]:border-line-divider'
export const SEGMENT_WRAP = 'inline-flex max-w-full flex-wrap self-start rounded-ctl border border-line-control bg-surface p-0.5'
export const segmentBtn = (active: boolean) =>
  `h-8 rounded-ctlSm px-3 text-[13px] font-normal touch:h-10 ${active ? 'bg-surface-subtle text-ink-900' : 'text-ink-muted hover:text-ink-900'}`
export const REMOVE_BTN =
  'flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle hover:text-danger-text touch:h-11 touch:w-11'
export const NOTE = 'text-[13px] leading-snug text-ink-muted'
export const WARN = 'rounded-ctl border border-warning-border bg-warning-bg px-3 py-2.5 text-[13px] leading-snug text-warning-text'

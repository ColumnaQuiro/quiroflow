// Classes shared by the Automations panels: labels, hints, notes and the
// segmented choice, which is as tall as the fields beside it (UiInput,
// UiSelect: 36px under a mouse, 44px on a touch screen).

export const LABEL = 'flex flex-col gap-1.5 text-[12.5px] font-normal text-ink-700'
export const HINT = 'text-[12px] leading-snug text-ink-muted'
export const SECTION = 'text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint'
export const SEGMENT_WRAP = 'inline-flex rounded-ctl border border-line-control bg-surface p-0.5'
export const segmentBtn = (active: boolean) =>
  `h-8 rounded-ctlSm px-3 text-[12.5px] font-normal touch:h-10 ${active ? 'bg-brand-tint text-brand-text' : 'text-ink-muted hover:text-ink-700'}`
export const REMOVE_BTN =
  'flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle hover:text-danger-text touch:h-11 touch:w-11'
export const NOTE = 'rounded-ctl border border-line bg-surface-subtle px-3 py-2.5 text-[12.5px] leading-snug text-ink-500'
export const WARN = 'rounded-ctl border border-warning-border bg-warning-bg px-3 py-2.5 text-[12.5px] leading-snug text-warning-text'

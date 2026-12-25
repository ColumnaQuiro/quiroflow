// The look of a form control: a text field, a select, a textarea.
//
// 39 files defined their own `inputClass`, in 23 different values: three
// heights, four text sizes, two corner radii, and two ways to show focus
// (an indigo border and ring on 263 fields, a dark border on 65). This is
// the one value, used by UiInput, UiSelect and UiTextarea and by the forms that still
// style a native control themselves.
//
// Focus is a dark ink border with no coloured ring (owner's decision, 15 Dec
// 2026): «lujo y simplicidad» keeps indigo for the one primary button and
// the current place. Width is left to the caller -- inside UiField the
// control stretches to the field; on its own it takes the width it is given.
const LOOK =
  'rounded-ctl border border-line-control bg-surface font-normal text-ink-900 placeholder:text-ink-faint2 hover:border-line-controlHover focus:border-ink-500 focus:outline-none disabled:cursor-not-allowed disabled:bg-surface-subtle disabled:text-ink-muted'

export const UI_CONTROL_CLASS = `h-9 px-3 text-[14px] touch:h-11 ${LOOK}`

/** Beside other small controls: a row of a list, a toolbar. */
export const UI_CONTROL_SM_CLASS = `h-8 px-2.5 text-[13px] touch:h-11 ${LOOK}`

/** A textarea: as tall as its rows, with room above and below the text. */
export const UI_TEXTAREA_CLASS = `px-3 py-2 text-[14px] leading-snug ${LOOK}`

/** The same control, marked invalid: a red border that stays red on focus. */
export const UI_CONTROL_INVALID_CLASS = '!border-danger-text focus:!border-danger-text'

// The classes every tab of Settings › App de pacientes draws its rows with --
// the same ones pages/settings/online-booking.vue writes out at its foot, so the
// two pages read as one (canvas Ajustes 4: hairline rows, the label on the
// left, the control on the right, no cards).
export function useSettingsAppStyles() {
  return {
    row: 'flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line-row py-3.5',
    labelCol: 'flex min-w-[200px] flex-1 flex-col gap-0.5 text-[14.5px] text-ink-900',
    hint: 'text-[13px] leading-snug text-ink-500',
    h1: 'flex items-center gap-1.5 text-[20px] font-medium tracking-tightTitle text-ink-900',
    h2: 'flex items-center gap-1 pb-1.5 text-[17px] font-medium tracking-tightTitle text-ink-900',
    group: 'pb-1.5 pt-2 text-[13.5px] text-ink-500',
    iconBtn: 'inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11',
    inputClass: 'h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 placeholder:text-ink-faint2 focus:border-ink-900 focus:outline-none focus:ring-1 focus:ring-ink-900',
  }
}

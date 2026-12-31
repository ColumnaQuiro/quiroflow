import type { Ref } from 'vue'
import { CALENDAR_PALETTE, calendarColorWarnings, normalizeCalendarColor } from '../utils/calendarPalette'

// Any colour beyond a row of presets: the system picker and the "Código #"
// field, shared by the calendar's colour picker (appointment types, team) and
// the block and band dialog. A finished code is applied at once; a
// half-written one leaves the colour as it was, and only complains once the
// field is left. A colour that reads as red, or vanishes into one theme's
// surface, is said and not refused.
export function useColorCode(current: Ref<string>, opts: { presets: () => string[]; set: (hex: string) => void }) {
  const t = useT()
  const isCustom = computed(() => !!current.value && !opts.presets().includes(current.value))
  // The last free colour, kept while a preset is tried, so going back to it
  // does not mean finding it again in the system picker.
  const lastCustom = ref(isCustom.value ? current.value : '')
  watch(current, (v) => {
    if (v && isCustom.value) lastCustom.value = v
  })
  const pickerValue = computed(() => normalizeCalendarColor(lastCustom.value) ?? normalizeCalendarColor(current.value) ?? CALENDAR_PALETTE[0]!.hex)

  const input = ref<HTMLInputElement | null>(null)
  function openPicker() {
    if (!isCustom.value && lastCustom.value) opts.set(lastCustom.value)
    const el = input.value
    if (!el) return
    try {
      el.showPicker()
    } catch {
      el.click()
    }
  }
  function onPick(e: Event) {
    const v = normalizeCalendarColor((e.target as HTMLInputElement).value)
    if (v) opts.set(v)
  }

  const codeText = (hex: string) => (normalizeCalendarColor(hex) ?? '').slice(1).toUpperCase()
  const code = ref(codeText(current.value))
  const codeLeft = ref(false)
  const codeErrorId = useId()
  function resetCode() {
    code.value = codeText(current.value)
    codeLeft.value = false
  }
  watch(current, resetCode)
  function onCodeInput(e: Event) {
    const el = e.target as HTMLInputElement
    code.value = el.value.trim().replace(/^#/, '')
    // A pasted code loses its leading # even when the ref does not change.
    if (el.value !== code.value) el.value = code.value
    codeLeft.value = false
    // Three characters are a colour too, but also the first half of six: those
    // wait until the field is left.
    if (code.value.length === 6) applyCode()
  }
  function applyCode() {
    const hex = normalizeCalendarColor(code.value)
    if (!hex) return
    code.value = codeText(hex)
    if (hex !== current.value) opts.set(hex)
  }
  function onCodeLeave() {
    if (!code.value) return resetCode()
    applyCode()
    codeLeft.value = true
  }
  // Going back to the colour already chosen changes nothing for the watcher, so
  // a half-written code is cleared here.
  function pickPreset(hex: string) {
    resetCode()
    opts.set(hex)
  }
  const codeError = computed(() => {
    if (/[^0-9a-f]/i.test(code.value)) return t('Only numbers and letters from A to F, like 24B357.', 'Solo números y letras de la A a la F, como 24B357.')
    if (code.value.length > 6 || (codeLeft.value && !!code.value && !normalizeCalendarColor(code.value))) return t('The code has 6 characters, like 24B357.', 'El código tiene 6 caracteres, como 24B357.')
    return ''
  })

  const warnings = computed(() =>
    calendarColorWarnings(current.value).map((w) =>
      w === 'red'
        ? t('Reads as red: on the calendar, red means money owed.', 'Parece rojo: en el calendario el rojo significa dinero pendiente.')
        : w === 'faint-light'
          ? t('Very light: it will barely show in light mode.', 'Muy claro: apenas se verá en el modo claro.')
          : t('Very dark: it will barely show in dark mode.', 'Muy oscuro: apenas se verá en el modo oscuro.'),
    ),
  )

  // The "any colour" wheel, drawn from the presets themselves: they are data,
  // not styling, and the wheel only has to say "more than these".
  const WHEEL = ['Orange', 'Yellow', 'Lime', 'Teal', 'Sky', 'Blue', 'Violet', 'Fuchsia', 'Pink']
  const wheelStops = WHEEL.map((en) => CALENDAR_PALETTE.find((c) => c.en === en)!.hex)
  const rainbow = `conic-gradient(${[...wheelStops, wheelStops[0]].join(', ')})`

  return { isCustom, lastCustom, pickerValue, input, openPicker, onPick, code, codeErrorId, codeError, onCodeInput, onCodeLeave, pickPreset, warnings, rainbow }
}

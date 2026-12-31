<script setup lang="ts">
// A date, "YYYY-MM-DD" in and out ("YYYY-MM" with `month`), in place of a
// native date field, which a browser draws in its own language
// (utils/dateField.ts). Design: option A, 31 Dec 2026.
//
// It is typed into or picked from a calendar. As with a native field, the
// model changes once a whole date is typed, is '' while the text is not a
// date, and may be outside `min`/`max`, which stops its form from submitting.
//
// The box is the wrapper, so classes land there; everything else lands on the
// <input>. The calendar is a native popover: it draws over a dialog that would
// clip it, yet stays inside this element, so a menu or focus trap around the
// field still sees a click in it as its own.
import { UI_FIELD_KEY } from './Field.vue'
import { dateFieldLabel, datePlaceholder, isWholeTypedDate, parseTypedDate, parseTypedMonth } from '../../utils/dateField'

defineOptions({ inheritAttrs: false })
const props = withDefaults(
  defineProps<{ invalid?: boolean; size?: 'sm' | 'md'; month?: boolean; min?: string; max?: string; disabled?: boolean; bare?: boolean; /** A date of birth: "84" is 1984, and an empty one opens on the years. */ birth?: boolean }>(),
  { invalid: false, size: 'md', month: false, min: undefined, max: undefined, disabled: false, bare: false, birth: false },
)
const model = defineModel<string | null | undefined>()
const attrs = useAttrs()
const inputAttrs = computed(() => Object.fromEntries(Object.entries(attrs).filter(([key]) => key !== 'class' && key !== 'style')))

const t = useT()
const { preference: lang } = useLang()
const field = inject(UI_FIELD_KEY, null)
const root = ref<HTMLElement | null>(null)
const input = ref<HTMLInputElement | null>(null)
const popover = ref<HTMLElement | null>(null)
const calendar = ref<{ focusDay: () => void } | null>(null)

const value = computed(() => (model.value ?? '').slice(0, props.month ? 7 : 10))
// What is being typed, until it is left; kept when it is not a date.
const draft = ref<string | null>(null)
const wrong = ref(false)
const shown = computed(() => draft.value ?? dateFieldLabel(value.value, lang.value))
const isInvalid = computed(() => props.invalid || wrong.value || !!field?.invalid.value)
const errorId = useId()

let own: string | null = null
function set(next: string) {
  if (next === value.value) return
  own = next
  model.value = next
}
watch(value, (next) => {
  if (next !== own) {
    draft.value = null
    wrong.value = false
  }
  own = null
})

const parse = (text: string) => (props.month ? parseTypedMonth : parseTypedDate)(text, { lang: lang.value, past: props.birth })
function onInput(event: Event) {
  const text = (event.target as HTMLInputElement).value
  draft.value = text
  wrong.value = false
  open.value = false
  if (text.trim() && !isWholeTypedDate(text, props.month)) return
  set(parse(text) ?? '')
}
function commit() {
  if (draft.value === null) return
  const date = parse(draft.value)
  wrong.value = date === null
  set(date ?? '')
  if (date !== null) draft.value = null
}
const problem = computed(() => {
  if (wrong.value) return props.month ? t('That month does not exist.', 'Ese mes no existe.') : t('That date does not exist.', 'Esa fecha no existe.')
  if (value.value && props.min && value.value < props.min) return t(`From ${dateFieldLabel(props.min, lang.value)} on.`, `A partir del ${dateFieldLabel(props.min, lang.value)}.`)
  if (value.value && props.max && value.value > props.max) return t(`Up to ${dateFieldLabel(props.max, lang.value)}.`, `Hasta el ${dateFieldLabel(props.max, lang.value)}.`)
  return ''
})
watch([problem, input], () => input.value?.setCustomValidity(problem.value), { flush: 'post' })

// --- The calendar -----------------------------------------------------------
const open = ref(false)
const phone = ref(false)
const isPhone = () => window.matchMedia('(max-width: 639px)').matches
const place = ref<Record<string, string>>({})
useDismissOnOutside(root, open)

function position() {
  const box = root.value?.getBoundingClientRect()
  const panel = popover.value
  if (!box || !panel || phone.value) return
  const { offsetWidth: width, offsetHeight: height } = panel
  const below = box.bottom + 6
  const top = below + height > window.innerHeight - 8 && box.top - 6 - height >= 8 ? box.top - 6 - height : Math.max(8, Math.min(below, window.innerHeight - 8 - height))
  place.value = { top: `${top}px`, left: `${Math.max(8, Math.min(box.left, window.innerWidth - 8 - width))}px` }
}
async function show(focusCalendar = false) {
  if (props.disabled || open.value) return
  commit()
  phone.value = isPhone()
  place.value = {}
  open.value = true
  await nextTick()
  popover.value?.showPopover?.()
  position()
  if (focusCalendar) calendar.value?.focusDay()
}
function close() {
  open.value = false
  if (!phone.value) input.value?.focus({ preventScroll: true })
}
function pick(date: string) {
  draft.value = null
  wrong.value = false
  set(date)
  if (!phone.value) close()
}
function onEscape(event: KeyboardEvent) {
  if (!open.value) return
  // Only the calendar closes, not the dialog the field is in.
  event.preventDefault()
  event.stopPropagation()
  close()
}
function onFocusOut(event: FocusEvent) {
  if (event.relatedTarget && !root.value?.contains(event.relatedTarget as Node)) open.value = false
}
onMounted(() => {
  phone.value = isPhone()
  window.addEventListener('scroll', position, true)
  window.addEventListener('resize', position)
})
onBeforeUnmount(() => {
  window.removeEventListener('scroll', position, true)
  window.removeEventListener('resize', position)
})
defineExpose({ focus: () => input.value?.focus(), el: input })
</script>

<template>
  <div
    ref="root"
    class="relative inline-flex items-center"
    :class="[!bare && [size === 'sm' ? UI_CONTROL_SM_CLASS : UI_CONTROL_CLASS, 'focus-within:border-ink-500 !pr-0', disabled && 'cursor-not-allowed !bg-surface-subtle !text-ink-muted', isInvalid && '!border-danger-text'], attrs.class]"
    :style="(attrs.style as string | undefined)"
    @keydown.esc="onEscape"
    @focusout="onFocusOut"
  >
    <input
      :id="field?.id.value"
      ref="input"
      type="text"
      data-date-field
      :data-value="value"
      autocomplete="off"
      :size="month ? 14 : 10"
      :placeholder="month ? '' : datePlaceholder(lang)"
      :inputmode="phone ? 'none' : month ? 'text' : 'numeric'"
      :value="shown"
      :disabled="disabled"
      :aria-invalid="isInvalid || undefined"
      :aria-describedby="wrong ? errorId : field?.describedBy.value"
      class="min-w-0 flex-1 border-0 bg-transparent p-0 tabular-nums placeholder:text-ink-faint2 focus:outline-none disabled:cursor-not-allowed"
      v-bind="inputAttrs"
      @focus="($event.target as HTMLInputElement).select()"
      @input="onInput"
      @blur="commit"
      @click="show()"
      @keydown.enter="commit"
      @keydown.down.prevent="show(true)"
    />
    <button type="button" :disabled="disabled" :aria-label="t('Open calendar', 'Abrir calendario')" :aria-expanded="open" class="flex shrink-0 items-center justify-center self-stretch rounded-ctl text-ink-muted hover:text-ink-900 disabled:cursor-not-allowed disabled:hover:text-ink-muted" :class="size === 'sm' ? 'w-7 touch:w-11' : 'w-9 touch:w-11'" data-cy="date-open" @click.prevent="open ? close() : show(true)">
      <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 6h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM4 10.5h16M8.5 3.5V7M15.5 3.5V7" /></svg>
    </button>
    <span v-if="wrong" :id="errorId" role="alert" class="absolute left-0 top-full z-10 mt-1 whitespace-nowrap bg-surface text-[13px] font-normal leading-4 text-danger-text">{{ problem }}</span>

    <!-- `.prevent`: a field inside its <label> would otherwise be clicked again by it.
         `.stop`: a day is gone from the page once picked, so a menu around the field
         that listens on the document would take the click as one outside it. -->
    <div
      v-if="open"
      ref="popover"
      popover="manual"
      role="dialog"
      :aria-label="t('Choose a date', 'Elegir fecha')"
      data-cy="date-calendar"
      class="fixed z-50 m-0 border-line p-0 font-normal text-ink-900"
      :class="phone ? 'inset-0 flex h-full max-h-none w-full max-w-none flex-col justify-end border-0 bg-scrim/40' : 'w-[278px] overflow-visible rounded-card border bg-surface p-3 shadow-popover'"
      :style="phone ? undefined : { right: 'auto', bottom: 'auto', ...place }"
      @click.stop.prevent
    >
      <div v-if="phone" class="flex-1" @click="close" />
      <div :class="phone ? 'rounded-t-[22px] bg-surface px-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-5' : ''">
        <UiDateCalendar ref="calendar" :value="value" :month="month" :min="min" :max="max" :start-on-years="birth && !value" :touch="phone" @pick="pick" />
        <UiBtn v-if="phone" variant="primary" class="mt-4 h-12 w-full" data-cy="date-done" @click="close">{{ t('Done', 'Listo') }}</UiBtn>
      </div>
    </div>
  </div>
</template>

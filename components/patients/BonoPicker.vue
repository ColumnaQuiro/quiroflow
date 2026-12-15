<script setup lang="ts">
import { bonoTemplateMatches } from '~/utils/bonoTemplateOrder'

// The bono to sell, in Dinero › Bonos (canvas «Ordenar bonos», 15 Dec 2026).
// It was a native select: 17 bonos by name, the one a clinic sells most 13th.
// Now it shows them in the clinic's order (Ajustes › Bonos › Orden, already
// applied to `templates`) and finds one by typing any words of its name.
//
// A combobox: the search field owns the keyboard (↑ ↓ to move, Enter to pick,
// Escape to close) and the list is its listbox.

interface PickerBono {
  id: string
  name: string
  session_count: number
  price_cents: number
}

const props = defineProps<{
  templates: PickerBono[]
  money: (cents: number) => string
}>()
const model = defineModel<string>({ required: true })

const t = useT()
const uid = useId()
const listId = `${uid}-bonos`

const open = ref(false)
const query = ref('')
const active = ref(0)
const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const search = ref<HTMLInputElement | null>(null)
const list = ref<HTMLElement | null>(null)

const selected = computed(() => props.templates.find((b) => b.id === model.value) ?? null)
const shown = computed(() => props.templates.filter((b) => bonoTemplateMatches(b.name, query.value)))
const sessionsText = (n: number) => (n === 1 ? t('1 session', '1 sesión') : t(`${n} sessions`, `${n} sesiones`))

watch(query, () => (active.value = 0))

async function openPicker() {
  open.value = true
  query.value = ''
  const at = props.templates.findIndex((b) => b.id === model.value)
  active.value = at >= 0 ? at : 0
  await nextTick()
  search.value?.focus()
  scrollActive()
}
function close(restoreFocus = true) {
  if (!open.value) return
  open.value = false
  if (restoreFocus) trigger.value?.focus()
}
function pick(b: PickerBono) {
  model.value = b.id
  close()
}
function scrollActive() {
  nextTick(() => list.value?.querySelector<HTMLElement>(`[data-index="${active.value}"]`)?.scrollIntoView({ block: 'nearest' }))
}
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    if (!shown.value.length) return
    const step = e.key === 'ArrowDown' ? 1 : -1
    active.value = (active.value + step + shown.value.length) % shown.value.length
    scrollActive()
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const b = shown.value[active.value]
    if (b) pick(b)
  } else if (e.key === 'Escape') {
    e.preventDefault()
    close()
  }
}
function onPointerDown(e: PointerEvent) {
  if (open.value && !root.value?.contains(e.target as Node)) close(false)
}
onMounted(() => document.addEventListener('pointerdown', onPointerDown))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onPointerDown))

defineExpose({ openPicker, el: root })
</script>

<template>
  <div ref="root" class="relative w-full flex-1 sm:max-w-xs">
    <button
      ref="trigger"
      type="button"
      data-cy="sell-package-select"
      aria-haspopup="listbox"
      :aria-expanded="open"
      class="flex h-[30px] w-full items-center justify-between gap-2 rounded-ctl border bg-surface px-2.5 text-left text-[12.5px] touch:h-11"
      :class="open ? 'border-brand' : 'border-line-control'"
      @click="open ? close() : openPicker()"
    >
      <span v-if="selected" class="min-w-0 truncate text-ink-900" data-cy="sell-package-chosen">{{ selected.name }} <span class="text-ink-muted">· {{ sessionsText(selected.session_count) }} · {{ money(selected.price_cents) }}</span></span>
      <span v-else class="text-ink-muted">{{ t('Sell a bono…', 'Vender un bono…') }}</span>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-500" aria-hidden="true"><path :d="open ? 'M18 15l-6-6-6 6' : 'M6 9l6 6 6-6'" /></svg>
    </button>

    <div v-if="open" class="absolute left-0 top-full z-30 mt-1 w-full min-w-[300px] rounded-card border border-line bg-surface shadow-popover sm:w-[420px]" data-cy="sell-package-popover">
      <div class="border-b border-line-row p-2">
        <input
          ref="search"
          v-model="query"
          type="search"
          role="combobox"
          autocomplete="off"
          data-1p-ignore
          data-lpignore="true"
          data-cy="sell-package-search"
          aria-autocomplete="list"
          :aria-expanded="true"
          :aria-controls="listId"
          :aria-activedescendant="shown[active] ? `${listId}-${shown[active]!.id}` : undefined"
          :aria-label="t('Search bonos', 'Buscar bono')"
          :placeholder="t('Search bonos…', 'Buscar bono…')"
          class="h-8 w-full rounded-ctlSm border border-line-control bg-surface px-2.5 text-[13px] text-ink-900 focus:border-brand focus:outline-none touch:h-11"
          @keydown="onKeydown"
        />
      </div>
      <ul :id="listId" ref="list" role="listbox" :aria-label="t('Bonos', 'Bonos')" class="max-h-[320px] overflow-y-auto p-1">
        <li
          v-for="(b, i) in shown"
          :id="`${listId}-${b.id}`"
          :key="b.id"
          role="option"
          :aria-selected="b.id === model"
          :data-index="i"
          data-cy="sell-package-option"
          class="flex min-h-8 cursor-pointer items-center justify-between gap-3 rounded-ctlSm px-2.5 py-1.5 text-[13px] touch:min-h-11"
          :class="i === active ? 'bg-surface-subtle' : ''"
          @mousemove="active = i"
          @click="pick(b)"
        >
          <span class="min-w-0 truncate text-ink-900" :class="b.id === model ? 'font-medium' : ''">{{ b.name }}</span>
          <span class="shrink-0 tabular-nums text-ink-muted">{{ sessionsText(b.session_count) }} · {{ money(b.price_cents) }}</span>
        </li>
        <li v-if="!shown.length" class="px-2.5 py-2 text-[13px] text-ink-muted" data-cy="sell-package-none">{{ t('No bono is called that.', 'Ningún bono se llama así.') }}</li>
      </ul>
    </div>
  </div>
</template>

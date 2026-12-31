<script setup lang="ts">
// The head of a sheet about an account: whose it is, and the others this phone
// can change to as a pile of photos at the right. A tap on the pile spreads
// them into a row underneath; a tap on one trades places with the photo in
// use. Staff logins (StaffAccountSheet.vue) and a family (FamilySheet.vue).
//
// Pile and row are two sets of photos, and only one is ever on show: what
// looks like a photo moving is the one that appears starting from where the
// other was (fly). So the row can scroll sideways, and with reduced motion
// everything is simply in its place.
export interface PileAccount {
  id: string
  /** Under the name once it is the one in use. */
  name: string
  where: string
  /** Under its photo in the row. Without one, whatever tells it apart from the one in use. */
  label?: string
  note?: string
  initials: string
  photo?: string | null
  tone?: 'plain' | 'family'
  /** Kept, but it has to sign in again: greyed, and a tap does not trade places. */
  dim?: boolean
  cy?: string
}

const props = withDefaults(defineProps<{ current: PileAccount; others: PileAccount[]; canAdd?: boolean; startOpen?: boolean; disabled?: boolean }>(), { canAdd: false, startOpen: false, disabled: false })
const emit = defineEmits<{ pick: [id: string]; add: [] }>()
const t = useT()

const FLY_MS = 460
const CLOSED_PX = 78
const ROW_TOP_PX = 86

const root = ref<HTMLElement | null>(null)
const scroller = ref<HTMLElement | null>(null)
const open = ref(false)
const picked = ref<string | null>(null)
const openPx = ref(CLOSED_PX)
// While photos travel, the row's box reaches up over the header so none is cut
// off by it. At rest it is only as big as the row, and scrolls under a finger.
const flying = ref(false)
let landing: ReturnType<typeof setTimeout> | undefined
function takeOff() {
  if (!motionAllowed()) return
  clearTimeout(landing)
  flying.value = true
  landing = setTimeout(() => (flying.value = false), FLY_MS + 160)
}

// The one picked stands in front from the tap on, before anything has changed.
const front = computed(() => props.others.find((a) => a.id === picked.value) ?? props.current)
const row = computed(() => props.others.map((a) => (a.id === picked.value ? props.current : a)))
const piled = computed(() => row.value.slice(0, 2))
const more = computed(() => row.value.length - piled.value.length)

const labelOf = (a: PileAccount) => a.label ?? savedLoginLabel({ name: a.name, clinic: a.where, email: '' }, front.value.name)

const all = (name: string) => [...(root.value?.querySelectorAll<HTMLElement>(`[data-pile="${name}"]`) ?? [])]
const boxes = (els: HTMLElement[]) => els.map((el) => el.getBoundingClientRect())

function fly(el: HTMLElement | undefined, from: DOMRect | undefined, delay = 0) {
  if (!el || !from?.width || !motionAllowed()) return
  el.getAnimations().forEach((a) => a.cancel())
  const to = el.getBoundingClientRect()
  if (!to.width) return
  el.animate(
    [
      { transformOrigin: '0 0', transform: flipTransform(from, to) },
      { transformOrigin: '0 0', transform: 'none' },
    ],
    { duration: FLY_MS, delay, easing: EASE_OUT, fill: 'backwards' },
  )
}

function measure() {
  if (scroller.value) openPx.value = Math.max(CLOSED_PX, scroller.value.offsetHeight + (flying.value ? 0 : ROW_TOP_PX))
}

async function setOpen(next: boolean) {
  if (open.value === next || picked.value || !row.value.length) return
  const from = boxes(all(next ? 'pile' : 'row'))
  if (next) measure()
  open.value = next
  takeOff()
  await nextTick()
  all(next ? 'row' : 'pile').forEach((el, i) => fly(el, from[Math.min(i, from.length - 1)], Math.min(i, 3) * 40))
}

async function pick(account: PileAccount, index: number) {
  if (props.disabled || picked.value) return
  if (!account.dim) {
    const [main] = boxes(all('main'))
    const tapped = boxes(all('row'))[index]
    picked.value = account.id
    takeOff()
    emit('pick', account.id)
    await nextTick()
    fly(all('main')[0], tapped)
    fly(all('row')[index], main)
    return
  }
  emit('pick', account.id)
}

// Names arrive, or a note goes onto a second line, while it is open.
watch(() => props.others, () => nextTick(measure), { deep: true })
let opening: ReturnType<typeof setTimeout> | undefined
onMounted(() => {
  measure()
  // Once the sheet itself has risen.
  if (props.startOpen) opening = setTimeout(() => setOpen(true), motionAllowed() ? 260 : 0)
})
onBeforeUnmount(() => {
  clearTimeout(opening)
  clearTimeout(landing)
})
</script>

<template>
  <div ref="root" class="relative shrink-0 border-b border-line transition-[height] duration-[420ms] ease-[cubic-bezier(.2,.8,.2,1)]" :style="{ height: `${open ? openPx : CLOSED_PX}px` }" data-cy="account-pile">
    <div class="flex items-center gap-3.5 px-5 pt-3">
      <span data-pile="main" class="relative z-20 flex h-[52px] w-[52px] shrink-0">
        <AccountPhoto :key="front.id" :account="front" class="text-[18px]" />
      </span>
      <div class="min-w-0 flex-1" aria-live="polite">
        <p class="truncate text-[19px] font-semibold text-ink-900" data-cy="account-name">{{ front.name }}</p>
        <p class="truncate text-[14px] text-ink-muted">{{ front.where }}</p>
      </div>
      <button
        v-if="row.length"
        type="button"
        class="-mr-2 flex h-[52px] shrink-0 items-center justify-end pl-2 pr-1"
        :aria-expanded="open"
        :aria-label="t('Change account', 'Cambiar de cuenta')"
        data-cy="account-pile-toggle"
        @click="setOpen(!open)"
      >
        <span class="flex items-center" :class="open ? 'invisible' : ''" aria-hidden="true">
          <span v-for="(a, i) in piled" :key="i" data-pile="pile" class="relative flex h-[34px] w-[34px] rounded-full ring-2 ring-surface" :class="i ? '-ml-3.5 z-10' : 'z-20'">
            <AccountPhoto :key="a.id" :account="a" class="text-[12px]" />
          </span>
          <span v-if="more > 0" class="ml-1.5 text-[14px] text-ink-muted" data-cy="account-pile-more">+{{ more }}</span>
        </span>
        <span class="ml-1.5 flex text-ink-700 transition-transform duration-300" :class="open ? 'rotate-180' : ''"><AppChevron dir="down" :size="16" /></span>
      </button>
      <button v-else-if="canAdd" type="button" class="flex h-11 shrink-0 items-center text-[15px] text-ink-700" :disabled="disabled" data-cy="account-add" @click="emit('add')">
        {{ t('Add account', 'Añadir cuenta') }}
      </button>
    </div>

    <div
      v-if="row.length"
      ref="scroller"
      class="absolute inset-x-0 z-30 overflow-x-auto overflow-y-hidden pb-3.5 [scrollbar-width:none]"
      :class="[open ? '' : 'invisible', flying ? 'pointer-events-none' : '']"
      :style="flying ? { top: '0', paddingTop: `${ROW_TOP_PX}px` } : { top: `${ROW_TOP_PX}px` }"
      data-cy="account-row"
    >
      <ul class="flex w-max min-w-full px-3.5">
        <li v-for="(a, i) in row" :key="i" class="w-[116px] shrink-0">
          <button type="button" class="flex w-full flex-col items-center px-1 text-center" :disabled="disabled || !!picked" :data-cy="a.cy ?? 'account-pick'" @click="pick(a, i)">
            <span data-pile="row" class="flex h-14 w-14"><AccountPhoto :key="a.id" :account="a" class="text-[18px]" /></span>
            <span class="mt-2 block w-full transition-opacity duration-200" :class="open ? 'opacity-100 delay-[180ms]' : 'opacity-0'">
              <span class="line-clamp-2 text-[13px] leading-snug text-ink-900">{{ labelOf(a) }}</span>
              <span v-if="a.note" class="block text-[13px] leading-snug text-ink-muted">{{ a.note }}</span>
            </span>
          </button>
        </li>
        <li v-if="canAdd" class="w-[116px] shrink-0 transition-opacity duration-200" :class="open ? 'opacity-100 delay-[180ms]' : 'opacity-0'">
          <button type="button" class="flex w-full flex-col items-center px-1 text-center" :disabled="disabled || !!picked" data-cy="account-add" @click="emit('add')">
            <span class="flex h-14 w-14 items-center justify-center rounded-full border border-dashed border-ink-faint text-ink-900">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            </span>
            <span class="mt-2 text-[13px] leading-snug text-ink-900">{{ t('Add', 'Añadir') }}</span>
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>

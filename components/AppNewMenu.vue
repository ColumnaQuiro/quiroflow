<script setup lang="ts">
// "+ Nuevo": the things a front desk starts from anywhere, as PracticeHub's
// "New" does -- a new appointment and a new receipt -- without first going to
// the calendar or into a patient's record.
//
// It lives in the top bar on every screen but the calendar. The calendar has
// its own "+ Nueva cita" in its toolbar, and two plus buttons one above the
// other would be one too many, so there it is that button that grows the menu
// (`split`): the button itself still books in one click, the chevron beside
// it opens the same menu, and "Nueva cita" there opens the calendar's panel
// directly (`onNewAppointment`). Anywhere else it goes to /calendar?new=1,
// which opens the same panel when the calendar loads.
//
// Each entry is offered only to someone who could finish it: booking needs a
// calendar that is not read-only, and a receipt needs billing_access, the
// permission /billing/new is behind (utils/routePermissions.ts).
const props = withDefaults(defineProps<{ split?: boolean; onNewAppointment?: (() => void) | null }>(), { split: false, onNewAppointment: null })

const t = useT()
const { can, scope, restricted } = usePermission()

const canBook = computed(() => scope('calendar_scope') !== 'none' && !restricted('calendar_read_only'))
const canReceipt = computed(() => can('billing_access'))

const open = ref(false)
const root = ref<HTMLElement | null>(null)
useDismissOnOutside(root, open)

const receiptOpen = ref(false)

function newAppointment() {
  open.value = false
  if (props.onNewAppointment) props.onNewAppointment()
  else navigateTo({ path: '/calendar', query: { new: '1' } })
}
function newReceipt() {
  open.value = false
  receiptOpen.value = true
}
</script>

<template>
  <div v-if="canBook || canReceipt" ref="root" class="relative shrink-0" data-cy="new-menu-root">
    <!-- On the calendar: its own "+ Nueva cita", with the menu on a chevron. -->
    <div v-if="split && canBook" class="flex">
      <UiBtn variant="primary" size="sm" data-cy="new-appointment" class="shrink-0 rounded-r-none" :aria-label="t('New appointment', 'Nueva cita')" @click="newAppointment">
        <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M7 2.5v9M2.5 7h9" /></svg>
        <!-- From 1400px rather than xl (1280px), where the calendar's toolbar
        already ran ~60px past the screen and the chevron took it further:
        without its label the button fits a 1280 and a 1366 screen. -->
        <span class="hidden min-[1400px]:inline">{{ t('New appointment', 'Nueva cita') }}</span>
      </UiBtn>
      <UiBtn
        v-if="canReceipt"
        variant="primary"
        size="sm"
        data-cy="new-menu"
        class="shrink-0 rounded-l-none border-l border-l-brand-hover !px-1.5"
        aria-haspopup="menu"
        :aria-expanded="open"
        :aria-label="t('More to create', 'Más para crear')"
        :title="t('New…', 'Nuevo…')"
        @click="open = !open"
      >
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
      </UiBtn>
    </div>
    <UiBtn
      v-else
      variant="primary"
      size="sm"
      data-cy="new-menu"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-label="t('New', 'Nuevo')"
      @click="open = !open"
    >
      <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M7 2.5v9M2.5 7h9" /></svg>
      <span class="hidden sm:inline">{{ t('New', 'Nuevo') }}</span>
    </UiBtn>

    <div v-if="open" role="menu" data-cy="new-menu-list" class="absolute right-0 top-[calc(100%+6px)] z-40 w-52 rounded-card border border-line bg-surface py-1 shadow-popover">
      <button v-if="canBook" type="button" role="menuitem" data-cy="new-menu-appointment" class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] text-ink-900 hover:bg-surface-subtle touch:h-11" @click="newAppointment">
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" class="text-ink-faint" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="1.6" /><path d="M2 6.5h12M5.5 1.8v2.4M10.5 1.8v2.4" /></svg>
        {{ t('New appointment', 'Nueva cita') }}
      </button>
      <button v-if="canReceipt" type="button" role="menuitem" data-cy="new-menu-receipt" class="flex h-9 w-full items-center gap-2.5 px-3.5 text-left text-[13px] text-ink-900 hover:bg-surface-subtle touch:h-11" @click="newReceipt">
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" class="text-ink-faint" aria-hidden="true"><path d="M3.5 1.8h9v12.4l-1.8-1.1-1.5 1.1-1.2-1.1-1.2 1.1-1.5-1.1-1.8 1.1z" /><path d="M5.8 5.5h4.4M5.8 8.3h4.4" /></svg>
        {{ t('New receipt', 'Nuevo recibo') }}
      </button>
    </div>

    <BillingNewReceiptDialog v-if="receiptOpen" @close="receiptOpen = false" />
  </div>
</template>

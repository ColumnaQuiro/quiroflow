<script setup lang="ts">
// The record's actions, right of its tabs (canvas «Pacientes — lujo y
// simplicidad», 11 Dec 2026): message, take payment and book as icons, each
// named on hover, and everything else behind «…». They were the right end of
// the banner, which the left column (PatientsRecordColumn) replaced.
//
// The menu is shown at every width: it is the only route to Archive, Merge,
// Delete and Take payment, and the phone has no row of icons.
const props = defineProps<{
  status: string
  canMessage: boolean
  canContact: boolean
  hasPhone: boolean
  canEdit: boolean
  canManageRecord: boolean
  /** "Export their data (GDPR)": owners only, as the endpoint is. */
  canExport?: boolean
  canBook: boolean
  /** Take payment leads to the Money tab, which billing_history_view gates. */
  canCharge?: boolean
  archiving: boolean
}>()

defineEmits<{ message: []; sendApp: []; cancelFuture: []; book: []; charge: []; archive: []; merge: []; remove: []; exportData: [] }>()

const t = useT()
const messageable = computed(() => props.canMessage)
const phone = computed(() => props.hasPhone)

const menuOpen = ref(false)
const menuRoot = ref<HTMLElement | null>(null)
const menuButton = ref<HTMLButtonElement | null>(null)

function closeMenu(restoreFocus = true) {
  if (!menuOpen.value) return
  menuOpen.value = false
  if (restoreFocus) menuButton.value?.focus()
}
function onPointerDown(event: PointerEvent) {
  if (menuOpen.value && !menuRoot.value?.contains(event.target as Node)) closeMenu(false)
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') closeMenu()
}
onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown)
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown)
  document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div ref="menuRoot" class="relative flex shrink-0 items-center gap-1">
    <button
      v-if="messageable"
      type="button"
      data-cy="banner-message"
      :aria-label="t('Send a message', 'Enviar un mensaje')"
      :data-tip="t('Send a message', 'Enviar un mensaje')"
      class="hidden h-9 w-9 items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus touch:h-11 touch:w-11 lg:flex"
      @click="$emit('message')"
    >
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="h-4 w-4">
        <path d="M2.75 4.25a1.5 1.5 0 0 1 1.5-1.5h7.5a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5H7l-3 2.25v-2.25h.25a1.5 1.5 0 0 1-1.5-1.5z" />
      </svg>
    </button>
    <button
      v-if="canEdit && canCharge !== false"
      type="button"
      data-cy="banner-charge"
      :aria-label="t('Take payment', 'Cobrar')"
      :data-tip="t('Take payment', 'Cobrar')"
      class="hidden h-9 w-9 items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus touch:h-11 touch:w-11 lg:flex"
      @click="$emit('charge')"
    >
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="h-4 w-4">
        <rect x="1.75" y="3.75" width="12.5" height="8.5" rx="1.5" />
        <path d="M1.75 6.75h12.5M4.5 9.75h2" />
      </svg>
    </button>
    <button
      v-if="canBook"
      type="button"
      data-cy="banner-book"
      :aria-label="t('Book visit', 'Reservar visita')"
      :data-tip="t('Book visit', 'Reservar visita')"
      class="hidden h-9 w-9 items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus touch:h-11 touch:w-11 lg:flex"
      @click="$emit('book')"
    >
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="h-4 w-4">
        <rect x="2.25" y="3.25" width="11.5" height="10.5" rx="1.5" />
        <path d="M2.25 6.5h11.5M5.5 1.75v2.5M10.5 1.75v2.5M8 8.5v3.25M6.375 10.125h3.25" />
      </svg>
    </button>
    <button
      v-if="canManageRecord || canEdit"
      ref="menuButton"
      type="button"
      :aria-label="t('More actions', 'Más acciones')"
      :data-tip="menuOpen ? undefined : t('More actions', 'Más acciones')"
      :aria-expanded="menuOpen"
      class="flex h-9 touch:h-11 w-9 touch:w-11 items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus"
      @click="menuOpen = !menuOpen"
    >
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="h-[18px] w-[18px]">
        <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
      </svg>
    </button>

    <div v-if="menuOpen" class="absolute right-0 top-full z-20 mt-1 w-[220px] rounded-card border border-line bg-surface py-1 shadow-popover">
      <!-- Taking a payment was a button in the rail; the rail is gone and
           this is where it went. Non-destructive, so it leads. -->
      <button
        v-if="canEdit && canCharge !== false"
        type="button"
        class="block w-full px-3 py-3 text-left text-[13px] text-ink-700 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle lg:py-2"
        @click="closeMenu(false); $emit('charge')"
      >
        {{ t('Take payment', 'Cobrar') }}
      </button>
      <!-- The app's store links and the clinic code, as the WhatsApp
           template descarga_app (utils/appLinks.ts) in their language. -->
      <button
        v-if="canContact && phone"
        type="button"
        class="block w-full px-3 py-3 text-left text-[13px] text-ink-700 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle lg:py-2"
        data-cy="patient-send-app"
        @click="closeMenu(false); $emit('sendApp')"
      >
        {{ t('Send the app on WhatsApp', 'Enviar la app por WhatsApp') }}
      </button>
      <!-- Someone stopping treatment: every visit ahead, in one go. -->
      <button
        v-if="canEdit"
        type="button"
        class="block w-full px-3 py-3 text-left text-[13px] text-ink-700 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle lg:py-2"
        data-cy="patient-cancel-future"
        @click="closeMenu(false); $emit('cancelFuture')"
      >
        {{ t('Cancel future appointments', 'Anular citas futuras') }}
      </button>
      <button
        v-if="canEdit"
        type="button"
        :disabled="archiving"
        class="block w-full px-3 py-3 text-left text-[13px] text-ink-700 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle disabled:text-ink-faint lg:py-2"
        @click="closeMenu(false); $emit('archive')"
      >
        {{ status === 'active' ? t('Archive patient', 'Archivar paciente') : t('Unarchive patient', 'Desarchivar paciente') }}
      </button>
      <button
        v-if="canManageRecord"
        type="button"
        class="block w-full px-3 py-3 text-left text-[13px] text-ink-700 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle lg:py-2"
        @click="closeMenu(false); $emit('merge')"
      >
        {{ t('Merge with another record', 'Fusionar con otra ficha') }}
      </button>
      <button
        v-if="canExport"
        type="button"
        class="block w-full px-3 py-3 text-left text-[13px] text-ink-700 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle lg:py-2"
        data-cy="patient-export-data"
        @click="closeMenu(false); $emit('exportData')"
      >
        {{ t('Export their data (GDPR)', 'Exportar sus datos (RGPD)') }}
      </button>
      <!-- Behind a divider, in danger, last. It used to sit next to
           "Book visit". -->
      <div v-if="canManageRecord" class="my-1 h-px bg-line-divider" />
      <button
        v-if="canManageRecord"
        type="button"
        class="block w-full px-3 py-3 text-left text-[13px] font-normal text-danger-text outline-none hover:bg-danger-bg focus-visible:bg-danger-bg lg:py-2"
        @click="closeMenu(false); $emit('remove')"
      >
        {{ t('Delete patient', 'Eliminar paciente') }}
      </button>
    </div>
  </div>
</template>

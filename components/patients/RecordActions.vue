<script setup lang="ts">
// The record's actions, right of its tabs (canvas «Pacientes — lujo y
// simplicidad», 11 Dec 2026): message, take payment and book as icons, each
// named on hover, and everything else behind «…». They were the right end of
// the banner, which the left column (PatientsRecordColumn) replaced.
//
// The menu is shown at every width: it is the only route to Mark as inactive, Merge,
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

defineEmits<{ message: []; sendApp: []; book: []; charge: []; archive: []; merge: []; remove: []; exportData: [] }>()

const t = useT()
const exportsBlocked = useExportsBlocked()
const messageable = computed(() => props.canMessage)
const phone = computed(() => props.hasPhone)

const menuOpen = ref(false)
const menuRoot = ref<HTMLElement | null>(null)
const menuButton = ref<{ $el: HTMLElement } | null>(null)

function closeMenu(restoreFocus = true) {
  if (!menuOpen.value) return
  menuOpen.value = false
  if (restoreFocus) menuButton.value?.$el.focus()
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
    <UiIconBtn
      v-if="messageable"
      icon="message"
      size="md"
      class="hidden lg:flex"
      :label="t('Send a message', 'Enviar un mensaje')"
      data-cy="banner-message"
      :data-tip="t('Send a message', 'Enviar un mensaje')"
      @click="$emit('message')"
    />
    <UiIconBtn
      v-if="canEdit && canCharge !== false"
      size="md"
      class="hidden lg:flex"
      :label="t('Take payment', 'Cobrar')"
      data-cy="banner-charge"
      :data-tip="t('Take payment', 'Cobrar')"
      @click="$emit('charge')"
    >
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="h-4 w-4">
        <rect x="1.75" y="3.75" width="12.5" height="8.5" rx="1.5" />
        <path d="M1.75 6.75h12.5M4.5 9.75h2" />
      </svg>
    </UiIconBtn>
    <UiIconBtn
      v-if="canBook"
      size="md"
      class="hidden lg:flex"
      :label="t('Book visit', 'Reservar visita')"
      data-cy="banner-book"
      :data-tip="t('Book visit', 'Reservar visita')"
      @click="$emit('book')"
    >
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="h-4 w-4">
        <rect x="2.25" y="3.25" width="11.5" height="10.5" rx="1.5" />
        <path d="M2.25 6.5h11.5M5.5 1.75v2.5M10.5 1.75v2.5M8 8.5v3.25M6.375 10.125h3.25" />
      </svg>
    </UiIconBtn>
    <UiIconBtn
      v-if="canManageRecord || canEdit"
      ref="menuButton"
      icon="more"
      size="md"
      :label="t('More actions', 'Más acciones')"
      :data-tip="menuOpen ? undefined : t('More actions', 'Más acciones')"
      :aria-expanded="menuOpen"
      @click="menuOpen = !menuOpen"
    />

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
      <!-- «Anular citas futuras» lived here until 14 Dec 2026; it is now
           «Cancelar todas» in the ⋯ of the Citas tab's Próximas, beside the
           visits it cancels (AppointmentsTab). -->
      <button
        v-if="canEdit"
        type="button"
        :disabled="archiving"
        class="block w-full px-3 py-3 text-left text-[13px] text-ink-700 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle disabled:text-ink-faint lg:py-2"
        @click="closeMenu(false); $emit('archive')"
      >
        {{ status === 'active' ? t('Mark as inactive', 'Marcar como inactivo') : t('Mark as active', 'Marcar como activo') }}
      </button>
      <button
        v-if="canManageRecord"
        type="button"
        class="block w-full px-3 py-3 text-left text-[13px] text-ink-700 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle lg:py-2"
        @click="closeMenu(false); $emit('merge')"
      >
        {{ t('Merge with another record', 'Fusionar con otra ficha') }}
      </button>
      <div v-if="canExport" class="flex items-center">
        <button
          type="button"
          class="block min-w-0 flex-1 px-3 py-3 text-left text-[13px] text-ink-700 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent lg:py-2"
          data-cy="patient-export-data"
          :disabled="exportsBlocked"
          @click="closeMenu(false); $emit('exportData')"
        >
          {{ t('Export their data (GDPR)', 'Exportar sus datos (RGPD)') }}
        </button>
        <ExportTrialTip class="mr-2" />
      </div>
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

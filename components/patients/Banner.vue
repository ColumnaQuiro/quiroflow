<script setup lang="ts">
import { distinctPreferredName } from '~/utils/searchText'
import { patientAge } from '~/utils/patientAge'
import { formatPhoneDisplay } from '~/utils/phone'
import { clinicDateOf, DEFAULT_CLINIC_TIMEZONE } from '~/utils/clinicClock'
import { pregnancyProgress, pregnancyWeeksLabel } from '~/utils/pregnancy'
import type { Tables } from '~/types/database.types'

// The patient's identity and the way to reach them, above every tab.
//
// This replaces a 56px header plus a 280px rail that between them said the
// same things twice: the rail repeated the name and the balance, and the
// contact details were only visible on Overview. The front desk needs the
// phone number on whichever tab they happen to be on, so it lives here and
// nowhere else.
const props = defineProps<{
  patient: Tables<'patients'>
  isVip: boolean
  /** What the patient can spend today; see UiBalancePill. */
  availableCents: number
  /** What is unpaid; see UiBalancePill. Not the balance. */
  outstandingCents: number
  /** Live bonos someone else shared with them; see UiBalancePill. */
  sharedBonos?: { id: string; package_name: string; sessions_total: number; sessions_used: number; ownerName?: string }[]
  clinicName: string | null
  practitionerName: string | null
  canContact: boolean
  /** Message and Call: a person talking to them, which "do not contact" allows. Defaults to canContact. */
  canMessage?: boolean
  canEdit: boolean
  canManageRecord: boolean
  /** "Export their data (GDPR)": owners only, as the endpoint is. */
  canExport?: boolean
  canBook: boolean
  /** Take payment leads to the Money tab, which billing_history_view gates. */
  canCharge?: boolean
  archiving: boolean
  /** The patient's first number, from patient_contact_numbers. */
  primaryNumber: Tables<'patient_contact_numbers'> | null
  /** For a minor: whoever messages actually go to. Null otherwise. */
  tutor: { id: string; first_name: string; last_name: string | null } | null
  /** Where the back arrow goes: the calendar day or patient list the record was opened from. */
  backTo?: string
}>()

defineEmits<{ message: []; sendApp: []; cancelFuture: []; book: []; charge: []; archive: []; merge: []; remove: []; exportData: []; photoUpdated: [] }>()

const t = useT()
const { formatLongDate } = useDates()

const messageable = computed(() => props.canMessage ?? props.canContact)

// "Embarazada · 24+3 sem" beside the name, on every tab (PregnancyCard has the rest).
const pregnancy = computed(() => (props.patient.pregnancy_due_date ? pregnancyProgress(props.patient.pregnancy_due_date, clinicDateOf(new Date(), DEFAULT_CLINIC_TIMEZONE)) : null))

const fullName = computed(() => [props.patient.first_name, props.patient.last_name].filter(Boolean).join(' '))
const preferredName = computed(() => distinctPreferredName(props.patient.first_name, props.patient.last_name, props.patient.preferred_name))
const initials = computed(() =>
  [props.patient.first_name?.[0], props.patient.last_name?.[0]].filter(Boolean).join('').toUpperCase() || '?',
)

const age = computed(() => patientAge(props.patient.date_of_birth))

// Active / Inactive beside the name (utils/patientActivity.ts), from the same
// summary the patient list reads, so the two never disagree. Archived keeps
// its own pill below; until the visits are in, nothing is shown.
const supabase = useSupabaseClient()
const visits = ref<{ last: string | null; next: string | null } | null>(null)
async function loadActivity(id: string) {
  const { data, error } = await supabase.rpc('patient_list_visit_summary', { p_patient_ids: [id] })
  if (error || id !== props.patient.id) return
  visits.value = { last: data?.[0]?.last_visit_at ?? null, next: data?.[0]?.next_visit_at ?? null }
}
watch(() => props.patient.id, (id) => { visits.value = null; loadActivity(id) }, { immediate: true })
const activity = computed(() =>
  props.patient.status === 'inactive' || !visits.value
    ? null
    : patientActivity({ status: props.patient.status, lastVisitAt: visits.value.last, nextVisitAt: visits.value.next }),
)

const identityLine = computed(() => {
  const parts: string[] = []
  if (age.value !== null) parts.push(t(`${age.value} years old`, `${age.value} años`))
  if (props.patient.date_of_birth) parts.push(formatLongDate(props.patient.date_of_birth))
  parts.push(`${t('Patient since', 'Paciente desde')} ${formatLongDate(props.patient.created_at)}`)
  return parts.join(' · ')
})

const copied = ref<'phone' | 'email' | null>(null)
// One timer for both: copying the phone and then the email within 1.8s let
// the phone's timer clear the email's "Copied" early.
let copiedTimer: ReturnType<typeof setTimeout> | undefined
async function copy(value: string, which: 'phone' | 'email') {
  try {
    await navigator.clipboard.writeText(value)
    copied.value = which
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => (copied.value = null), 1800)
  } catch {
    // Clipboard blocked; the value is selectable on screen either way.
  }
}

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
  clearTimeout(copiedTimer)
  document.removeEventListener('pointerdown', onPointerDown)
  document.removeEventListener('keydown', onKeydown)
})

const phone = computed(() =>
  props.primaryNumber ? formatPhoneDisplay(props.primaryNumber.number, props.primaryNumber.country_code) : null,
)

// tel: wants the digits, not the grouping -- the display form carries spaces
// that some dialers keep and then fail to call.
const telHref = computed(() => (phone.value ? `tel:${phone.value.replace(/[^\d+]/g, '')}` : null))
</script>

<template>
  <div class="rounded-card border border-line bg-surface px-4 py-3.5 shadow-card lg:px-[18px]">
    <div class="flex items-start gap-3 lg:items-center lg:gap-3.5">
      <NuxtLink
        :to="backTo ?? '/patients'"
        :aria-label="backTo?.startsWith('/calendar') ? t('Back to the calendar', 'Volver a la agenda') : t('Back to patients', 'Volver a pacientes')"
        data-cy="patient-back"
        class="hidden h-9 w-9 touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl border border-line-control text-ink-muted outline-none hover:text-ink-700 focus-visible:shadow-focus lg:flex"
      >
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3.5 w-3.5">
          <path d="M10 3.5L5 8l5 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </NuxtLink>

      <!-- The photo, not just the initials: this is also the only way into
           the upload flow, including the scan-with-your-phone QR. It lived in
           the rail, and when the rail went it took patient photos with it. -->
      <PatientsPhotoUpload
        class="shrink-0"
        :patient-id="patient.id"
        :photo-storage-path="patient.photo_storage_path"
        :initials="initials"
        @uploaded="$emit('photoUpdated')"
      />

      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-2">
          <!-- Wraps rather than truncates: two-surname names with particles
               run past 60 characters, and the end of a name is the part that
               tells two patients apart. min-w-0 and max-w-full keep a long
               one inside the card instead of pushing the row off a phone. -->
          <h1 class="min-w-0 max-w-full text-[17px] font-semibold tracking-tightTitle text-ink-900 [overflow-wrap:anywhere] lg:text-[19px]">{{ fullName || t('Unnamed patient', 'Paciente sin nombre') }}</h1>
          <!-- What the clinic calls them, imported from PracticeHub's
               "Preferred name" or typed in Details. It was stored and then
               shown nowhere but that dialog. Not when it is only the first
               name again (distinctPreferredName). -->
          <span v-if="preferredName" class="text-[14px] text-ink-muted" data-cy="banner-preferred-name">“{{ preferredName }}”</span>
          <span
            v-if="activity"
            class="inline-flex items-center gap-1.5 text-[12.5px]"
            :class="activity === 'active' ? 'text-ink-700' : 'text-ink-muted'"
            data-cy="banner-activity"
            :data-activity="activity"
          >
            <span
              aria-hidden="true"
              class="h-[7px] w-[7px] shrink-0 rounded-full border-[1.5px]"
              :class="activity === 'active' ? 'border-ink-900 bg-ink-900' : 'border-ink-faint bg-transparent'"
            />
            {{ patientActivityLabel(activity, patient.gender, t) }}
          </span>
          <!-- Pills are alerts, not readouts: each one is something a
               receptionist has to act differently because of. -->
          <UiPill v-if="isVip" tone="brand">{{ t('VIP', 'VIP') }}</UiPill>
          <!-- Money owed and money available, each when it applies, the debt
               first -- what the front desk glances at. UiBalancePill decides,
               and renders nothing when neither is true. -->
          <UiBalancePill :available-cents="availableCents" :outstanding-cents="outstandingCents" :shared-bonos="sharedBonos" :patient-id="patient.id" />
          <UiPill v-if="patient.is_minor" tone="brand">{{ t('Minor', 'Menor') }}</UiPill>
          <!-- A minor has no Communications tab, which states the rule and
               not where to act on it. This is where to act on it. -->
          <NuxtLink
            v-if="patient.is_minor && tutor"
            :to="`/patients/${tutor.id}`"
            class="inline-flex max-w-full items-center gap-0.5 break-words text-[12px] font-normal text-brand-text outline-none hover:underline focus-visible:shadow-focus"
          >
            <span class="min-w-0">{{ t('Messages go to', 'Los mensajes van a') }} {{ [tutor.first_name, tutor.last_name].filter(Boolean).join(' ') }}</span>
            <UiChevron dir="right" class="!h-3 !w-3" />
          </NuxtLink>
          <span v-else-if="patient.is_minor" class="text-[12px] text-danger-text">
            {{ t('No tutor linked: their messages reach nobody', 'Sin tutor vinculado: sus mensajes no llegan a nadie') }}
          </span>
          <UiPill v-if="pregnancy" tone="neutral" data-cy="banner-pregnancy">{{ t('Pregnant', 'Embarazada') }} · {{ pregnancyWeeksLabel(pregnancy, t) }}</UiPill>
          <UiPill v-if="patient.do_not_contact" tone="danger">{{ t('Do not contact', 'No contactar') }}</UiPill>
          <UiPill v-if="patient.status !== 'active'" tone="neutral">{{ t('Archived', 'Archivado') }}</UiPill>
          <UiPill v-if="!canEdit" tone="neutral">{{ t('View only', 'Solo lectura') }}</UiPill>
        </div>
        <p class="mt-1 break-words text-[12.5px] text-ink-muted">{{ identityLine }}</p>
      </div>

      <!-- Message and Book visit are desktop-only here, because the phone
           has them at 46px in the row below. The overflow menu is NOT: it is
           the only route to Archive, Merge, Delete and Take payment, and
           hiding it below lg put all four out of reach on a phone, which is
           what half this clinic's front desk actually uses. -->
      <!-- Icons only, no fill until hovered, each named on hover by the
           app's tooltip (data-tip). Take payment stays in the menu too: the
           phone has no row of icons. -->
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
            {{ patient.status === 'active' ? t('Archive patient', 'Archivar paciente') : t('Unarchive patient', 'Desarchivar paciente') }}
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
    </div>

    <!-- The one home for contact details, present on every tab. -->
    <div class="mt-3 flex flex-wrap items-center gap-x-3.5 gap-y-2 border-t border-line-divider pt-3">
      <span v-if="phone" class="inline-flex items-center gap-1.5">
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3.5 w-3.5 shrink-0 text-ink-faint">
          <path d="M5.2 2.8 6.6 5.4 5.3 6.7a7.6 7.6 0 0 0 4 4l1.3-1.3 2.6 1.4-.5 2.2c-4.6.6-8.9-3.7-8.3-8.3z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" />
        </svg>
        <!-- The flag was on the old rail's number and is worth keeping: a
             multi-country clinic reads it before the dial code. -->
        <span aria-hidden="true">{{ countryByCode(primaryNumber!.country_code).flag }}</span>
        <span class="tabular-nums text-[12.5px] text-ink-500">{{ phone }}</span>
        <button
          type="button"
          :aria-label="t('Copy phone number', 'Copiar teléfono')"
          class="flex h-5 w-5 items-center justify-center rounded text-ink-faint outline-none hover:text-ink-700 focus-visible:text-ink-700 focus-visible:shadow-focus relative touch:after:absolute touch:after:-inset-3 touch:after:content-['']"
          @click="copy(phone, 'phone')"
        >
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3 w-3">
            <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" stroke="currentColor" stroke-width="1.3" />
            <path d="M10.5 5.5v-1a1.6 1.6 0 0 0-1.6-1.6H4a1.6 1.6 0 0 0-1.6 1.6v4.9c0 .9.7 1.6 1.6 1.6h1" stroke="currentColor" stroke-width="1.3" />
          </svg>
        </button>
        <span v-if="copied === 'phone'" class="text-[11.5px] text-success-text">{{ t('Copied', 'Copiado') }}</span>
      </span>

      <span v-if="phone && patient.email" aria-hidden="true" class="hidden h-3 w-px bg-line lg:block" />

      <span v-if="patient.email" class="inline-flex min-w-0 max-w-full items-center gap-1.5">
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3.5 w-3.5 shrink-0 text-ink-faint">
          <rect x="2" y="3.8" width="12" height="8.4" rx="1.6" stroke="currentColor" stroke-width="1.3" />
          <path d="m2.4 4.6 5.6 3.8 5.6-3.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
        </svg>
        <span class="truncate text-[12.5px] text-ink-500" :title="patient.email">{{ patient.email }}</span>
        <button
          type="button"
          :aria-label="t('Copy email address', 'Copiar correo')"
          class="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-faint outline-none hover:text-ink-700 focus-visible:text-ink-700 focus-visible:shadow-focus relative touch:after:absolute touch:after:-inset-3 touch:after:content-['']"
          @click="copy(patient.email!, 'email')"
        >
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3 w-3">
            <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" stroke="currentColor" stroke-width="1.3" />
            <path d="M10.5 5.5v-1a1.6 1.6 0 0 0-1.6-1.6H4a1.6 1.6 0 0 0-1.6 1.6v4.9c0 .9.7 1.6 1.6 1.6h1" stroke="currentColor" stroke-width="1.3" />
          </svg>
        </button>
        <span v-if="copied === 'email'" class="shrink-0 text-[11.5px] text-success-text">{{ t('Copied', 'Copiado') }}</span>
      </span>

      <!-- Each with its own icon, as the phone and email have: below lg the
           separators are hidden, and the clinic and the practitioner ran
           together into one name ("Clínica Demo Sara Molina"). -->
      <template v-if="clinicName">
        <span aria-hidden="true" class="hidden h-3 w-px bg-line lg:block" />
        <span class="inline-flex min-w-0 max-w-full items-center gap-1.5">
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3.5 w-3.5 shrink-0 text-ink-faint">
            <path d="M2.5 13.5h11M3.5 13.5V4.2l4.5-1.7 4.5 1.7v9.3M6.5 13.5v-3h3v3M6 6.5h.01M10 6.5h.01M6 8.8h.01M10 8.8h.01" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span class="min-w-0 break-words text-[12.5px] text-ink-500"><span class="sr-only">{{ t('Clinic', 'Clínica') }}: </span>{{ clinicName }}</span>
        </span>
      </template>
      <template v-if="practitionerName">
        <span aria-hidden="true" class="hidden h-3 w-px bg-line lg:block" />
        <span class="inline-flex min-w-0 max-w-full items-center gap-1.5">
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3.5 w-3.5 shrink-0 text-ink-faint">
            <circle cx="8" cy="5.5" r="2.5" stroke="currentColor" stroke-width="1.3" />
            <path d="M3 13.5c.6-2.4 2.6-3.8 5-3.8s4.4 1.4 5 3.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
          </svg>
          <span class="min-w-0 break-words text-[12.5px] text-ink-500"><span class="sr-only">{{ t('Practitioner', 'Profesional') }}: </span>{{ practitionerName }}</span>
        </span>
      </template>
      <!-- A minor's messages go to their tutor, so the tutor is who gets the
           app; their own state would only ever read "No app". -->
      <template v-if="!patient.is_minor">
        <span aria-hidden="true" class="hidden h-3 w-px bg-line lg:block" />
        <PatientsAppStatus
          :patient-id="patient.id"
          :user-id="patient.user_id"
          :first-name="patient.first_name"
          :preferred-language="patient.preferred_language"
          :can-contact="canContact && !patient.do_not_contact"
        />
      </template>
      <!-- Patient types (Joven, Mayor de 65...): what the clinic groups them
           by, and what brings them their default exercises. -->
      <PatientsTypesInline :patient-id="patient.id" :can-edit="canEdit" />
    </div>

    <!-- Phone: the three things a thumb reaches for, at 46px. -->
    <div class="mt-3 flex gap-2 border-t border-line-divider pt-3 lg:hidden">
      <a
        v-if="messageable && phone"
        :href="telHref!"
        class="flex h-[46px] flex-1 items-center justify-center rounded-ctl border border-line-control text-[14px] font-normal text-ink-700"
      >
        {{ t('Call', 'Llamar') }}
      </a>
      <button
        v-if="messageable"
        type="button"
        class="flex h-[46px] flex-1 items-center justify-center rounded-ctl border border-line-control text-[14px] font-normal text-ink-700"
        @click="$emit('message')"
      >
        {{ t('Message', 'Mensaje') }}
      </button>
      <button
        v-if="canBook"
        type="button"
        class="flex h-[46px] flex-1 items-center justify-center rounded-ctl bg-brand text-[14px] font-normal text-brand-on"
        @click="$emit('book')"
      >
        {{ t('Book', 'Reservar') }}
      </button>
    </div>
  </div>
</template>

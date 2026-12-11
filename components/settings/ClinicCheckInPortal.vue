<script setup lang="ts">
import { PORTAL_LANGUAGES, PORTAL_LANGUAGE_NAMES, PORTAL_TEXT, isPortalLanguage, type PortalLanguage } from '~/utils/checkInPortalText'
import { isPortalIdentifyBy, type PortalIdentifyBy } from '~/utils/checkInPortal'

// The location's check-in portal (pages/check-in/[token].vue): a link opened
// on a tablet at the front desk, where patients type their date of birth or
// their DNI/NIE (the location's choice), or show their app's QR code, to say
// they have arrived. Turning it on makes the
// link; "New link" replaces it for a tablet that went missing; turning it off
// deletes it. The tablet's language and the clinic's own wording for its three
// screens save as they are changed (a text when it is left), like the rest of
// the redesigned settings (canvas Ajustes 4): one hairline row with a switch,
// and what it is in the «i».
// (server/api/clinics/[id]/check-in-portal.*)
const props = defineProps<{ clinicId: string }>()
const emit = defineEmits<{ saving: []; saved: []; failed: [] }>()
const authedFetch = useAuthedFetch()
const t = useT()
const { showToast } = useToast()

interface Portal { token: string | null; identifyBy: string; language: string; welcomeMessage: string; successMessage: string; notFoundMessage: string }

const loaded = ref(false)
const token = ref<string | null>(null)
const busy = ref(false)
const renewOpen = ref(false)
const offOpen = ref(false)
const copied = ref(false)
const form = ref({ identifyBy: 'birth_date' as PortalIdentifyBy, language: 'es' as PortalLanguage, welcomeMessage: '', successMessage: '', notFoundMessage: '' })
const saved = ref('')
const dirty = computed(() => JSON.stringify(form.value) !== saved.value)
const standard = computed(() => PORTAL_TEXT[form.value.language])

const url = computed(() => (token.value && import.meta.client ? `${window.location.origin}/check-in/${token.value}` : ''))

function apply(p: Portal) {
  token.value = p.token
  form.value = { identifyBy: isPortalIdentifyBy(p.identifyBy) ? p.identifyBy : 'birth_date', language: isPortalLanguage(p.language) ? p.language : 'es', welcomeMessage: p.welcomeMessage, successMessage: p.successMessage, notFoundMessage: p.notFoundMessage }
  saved.value = JSON.stringify(form.value)
}

onMounted(async () => {
  try {
    apply(await authedFetch<Portal>(`/api/clinics/${props.clinicId}/check-in-portal`))
  } finally {
    loaded.value = true
  }
})

// A change made while a save is out waits for it, then saves in turn.
let saveAgain = false
async function call(method: 'POST' | 'DELETE' | 'PATCH', body?: object) {
  busy.value = true
  if (method === 'PATCH') emit('saving')
  const sent = JSON.stringify(form.value)
  try {
    const p = await authedFetch<Portal>(`/api/clinics/${props.clinicId}/check-in-portal`, { method, body })
    // Something typed while it was out is kept, not overwritten by the reply.
    if (method !== 'PATCH' || JSON.stringify(form.value) === sent) apply(p)
    else {
      token.value = p.token
      saved.value = sent
    }
    copied.value = false
    if (method === 'PATCH') emit('saved')
  } catch (e: any) {
    if (method === 'PATCH') emit('failed')
    showToast(e?.data?.statusMessage ?? t("Couldn't change the check-in portal.", 'No se ha podido cambiar el portal de llegada.'), 'error')
  } finally {
    busy.value = false
    renewOpen.value = false
    offOpen.value = false
    if (saveAgain) {
      saveAgain = false
      saveWording()
    }
  }
}

// Saved as it changes: a choice at once, a text when it is left.
function saveWording() {
  if (!dirty.value) return
  if (busy.value) {
    saveAgain = true
    return
  }
  call('PATCH', { ...form.value })
}
function pickIdentify(v: PortalIdentifyBy) {
  form.value.identifyBy = v
  saveWording()
}
function onSwitch(on: boolean) {
  if (on) call('POST')
  else offOpen.value = true
}

async function copy() {
  await navigator.clipboard.writeText(url.value)
  copied.value = true
}

const textareaClass = 'min-h-[60px] w-full resize-y rounded-ctl border border-line-control bg-surface px-3 py-2 text-[14px] leading-snug text-ink-900 focus:border-ink-500 focus:outline-none'
const row = 'flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-2.5'
const labelCol = 'flex w-full items-center gap-1 text-[14px] text-ink-700 sm:w-[220px] sm:shrink-0'
const WORDING_INFO = computed(() =>
  t(
    "Your own wording for the tablet's screens, in its language. Leave one blank for the standard text, shown in grey. A patient who switches language sees the standard text in theirs.",
    'Vuestro propio texto para las pantallas de la tablet, en su idioma. Deja uno en blanco para el texto estándar, en gris. Un paciente que cambia de idioma ve el texto estándar en el suyo.',
  ),
)
</script>

<template>
  <div class="flex flex-col" data-cy="clinic-check-in-portal" :data-ready="loaded ? 'true' : undefined">
    <div class="flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-2">
      <span class="flex items-center gap-1 text-[14.5px] text-ink-900 sm:w-[260px] sm:shrink-0">
        {{ t('Check-in portal', 'Portal de llegada') }}
        <SettingsInfoTip :text="t('A tablet at the front desk where patients type their date of birth or DNI/NIE, or show the QR code in their app, to say they have arrived. They show as arrived on the calendar and My Day, and their practitioner is told.', 'Una tablet en recepción donde los pacientes escriben su fecha de nacimiento o su DNI/NIE, o enseñan el código QR de su app, para avisar de que han llegado. Aparecen como llegados en el calendario y en Mi día, y se avisa a su profesional.')" />
      </span>
      <span class="flex flex-1 items-center gap-3">
        <SettingsToggle
          v-if="loaded"
          :model-value="!!token"
          tone="ink"
          :disabled="busy"
          :data-cy="token ? 'clinic-check-in-portal-off' : 'clinic-check-in-portal-on'"
          :aria-label="t('Check-in portal', 'Portal de llegada')"
          @update:model-value="onSwitch"
        />
      </span>
    </div>

    <div v-if="token" class="flex flex-col pb-2 sm:pl-[276px]">
      <div :class="row">
        <span :class="labelCol">
          {{ t('Link for the tablet', 'Enlace para la tablet') }}
          <SettingsInfoTip :text="t('Open it on the tablet and leave it there, plugged in. It needs no login: the link is the key, so keep it to the tablet. It only finds patients with a visit here starting within 90 minutes. A USB or Bluetooth QR scanner works plugged into the tablet; without one, the tablet uses its own camera.', 'Ábrelo en la tablet y déjalo ahí, enchufada. No necesita iniciar sesión: el enlace es la llave, así que no lo compartas fuera de la tablet. Solo encuentra a pacientes con una cita aquí en los próximos 90 minutos. Un lector de QR USB o Bluetooth funciona conectado a la tablet; sin lector, la tablet usa su propia cámara.')" />
        </span>
        <code class="min-w-0 flex-1 truncate font-mono text-[13px] text-ink-500" data-cy="clinic-check-in-portal-url">{{ url }}</code>
        <span class="flex items-center gap-1">
          <UiBtn variant="ghost" size="sm" data-cy="clinic-check-in-portal-copy" @click="copy">{{ copied ? t('Copied', 'Copiado') : t('Copy', 'Copiar') }}</UiBtn>
          <a :href="url" target="_blank" rel="noopener" class="inline-flex h-8 items-center rounded-ctl px-2.5 text-[12.5px] text-ink-muted2 hover:bg-surface-subtle touch:h-10" data-cy="clinic-check-in-portal-open">{{ t('Open', 'Abrir') }}</a>
          <UiBtn variant="ghost" size="sm" :disabled="busy" data-cy="clinic-check-in-portal-renew" @click="renewOpen = true">{{ t('New link…', 'Nuevo enlace…') }}</UiBtn>
        </span>
      </div>
      <div :class="row">
        <span :id="`identify-${clinicId}`" :class="labelCol">
          {{ t('Patients identify themselves with', 'Los pacientes se identifican con') }}
          <SettingsInfoTip
            :text="form.identifyBy === 'national_id'
              ? t('Matched against the DNI/NIE in their record, so patients without one are not found: they can use the QR code or tell the front desk. Harder to guess than a date of birth.', 'Se compara con el DNI/NIE de su ficha, así que no encuentra a quien no lo tenga: pueden usar el código QR o avisar en recepción. Más difícil de adivinar que una fecha de nacimiento.')
              : t('Typed as six digits, DDMMYY, matched against the date of birth in their record. Two patients due at once with the same birthday pick theirs from their initials.', 'Se escribe con seis cifras, DDMMAA, y se compara con la fecha de nacimiento de su ficha. Si dos pacientes con cita a la vez cumplen el mismo día, eligen el suyo por las iniciales.')"
          />
        </span>
        <span class="inline-flex rounded-[9px] bg-chip-bg p-[3px]" role="radiogroup" :aria-labelledby="`identify-${clinicId}`">
          <button
            v-for="o in [{ value: 'birth_date' as const, label: t('Date of birth', 'Fecha de nacimiento') }, { value: 'national_id' as const, label: t('DNI / NIE', 'DNI / NIE') }]"
            :key="o.value"
            type="button"
            role="radio"
            :aria-checked="form.identifyBy === o.value"
            class="h-[30px] rounded-[7px] px-3.5 text-[14px] touch:h-11"
            :class="form.identifyBy === o.value ? 'bg-surface font-medium text-ink-900 shadow-card' : 'text-ink-500'"
            :data-cy="`clinic-check-in-portal-identify-${o.value}`"
            @click="pickIdentify(o.value)"
          >
            {{ o.label }}
          </button>
        </span>
      </div>
      <label :class="row">
        <span :class="labelCol">
          {{ t("Tablet's language", 'Idioma de la tablet') }}
          <SettingsInfoTip :text="t('Patients can switch it on the tablet; it goes back to this one after each of them.', 'Los pacientes pueden cambiarlo en la tablet; vuelve a este después de cada uno.')" />
        </span>
        <select v-model="form.language" class="h-9 max-w-[240px] rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none touch:h-11" data-cy="clinic-check-in-portal-language" @change="saveWording">
          <option v-for="l in PORTAL_LANGUAGES" :key="l" :value="l">{{ PORTAL_LANGUAGE_NAMES[l] }}</option>
        </select>
      </label>
      <label
        v-for="w in [
          { key: 'welcomeMessage' as const, label: t('Welcome', 'Bienvenida'), placeholder: standard.welcomeTitle, cy: 'clinic-check-in-portal-welcome' },
          { key: 'successMessage' as const, label: t('Checked in', 'Llegada registrada'), placeholder: standard.arrived, cy: 'clinic-check-in-portal-success' },
          { key: 'notFoundMessage' as const, label: t('Appointment not found', 'Cita no encontrada'), placeholder: standard.notFoundText, cy: 'clinic-check-in-portal-not-found' },
        ]"
        :key="w.key"
        :class="[row, '!items-start']"
      >
        <span :class="[labelCol, 'pt-2']">
          {{ w.label }}
          <SettingsInfoTip v-if="w.key === 'welcomeMessage'" :text="WORDING_INFO" />
        </span>
        <textarea v-model="form[w.key]" maxlength="300" rows="2" :placeholder="w.placeholder" :class="[textareaClass, 'flex-1']" :data-cy="w.cy" @change="saveWording" />
      </label>
    </div>

    <UiConfirmDialog
      v-if="renewOpen"
      :title="t('Make a new link?', '¿Crear un enlace nuevo?')"
      :confirm-label="t('New link', 'Nuevo enlace')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="busy"
      @confirm="call('POST', { renew: true })"
      @cancel="renewOpen = false"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t('The current link stops working at once, on every tablet that has it. Use it if a tablet went missing or the link was shared.', 'El enlace actual deja de funcionar al momento, en todas las tablets que lo tengan. Úsalo si se ha perdido una tablet o el enlace se ha compartido.') }}</p>
    </UiConfirmDialog>
    <UiConfirmDialog
      v-if="offOpen"
      :title="t('Turn off the check-in portal?', '¿Desactivar el portal de llegada?')"
      :confirm-label="t('Turn off', 'Desactivar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="busy"
      @confirm="call('DELETE')"
      @cancel="offOpen = false"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t('The tablet will say it is switched off. Turning it on again makes a new link, with the standard wording.', 'La tablet dirá que está desactivado. Si lo vuelves a activar, se crea un enlace nuevo, con el texto estándar.') }}</p>
    </UiConfirmDialog>
  </div>
</template>

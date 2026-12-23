<script setup lang="ts">
import { sanitizeStorageFilename } from '~/utils/storageFilename'
import { shrinkImageForUpload } from '~/utils/imageShrink'
import { IMMUTABLE_CACHE_SECONDS } from '~/utils/storageCache'

// «Enviar un aviso» (Settings › App de pacientes › Avisos), the two boards of
// canvas «Ajustes 7»: a notification, or a banner in the app.
//
// A notification goes through /api/patient-push/send, as the old announcement
// form did: to every patient with the app who has not opted out, at once, and
// it cannot be recalled -- the button says how many it reaches.
//
// A banner is a row in patient_app_banners. The app shows it (as a card on
// Inicio, a window over everything, or a strip along the top) until its date
// or until somebody removes it; «Avisar también con una notificación» sends a
// notification with it.
const emit = defineEmits<{ close: []; sent: [] }>()
const supabase = useSupabaseClient()
const store = useAccountStore()
const authedFetch = useAuthedFetch()
const t = useT()
const { showToast } = useToast()
const { inputClass } = useSettingsAppStyles()

const kind = ref<'push' | 'banner'>('push')
const title = ref('')
const body = ref('')
const TITLE_MAX = 64
const BODY_MAX = 300

// How many patients would get it, shown before sending: "everyone" means
// something different at 3 installs than at 300.
const reach = ref<number | null>(null)
onMounted(async () => {
  try {
    reach.value = (await authedFetch<{ patients: number }>('/api/patient-push/reach')).patients
  } catch {
    reach.value = null
  }
})

// --- banner -------------------------------------------------------------------
type Shape = 'card' | 'modal' | 'top'
const shape = ref<Shape>('card')
const SHAPES = computed<{ id: Shape; label: string }[]>(() => [
  { id: 'card', label: t('Card', 'Tarjeta') },
  { id: 'modal', label: t('Window', 'Ventana') },
  { id: 'top', label: t('Strip at the top', 'Franja arriba') },
])
type Action = 'none' | 'book' | 'visits' | 'bonos' | 'messages' | 'care' | 'url'
const action = ref<Action>('none')
const ACTIONS = computed<{ id: Action; label: string }[]>(() => [
  { id: 'none', label: t('No button', 'Sin botón') },
  { id: 'book', label: t('Book a visit', 'Pedir una cita') },
  { id: 'visits', label: t('See their visits', 'Ver sus citas') },
  { id: 'bonos', label: t('See their packages', 'Ver sus bonos') },
  { id: 'messages', label: t('Write to the clinic', 'Escribir a la clínica') },
  { id: 'care', label: t('Open Self-care', 'Abrir Cuidarme') },
  { id: 'url', label: t('Open a link', 'Abrir un enlace') },
])
const buttonLabel = ref('')
const buttonUrl = ref('')
watch(action, (a) => {
  if (a === 'none') buttonLabel.value = ''
  else if (!buttonLabel.value.trim()) buttonLabel.value = a === 'url' ? t('See more', 'Ver más') : ACTIONS.value.find((x) => x.id === a)!.label
})
// The end of this month, or of the next one in its last week.
function defaultEnd() {
  const d = new Date()
  const end = new Date(d.getFullYear(), d.getMonth() + 1, 0)
  if (end.getDate() - d.getDate() < 7) end.setMonth(end.getMonth() + 2, 0)
  return `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}`
}
const endsOn = ref(defaultEnd())
const todayIso = useClinicToday()
const alsoPush = ref(false)

const imagePath = ref<string | null>(null)
const imageName = ref('')
const uploading = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const imageUrl = computed(() => (imagePath.value ? supabase.storage.from('clinic-logos').getPublicUrl(imagePath.value).data.publicUrl : null))
async function onImage(event: Event) {
  const input = event.target as HTMLInputElement
  const original = input.files?.[0]
  input.value = ''
  if (!original) return
  uploading.value = true
  const file = await shrinkImageForUpload(original, 'photo')
  const path = `${store.accountId}/banners/${Date.now()}-${sanitizeStorageFilename(file.name)}`
  const { error } = await supabase.storage.from('clinic-logos').upload(path, file, { cacheControl: IMMUTABLE_CACHE_SECONDS })
  uploading.value = false
  if (error) {
    showToast(error.message, 'error')
    return
  }
  imagePath.value = path
  imageName.value = original.name
}

const urlInvalid = computed(() => action.value === 'url' && !/^https:\/\/\S+\.\S+/.test(buttonUrl.value.trim()))
const ready = computed(() => {
  if (!title.value.trim()) return false
  if (kind.value === 'push') return !!body.value.trim()
  if (action.value !== 'none' && !buttonLabel.value.trim()) return false
  return !urlInvalid.value && !uploading.value
})

const endsLabel = computed(() => new Date(`${endsOn.value}T12:00:00`).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short' }))

// --- send -------------------------------------------------------------------------
const busy = ref(false)
// Something typed: a click outside no longer closes it (Escape and the cross still do).
const dirty = computed(() => !!(title.value || body.value || imagePath.value))
async function pushNow(pTitle: string, pBody: string) {
  return authedFetch<{ recipients: number }>('/api/patient-push/send', { method: 'POST', body: { title: pTitle, body: pBody } })
}

async function send() {
  if (!ready.value || busy.value) return
  busy.value = true
  try {
    if (kind.value === 'push') {
      const res = await pushNow(title.value.trim(), body.value.trim())
      showToast(t(`Sent to ${res.recipients} patients.`, `Enviado a ${res.recipients} pacientes.`))
    } else {
      const { error } = await supabase.from('patient_app_banners' as never).insert({
        account_id: store.accountId,
        shape: shape.value,
        title: title.value.trim(),
        body: body.value.trim() || null,
        image_path: imagePath.value,
        button_label: action.value === 'none' ? null : buttonLabel.value.trim(),
        button_action: action.value === 'none' ? null : action.value,
        button_url: action.value === 'url' ? buttonUrl.value.trim() : null,
        ends_on: endsOn.value || null,
        reach_count: reach.value,
      } as never)
      if (error) throw new Error(error.message)
      if (alsoPush.value) {
        try {
          await pushNow(title.value.trim(), body.value.trim() || title.value.trim())
        } catch {
          showToast(t('The banner is published, but the notification was not sent.', 'El banner está publicado, pero la notificación no se ha enviado.'), 'error')
        }
      }
      showToast(t('Banner published.', 'Banner publicado.'))
    }
    emit('sent')
  } catch (err: unknown) {
    const message = (err as { data?: { statusMessage?: string } })?.data?.statusMessage ?? (err instanceof Error ? err.message : null)
    showToast(message ?? t('Could not send.', 'No se pudo enviar.'), 'error')
  } finally {
    busy.value = false
  }
}

const clinicName = computed(() => store.accountName || t('Your clinic', 'Tu clínica'))
const initials = computed(() => nameInitials(clinicName.value))
const seg = 'inline-flex rounded-ctl bg-surface-subtle p-[3px]'
const segBtn = (on: boolean) => ['h-8 rounded-[6px] px-3.5 text-[14px] touch:h-10', on ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-500 hover:text-ink-900']
const fieldLabel = 'flex items-center justify-between gap-2 text-[13.5px] text-ink-500'
</script>

<template>
  <UiModal :title="t('Send a notice', 'Enviar un aviso')" :size="kind === 'banner' ? 'xl' : 'lg'" :busy="busy" :keep-on-backdrop="dirty" @close="emit('close')">
    <div class="flex flex-col gap-4" data-cy="app-notice-dialog">
      <div :class="seg" role="group" :aria-label="t('Kind of notice', 'Tipo de aviso')" class="self-start">
        <button type="button" :class="segBtn(kind === 'push')" :aria-pressed="kind === 'push'" data-cy="app-notice-kind-push" @click="kind = 'push'">{{ t('Notification', 'Notificación') }}</button>
        <button type="button" :class="segBtn(kind === 'banner')" :aria-pressed="kind === 'banner'" data-cy="app-notice-kind-banner" @click="kind = 'banner'">{{ t('Banner in the app', 'Banner en la app') }}</button>
      </div>

      <!-- Notification -->
      <template v-if="kind === 'push'">
        <label class="flex flex-col gap-1.5">
          <span :class="fieldLabel">{{ t('Title', 'Título') }} <span class="tabular-nums">{{ title.length }}/{{ TITLE_MAX }}</span></span>
          <input v-model="title" :maxlength="TITLE_MAX" :class="inputClass" data-cy="app-notice-title" />
        </label>
        <label class="flex flex-col gap-1.5">
          <span :class="fieldLabel">{{ t('Message', 'Mensaje') }} <span class="tabular-nums">{{ body.length }}/{{ BODY_MAX }}</span></span>
          <textarea v-model="body" rows="3" :maxlength="BODY_MAX" :class="[inputClass, '!h-auto resize-none py-2 leading-snug']" data-cy="app-notice-body" />
        </label>
        <div class="flex flex-col gap-1.5">
          <span :class="fieldLabel">{{ t('Preview', 'Vista previa') }}</span>
          <div class="rounded-card bg-surface-subtle p-4" aria-hidden="true">
            <div class="flex gap-2.5 rounded-[12px] bg-surface p-3 shadow-card">
              <span class="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl bg-brand text-[15px] font-semibold text-brand-on">Q</span>
              <div class="flex min-w-0 flex-1 flex-col">
                <div class="flex justify-between gap-2 text-[12px] text-ink-500"><span>QuiroFlow</span><span>{{ t('now', 'ahora') }}</span></div>
                <strong class="break-words text-[13.5px] font-semibold text-ink-900">{{ title.trim() || t('Your title', 'Tu título') }}</strong>
                <span class="break-words text-[13px] leading-snug text-ink-700">{{ body.trim() || t('Your message appears here.', 'Tu mensaje aparece aquí.') }}</span>
              </div>
            </div>
          </div>
        </div>
      </template>

      <!-- Banner -->
      <div v-else class="flex flex-wrap gap-8">
        <div class="flex min-w-[300px] flex-[1_1_420px] flex-col gap-4">
          <div class="flex flex-col gap-1.5">
            <span :class="fieldLabel"><span class="flex items-center gap-1">{{ t('Shape', 'Forma') }} <UiInfoTip :text="t('Card: on the home screen, under the next visit. Window: over everything when the app opens, closed with the X. Strip at the top: a thin line along the top.', 'Tarjeta: en la pantalla de inicio, bajo la próxima cita. Ventana: encima de todo al abrir la app, se cierra con la X. Franja arriba: una línea fina en lo alto.')" /></span></span>
            <div :class="seg" class="w-full" role="group" :aria-label="t('Shape', 'Forma')">
              <button v-for="s in SHAPES" :key="s.id" type="button" :class="segBtn(shape === s.id)" :aria-pressed="shape === s.id" :data-cy="`app-banner-shape-${s.id}`" @click="shape = s.id">{{ s.label }}</button>
            </div>
          </div>
          <label class="flex flex-col gap-1.5">
            <span :class="fieldLabel">{{ t('Title', 'Título') }} <span class="tabular-nums">{{ title.length }}/{{ TITLE_MAX }}</span></span>
            <input v-model="title" :maxlength="TITLE_MAX" :class="inputClass" data-cy="app-banner-title" />
          </label>
          <label v-if="shape !== 'top'" class="flex flex-col gap-1.5">
            <span :class="fieldLabel">{{ t('Message (optional)', 'Mensaje (opcional)') }}</span>
            <textarea v-model="body" rows="2" :maxlength="BODY_MAX" :class="[inputClass, '!h-auto resize-none py-2 leading-snug']" data-cy="app-banner-body" />
          </label>
          <div v-if="shape !== 'top'" class="flex flex-col gap-1.5">
            <span :class="fieldLabel">{{ t('Image (optional)', 'Imagen (opcional)') }}</span>
            <div class="flex items-center gap-3">
              <img v-if="imageUrl" :src="imageUrl" alt="" class="h-12 w-[72px] rounded-ctl object-cover" />
              <span class="min-w-0 flex-1 truncate text-[13.5px] text-ink-500">{{ uploading ? t('Uploading…', 'Subiendo…') : imageName || t('None', 'Ninguna') }}</span>
              <button v-if="imagePath" type="button" class="text-[14px] text-ink-500 hover:text-ink-900" @click="imagePath = null; imageName = ''">{{ t('Remove', 'Quitar') }}</button>
              <button type="button" class="text-[14px] text-ink-900 underline-offset-[3px] hover:underline" :disabled="uploading" data-cy="app-banner-image" @click="fileInput?.click()">{{ imagePath ? t('Change', 'Cambiar') : t('Choose', 'Elegir') }}</button>
              <input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp" class="hidden" data-cy="app-banner-image-input" @change="onImage" />
            </div>
          </div>
          <div class="flex flex-wrap gap-3">
            <label class="flex min-w-[160px] flex-1 flex-col gap-1.5">
              <span :class="fieldLabel">{{ t('When tapped', 'Al pulsar') }}</span>
              <select v-model="action" :class="inputClass" data-cy="app-banner-action">
                <option v-for="a in ACTIONS" :key="a.id" :value="a.id">{{ a.label }}</option>
              </select>
            </label>
            <label v-if="action !== 'none'" class="flex min-w-[160px] flex-1 flex-col gap-1.5">
              <span :class="fieldLabel">{{ t('Button', 'Botón') }}</span>
              <input v-model="buttonLabel" maxlength="30" :class="inputClass" data-cy="app-banner-button" />
            </label>
          </div>
          <label v-if="action === 'url'" class="flex flex-col gap-1.5">
            <span :class="fieldLabel">{{ t('Link', 'Enlace') }}</span>
            <input v-model="buttonUrl" type="url" placeholder="https://" :class="[inputClass, urlInvalid && buttonUrl ? '!border-danger-text' : '']" data-cy="app-banner-url" />
          </label>
          <div class="flex flex-wrap gap-3">
            <div class="flex min-w-[180px] flex-1 flex-col gap-1.5">
              <span :class="fieldLabel">{{ t('To', 'Para') }}</span>
              <span :class="[inputClass, 'flex items-center bg-surface-subtle text-ink-700']" data-cy="app-banner-audience">{{ reach === null ? t('Everyone with the app', 'Todos con la app') : t(`Everyone with the app · ${reach}`, `Todos con la app · ${reach}`) }}</span>
            </div>
            <label class="flex w-[170px] flex-col gap-1.5">
              <span :class="fieldLabel">{{ t('Until', 'Hasta') }}</span>
              <input v-model="endsOn" type="date" :min="todayIso" :class="inputClass" data-cy="app-banner-ends" />
            </label>
          </div>
          <label class="flex items-center gap-2 text-[14px] text-ink-900">
            <input v-model="alsoPush" type="checkbox" class="h-4 w-4 accent-ink-900" data-cy="app-banner-push" />
            {{ t('Also send a notification', 'Avisar también con una notificación') }}
          </label>
        </div>

        <!-- Vista previa: the phone, with the banner where it goes -->
        <div class="flex w-[280px] shrink-0 flex-col gap-1.5" aria-hidden="true">
          <span :class="fieldLabel">{{ t('Preview', 'Vista previa') }}</span>
          <div class="relative flex h-[440px] flex-col overflow-hidden rounded-[28px] border border-line bg-surface-subtle p-3" data-cy="app-banner-preview">
            <div v-if="shape === 'top'" class="-mx-3 -mt-3 mb-2 flex items-center gap-2 bg-brand-tint px-3 py-2 text-[12px] text-brand-text">
              <span class="min-w-0 flex-1 truncate">{{ title.trim() || t('Your title', 'Tu título') }}</span>
              <span v-if="action !== 'none'" class="shrink-0 font-medium">{{ buttonLabel }}</span>
              <span>×</span>
            </div>
            <div class="flex items-center gap-2 px-1 pb-2">
              <span class="flex h-6 w-6 items-center justify-center rounded-[6px] bg-brand text-[9.5px] font-semibold text-brand-on">{{ initials }}</span>
              <span class="truncate text-[13px] text-ink-900">{{ clinicName }}</span>
            </div>
            <div class="rounded-[12px] bg-surface p-3">
              <p class="text-[11px] text-brand-text">{{ t('Next visit', 'Próxima cita') }}</p>
              <p class="text-[13px] font-semibold text-ink-900">{{ t('Thursday, 10:30', 'Jueves, 10:30') }}</p>
              <p class="text-[11.5px] text-ink-500">{{ t('Adjustment', 'Ajuste') }}</p>
            </div>
            <div v-if="shape === 'card'" class="mt-2.5 overflow-hidden rounded-[12px] bg-surface shadow-card">
              <img v-if="imageUrl" :src="imageUrl" alt="" class="h-[90px] w-full object-cover" />
              <div class="p-3">
                <p class="text-[13px] font-semibold text-ink-900">{{ title.trim() || t('Your title', 'Tu título') }}</p>
                <p v-if="body.trim()" class="mt-0.5 text-[11.5px] leading-snug text-ink-500">{{ body.trim() }}</p>
                <p v-if="action !== 'none'" class="mt-1.5 text-right text-[12px] text-brand-text">{{ buttonLabel }}</p>
              </div>
            </div>
            <div v-if="shape === 'modal'" class="absolute inset-0 flex items-center justify-center bg-scrim/40 p-4">
              <div class="w-full overflow-hidden rounded-[14px] bg-surface shadow-popover">
                <img v-if="imageUrl" :src="imageUrl" alt="" class="h-[100px] w-full object-cover" />
                <div class="p-3.5">
                  <p class="text-[14px] font-semibold text-ink-900">{{ title.trim() || t('Your title', 'Tu título') }}</p>
                  <p v-if="body.trim()" class="mt-1 text-[12px] leading-snug text-ink-500">{{ body.trim() }}</p>
                  <div v-if="action !== 'none'" class="mt-3 flex h-8 items-center justify-center rounded-[8px] bg-brand text-[12px] text-brand-on">{{ buttonLabel }}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <p class="mr-auto min-w-[200px] flex-1 text-[13px] leading-snug text-ink-500">
        <template v-if="kind === 'push'">{{ t('It reaches them at once and cannot be taken back.', 'Les llega al momento y no se puede retirar.') }}</template>
        <template v-else>{{ t(`Shows when the app opens until ${endsLabel}. It can be removed sooner from Notices.`, `Sale al abrir la app hasta el ${endsLabel}. Se puede quitar antes desde Avisos.`) }}</template>
      </p>
      <UiBtn :disabled="busy" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" :disabled="!ready" :loading="busy" data-cy="app-notice-send" @click="send">
        <template v-if="busy">{{ t('Sending…', 'Enviando…') }}</template>
        <template v-else-if="kind === 'banner'">{{ t('Publish banner', 'Publicar banner') }}</template>
        <template v-else-if="reach === null">{{ t('Send to everyone', 'Enviar a todos') }}</template>
        <template v-else>{{ t(`Send to ${reach} patients`, `Enviar a ${reach} pacientes`) }}</template>
      </UiBtn>
    </template>
  </UiModal>
</template>

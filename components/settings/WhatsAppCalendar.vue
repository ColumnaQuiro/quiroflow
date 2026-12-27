<script setup lang="ts">
import type { TablesUpdate } from '~/types/database.types'

// Settings › Mensajes › Calendario en WhatsApp: patients pick the day and the
// time without leaving the chat. Turning it on publishes it at Meta
// (/api/whatsapp/calendar), which takes a few seconds and may be refused; the
// rest is saved like everything else on the page.
const props = defineProps<{ connected: boolean; save: (update: TablesUpdate<'accounts'>) => Promise<boolean> }>()

interface CalendarSettings {
  whatsapp_calendar_in_offers: boolean
  whatsapp_calendar_in_reminder: boolean
  whatsapp_calendar_in_recall: boolean
  whatsapp_calendar_type_ids: string[] | null
  whatsapp_calendar_window_days: number
  whatsapp_calendar_notice_minutes: number
}

const t = useT()
const { row, labelCol, hint, group } = useSettingsAppStyles()

const on = ref(false)
const settings = ref<CalendarSettings | null>(null)
const types = ref<{ id: string; name: string }[]>([])
const failed = ref(false)
const publishing = ref(false)
const problem = ref<string | null>(null)

async function load() {
  failed.value = false
  try {
    const read = await useStaffFetch<{ on: boolean; settings: CalendarSettings; types: { id: string; name: string }[] }>('/api/whatsapp/calendar')
    on.value = read.on
    settings.value = read.settings
    types.value = read.types
  } catch {
    failed.value = true
  }
}
onMounted(load)

async function turn(enabled: boolean) {
  if (publishing.value) return
  publishing.value = true
  problem.value = null
  try {
    await useStaffFetch('/api/whatsapp/calendar', { method: 'POST', body: { enabled } })
    on.value = enabled
  } catch (err) {
    problem.value = (err as { data?: { statusMessage?: string } }).data?.statusMessage ?? t('It could not be changed. Try again.', 'No se ha podido cambiar. Inténtalo otra vez.')
  } finally {
    publishing.value = false
  }
}

async function set(update: Partial<CalendarSettings>) {
  const before = settings.value
  if (!before) return
  settings.value = { ...before, ...update }
  if (!(await props.save(update))) settings.value = before
}

const state = computed(() => {
  if (publishing.value) return on.value ? t('Turning off…', 'Desactivando…') : t('Publishing at Meta…', 'Publicando en Meta…')
  if (!props.connected) return t('Connect WhatsApp first, in Integrations', 'Conecta antes WhatsApp en Integraciones')
  return on.value ? t('Published on your WhatsApp number', 'Publicado en tu número de WhatsApp') : t('Turning it on publishes it on your WhatsApp number', 'Al activarlo se publica en tu número de WhatsApp')
})

const places = computed(() => [
  { key: 'whatsapp_calendar_in_offers' as const, title: t('When the receptionist offers times', 'Cuando la recepcionista ofrece horas'), text: t('Adds «See more times» under the ones she suggests', 'Añade «Ver más horas» debajo de sus propuestas') },
  { key: 'whatsapp_calendar_in_reminder' as const, title: t('On the visit reminder', 'En el recordatorio de la cita'), text: t('When they tap the button to change it, they get «Change the visit»', 'Al tocar el botón de cambiarla, reciben «Cambiar la cita»') },
  { key: 'whatsapp_calendar_in_recall' as const, title: t('On messages to patients who have not been for a while', 'En mensajes a pacientes que llevan tiempo sin venir'), text: t('When they tap the button to come back, they get «Book a visit»', 'Al tocar el botón de volver, reciben «Reservar cita»') },
])

// --- which visits -------------------------------------------------------------
const chosen = computed(() => {
  const ids = settings.value?.whatsapp_calendar_type_ids
  return ids ? types.value.filter((type) => ids.includes(type.id)) : types.value
})
const typesLabel = computed(() => {
  const [first, ...rest] = chosen.value
  if (!first) return t('None', 'Ninguno')
  return rest.length ? t(`${first.name} and ${rest.length} more`, `${first.name} y ${rest.length} más`) : first.name
})
function toggleType(id: string) {
  const ids = chosen.value.map((type) => type.id)
  const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]
  if (!next.length) return
  // All of them is "all", so a type added later is offered too.
  void set({ whatsapp_calendar_type_ids: next.length === types.value.length ? null : next })
}
const picking = ref(false)
const picker = ref<HTMLElement | null>(null)
function closePicker(event: Event) {
  if (event instanceof KeyboardEvent ? event.key === 'Escape' : !picker.value?.contains(event.target as Node)) picking.value = false
}
onMounted(() => {
  document.addEventListener('pointerdown', closePicker)
  document.addEventListener('keydown', closePicker)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', closePicker)
  document.removeEventListener('keydown', closePicker)
})

// --- how far and how soon -------------------------------------------------------
const withCurrent = (options: number[], current: number | undefined) => [...new Set([...options, ...(current === undefined ? [] : [current])])].sort((a, b) => a - b)
const windowOptions = computed(() => withCurrent([14, 30, 60, 90], settings.value?.whatsapp_calendar_window_days))
const noticeOptions = computed(() => withCurrent([0, 60, 120, 240, 720, 1440, 2880], settings.value?.whatsapp_calendar_notice_minutes))
function noticeLabel(minutes: number) {
  if (minutes === 0) return t('No notice', 'Sin antelación')
  if (minutes % 60) return t(`${minutes} minutes`, `${minutes} minutos`)
  return minutes === 60 ? t('1 hour', '1 hora') : t(`${minutes / 60} hours`, `${minutes / 60} horas`)
}
</script>

<template>
  <section class="flex flex-col gap-4" aria-labelledby="h-wa-calendar" data-cy="whatsapp-calendar">
    <div class="flex flex-col gap-1">
      <h3 id="h-wa-calendar" class="text-[16px] font-medium text-ink-900">{{ t('Calendar in WhatsApp', 'Calendario en WhatsApp') }}</h3>
      <p :class="hint">{{ t('Your patients choose the day and the time without leaving the chat.', 'Tus pacientes eligen día y hora sin salir del chat.') }}</p>
    </div>

    <p v-if="failed" class="text-[13.5px] text-ink-700">
      {{ t('It could not be loaded.', 'No se ha podido cargar.') }}
      <UiBtn variant="ghost" size="sm" @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
    </p>
    <UiSkeleton v-else-if="!settings" class="h-4 w-56 rounded-ctlSm" />

    <div v-else>
      <div :class="row">
        <div :class="labelCol">
          {{ t('On', 'Activado') }}
          <span :class="hint" aria-live="polite" data-cy="whatsapp-calendar-state">{{ state }}</span>
        </div>
        <UiSwitch tone="ink" :model-value="on" :disabled="publishing || (!connected && !on)" :aria-label="t('Calendar in WhatsApp', 'Calendario en WhatsApp')" data-cy="whatsapp-calendar-on" @update:model-value="turn(!on)" />
      </div>
      <p v-if="problem" class="pb-3 text-[13px] text-danger-text" role="alert" data-cy="whatsapp-calendar-problem">{{ problem }}</p>

      <template v-if="on">
        <h4 :class="[group, 'pt-6']">{{ t('Where it appears', 'Dónde aparece') }}</h4>
        <div v-for="place in places" :key="place.key" :class="row">
          <div :class="labelCol">{{ place.title }}<span :class="hint">{{ place.text }}</span></div>
          <UiSwitch tone="ink" :model-value="settings[place.key]" :aria-label="place.title" :data-cy="place.key" @update:model-value="set({ [place.key]: !settings[place.key] })" />
        </div>

        <h4 :class="[group, 'pt-6']">{{ t('What can be booked', 'Qué se puede reservar') }}</h4>
        <div :class="row">
          <div :class="labelCol">
            {{ t('Visit types', 'Tipos de visita') }}
            <span :class="hint">{{ t('The ones booked online, except first visits, classes and the ones that ask for a deposit', 'Los mismos que en la reserva online, salvo la primera visita, las clases y los que piden depósito') }}</span>
          </div>
          <div ref="picker" class="relative">
            <UiBtn variant="secondary" :disabled="!types.length" aria-haspopup="menu" :aria-expanded="picking" data-cy="whatsapp-calendar-types" @click="picking = !picking">{{ typesLabel }}</UiBtn>
            <div v-if="picking" role="menu" class="absolute right-0 top-full z-20 mt-1 flex max-h-[320px] w-[260px] flex-col overflow-y-auto rounded-card border border-line bg-surface p-1 shadow-popover">
              <label v-for="type in types" :key="type.id" class="flex cursor-pointer items-center gap-2.5 rounded-ctl px-3 py-2 text-[13.5px] text-ink-700 hover:bg-surface-subtle touch:py-3">
                <input type="checkbox" class="h-4 w-4 accent-ink-900" :checked="chosen.some((c) => c.id === type.id)" :disabled="chosen.length === 1 && chosen[0]!.id === type.id" @change="toggleType(type.id)" />
                {{ type.name }}
              </label>
            </div>
          </div>
        </div>
        <div :class="row">
          <div :class="labelCol">
            <label for="wa-calendar-window">{{ t('How far ahead', 'Hasta cuándo') }}</label>
            <span :class="hint">{{ t('Days shown in the calendar', 'Días que se ven en el calendario') }}</span>
          </div>
          <UiSelect id="wa-calendar-window" class="w-[180px]" :model-value="String(settings.whatsapp_calendar_window_days)" data-cy="whatsapp-calendar-window" @update:model-value="set({ whatsapp_calendar_window_days: Number(String($event)) })">
            <option v-for="days in windowOptions" :key="days" :value="String(days)">{{ t(`${days} days`, `${days} días`) }}</option>
          </UiSelect>
        </div>
        <div :class="row">
          <div :class="labelCol">
            <label for="wa-calendar-notice">{{ t('Minimum notice', 'Antelación mínima') }}</label>
            <span :class="hint">{{ t('To change or book', 'Para cambiar o reservar') }}</span>
          </div>
          <UiSelect id="wa-calendar-notice" class="w-[180px]" :model-value="String(settings.whatsapp_calendar_notice_minutes)" data-cy="whatsapp-calendar-notice" @update:model-value="set({ whatsapp_calendar_notice_minutes: Number(String($event)) })">
            <option v-for="minutes in noticeOptions" :key="minutes" :value="String(minutes)">{{ noticeLabel(minutes) }}</option>
          </UiSelect>
        </div>
      </template>
    </div>
  </section>
</template>

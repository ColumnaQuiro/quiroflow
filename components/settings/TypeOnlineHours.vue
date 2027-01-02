<script setup lang="ts">
import type { BusinessHours } from '~/utils/businessHours'
import { fullWeek, type HoursProblem } from '~/utils/clinicHours'
import { copyOnlineHours, onlineHoursOutline, onlineHoursSources, type OnlineHoursSource } from '~/utils/onlineHoursCopy'
import { uiLocaleTag } from '~/utils/uiLanguage'

// When an appointment type is offered online: at any free time, or only at
// set times, with other times for one practitioner. The times can be copied
// from another type. Nothing here saves; the page's Save does.
const props = defineProps<{
  /** Who can have times of their own: whoever does the type. */
  practitioners: { id: string; full_name: string }[]
  problems: { all: Record<string, HoursProblem>; own: Record<string, Record<string, HoursProblem>> }
  /** The clinic's other types, whose times can be copied. */
  others: OnlineHoursSource[]
  /** The page has changes to save. */
  dirty: boolean
}>()
const on = defineModel<boolean>('on', { required: true })
const all = defineModel<BusinessHours>('all', { required: true })
const own = defineModel<Record<string, BusinessHours>>('own', { required: true })

const t = useT()
const { preference } = useLang()

function setOwn(id: string) {
  own.value = { ...own.value, [id]: fullWeek(all.value) }
}
function clearOwn(id: string) {
  const { [id]: _, ...rest } = own.value
  own.value = rest
}

// --- Copying another type's times -------------------------------------------
const sources = computed(() => onlineHoursSources(props.others))
const dayNames = computed(() => {
  const name = new Intl.DateTimeFormat(uiLocaleTag(preference.value), { weekday: 'long', timeZone: 'UTC' })
  // 1 Jan 2024 was a Monday.
  return Array.from({ length: 7 }, (_, i) => name.format(new Date(Date.UTC(2024, 0, 1 + i))))
})
function outline(source: OnlineHoursSource) {
  const { ranges, days, own: people } = onlineHoursOutline(source.windows)
  const list = new Intl.ListFormat(uiLocaleTag(preference.value), { type: 'conjunction' }).format(days.map((d) => dayNames.value[d]!))
  return [
    ...(ranges ? [ranges === 1 ? t('1 range', '1 tramo') : t(`${ranges} ranges`, `${ranges} tramos`), list] : []),
    ...(people ? [people === 1 ? t('1 practitioner with their own', '1 profesional con las suyas') : t(`${people} practitioners with their own`, `${people} profesionales con las suyas`)] : []),
  ].join(' · ')
}

const open = ref(false)
const trigger = ref<HTMLElement | null>(null)
const menu = ref<HTMLElement | null>(null)
useDismissOnOutside(computed(() => [trigger.value, menu.value]), open)
async function toggle() {
  open.value = !open.value
  await nextTick()
  menu.value?.querySelector<HTMLElement>('button')?.focus()
}
function move(by: 1 | -1) {
  const items = [...(menu.value?.querySelectorAll<HTMLElement>('button') ?? [])]
  items[(items.indexOf(document.activeElement as HTMLElement) + by + items.length) % items.length]?.focus()
}

// What was there before the copy, for Undo. Undo is offered only while the
// times are still the ones copied: after an edit it would take that back too.
const snapshot = () => JSON.stringify([on.value, all.value, own.value])
const copied = ref<{ name: string; before: string; after: string } | null>(null)
const canUndo = computed(() => copied.value !== null && copied.value.after === snapshot())
watch(() => props.dirty, (dirty) => { if (!dirty) copied.value = null })
async function copyFrom(source: OnlineHoursSource) {
  open.value = false
  const before = snapshot()
  const hours = copyOnlineHours(source.windows, props.practitioners.map((p) => p.id))
  on.value = true
  all.value = hours.all
  own.value = hours.own
  await nextTick()
  copied.value = { name: source.name, before, after: snapshot() }
}
function undo() {
  if (!copied.value) return
  const [wasOn, wasAll, wasOwn] = JSON.parse(copied.value.before) as [boolean, BusinessHours, Record<string, BusinessHours>]
  on.value = wasOn
  all.value = wasAll
  own.value = wasOwn
  copied.value = null
}
</script>

<template>
  <div class="flex flex-col gap-3 border-t border-line-row py-3.5" data-cy="type-windows">
    <div class="relative flex flex-wrap items-center gap-x-6 gap-y-3">
      <span class="flex min-w-[220px] flex-1 flex-col gap-0.5 text-[14.5px] text-ink-900">
        {{ t('When it is offered', 'Cuándo se ofrece') }}
        <span v-if="on" class="text-[13px] leading-snug text-ink-500">{{ t('Online only inside these times, when the practitioner also works. The team can still book it at any time.', 'Online solo dentro de estas horas, si el profesional también trabaja. El equipo puede darla a cualquier hora.') }}</span>
        <span v-else class="text-[13px] leading-snug text-ink-500" data-cy="type-windows-none">{{ t("At any free time in the practitioner's hours. Set times if it is only booked online in certain slots, like first visits.", 'En cualquier hueco del horario del profesional. Pon unas horas si online solo se reserva en huecos concretos, como las primeras visitas.') }}</span>
      </span>
      <span class="flex flex-wrap items-center gap-2">
        <UiBtn v-if="on" variant="ghost" data-cy="type-windows-clear" @click="on = false">{{ t('At any free time', 'En cualquier hueco') }}</UiBtn>
        <UiBtn v-else data-cy="type-windows-set" @click="on = true">{{ t('Only at set times', 'Solo a unas horas') }}</UiBtn>
        <span v-if="sources.length" ref="trigger" class="inline-flex">
          <UiBtn aria-haspopup="menu" :aria-expanded="open" data-cy="type-windows-copy" @click="toggle">{{ t('Copy from another type', 'Copiar de otro tipo') }}</UiBtn>
        </span>
      </span>
      <div
        v-if="open"
        ref="menu"
        role="menu"
        :aria-label="t('Copy the times of', 'Copiar las horas de')"
        class="absolute right-0 top-full z-20 mt-1 max-h-[320px] w-[320px] max-w-full overflow-y-auto rounded-card border border-line bg-surface p-1.5 shadow-popover"
        data-cy="type-windows-copy-menu"
        @keydown.down.prevent="move(1)"
        @keydown.up.prevent="move(-1)"
        @keydown.tab="open = false"
      >
        <p class="px-3 pb-1 pt-1.5 text-[13px] text-ink-500">{{ t('Copy the times of', 'Copiar las horas de') }}</p>
        <button
          v-for="source in sources"
          :key="source.id"
          type="button"
          role="menuitem"
          class="flex w-full flex-col gap-0.5 rounded-ctlSm px-3 py-2.5 text-left text-[14px] text-ink-900 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle"
          data-cy="type-windows-copy-from"
          @click="copyFrom(source)"
        >
          {{ source.name }}
          <span class="text-[13px] leading-snug text-ink-500">{{ outline(source) }}</span>
        </button>
      </div>
    </div>
    <p v-if="canUndo" role="status" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] text-ink-900" data-cy="type-windows-copied">
      {{ t(`Copied from ${copied!.name}`, `Copiadas de ${copied!.name}`) }}
      <UiBtn variant="link" tone="ink" class="touch:min-h-[44px]" data-cy="type-windows-copy-undo" @click="undo">{{ t('Undo', 'Deshacer') }}</UiBtn>
    </p>
    <template v-if="on">
      <SettingsClinicHoursEditor
        v-model="all"
        :problems="problems.all"
        :empty-note="t('No times yet: until you add one it is not offered online, except with a practitioner who has times of their own.', 'Aún sin horas: hasta que añadas alguna no se ofrece online, salvo con un profesional que tenga las suyas.')"
      />
      <div v-if="practitioners.length > 1" class="flex flex-col gap-3 pt-1" data-cy="type-windows-practitioners">
        <span class="text-[13px] text-ink-700">{{ t('Other times for one practitioner', 'Otras horas para un profesional') }}</span>
        <div v-for="p in practitioners" :key="p.id" class="flex flex-col gap-3 border-t border-line-row pt-3" data-cy="type-windows-practitioner">
          <div class="flex flex-wrap items-center gap-3">
            <span class="min-w-0 flex-1 text-[14px] text-ink-900">{{ p.full_name }}</span>
            <UiBtn v-if="own[p.id]" variant="ghost" data-cy="type-windows-own-clear" @click="clearOwn(p.id)">{{ t('Same as everyone', 'Las mismas que el resto') }}</UiBtn>
            <template v-else>
              <span class="text-[13.5px] text-ink-500">{{ t('Same as everyone', 'Las mismas que el resto') }}</span>
              <UiBtn data-cy="type-windows-own-set" @click="setOwn(p.id)">{{ t('Set their own', 'Poner las suyas') }}</UiBtn>
            </template>
          </div>
          <SettingsClinicHoursEditor
            v-if="own[p.id]"
            :model-value="own[p.id]!"
            :problems="problems.own[p.id] ?? {}"
            :empty-note="t('No times yet: it is not offered online with them.', 'Aún sin horas: con este profesional no se ofrece online.')"
            @update:model-value="own = { ...own, [p.id]: $event }"
          />
        </div>
      </div>
    </template>
  </div>
</template>

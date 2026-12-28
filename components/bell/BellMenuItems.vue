<script setup lang="ts">
import { kindOfTask, snoozeChoices, type BellTask } from '../../utils/bellTasks'

// What the ⋯ of a task (or of a group of them) offers: put it off, pass it
// to somebody else, delete it. The web draws it in a popover, the app in a
// sheet.
const props = withDefaults(defineProps<{ tasks: BellTask[]; app?: boolean }>(), { app: false })
const emit = defineEmits<{ close: []; pass: [tasks: BellTask[]] }>()
const t = useT()
const bell = useBell()
const choices = computed(() => snoozeChoices(Date.now(), t, bell.clock.value.locale, bell.clock.value.hour))
const ids = computed(() => props.tasks.map((x) => x.id))
// The receptionist's handover is the desk's to answer, whoever it is passed
// to; a chat is passed to a person, not a role (PassForm knows).
const kind = computed(() => kindOfTask(props.tasks[0]!))

function putOff(at: Date) {
  emit('close')
  bell.snooze(ids.value, at)
}
const picking = ref(false)
const day = ref('')
const minDay = computed(() => toDateKey(new Date(Date.now() + 24 * 3600_000)))
function putOffTo() {
  if (!day.value || day.value < minDay.value) return
  putOff(new Date(`${day.value}T08:00:00`))
}
function remove() {
  emit('close')
  bell.remove(ids.value)
}
const item = computed(() => ['flex w-full items-center justify-between gap-4 rounded-ctl px-3 text-left text-ink-700 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle', props.app ? 'min-h-12 text-[16px]' : 'py-2 text-[13.5px] touch:py-3'])
</script>

<template>
  <div class="flex flex-col" role="menu" data-cy="bell-menu" :data-kind="kind">
    <p class="px-3 pb-1 pt-2 text-ink-muted" :class="app ? 'text-[14px]' : 'text-[12.5px]'">{{ t('Put off until', 'Posponer hasta') }}</p>
    <button v-for="c in choices" :key="c.key" type="button" role="menuitem" :class="item" :data-cy="`bell-snooze-${c.key}`" @click="putOff(c.at)">
      {{ c.label }}<span class="tabular-nums text-ink-muted" :class="app ? 'text-[14px]' : 'text-[12.5px]'">{{ c.note }}</span>
    </button>
    <button v-if="!picking" type="button" role="menuitem" :class="item" data-cy="bell-snooze-pick" @click="picking = true">{{ t('Pick a day…', 'Elegir día…') }}</button>
    <form v-else class="flex items-center gap-2 px-3 py-1.5" @submit.prevent="putOffTo">
      <UiInput v-model="day" type="date" size="sm" :min="minDay" required :aria-label="t('Day', 'Día')" class="min-w-0 flex-1" data-cy="bell-snooze-day" />
      <UiBtn type="submit" size="sm" :disabled="!day">{{ t('OK', 'Vale') }}</UiBtn>
    </form>
    <div class="m-1 h-px bg-line-divider" role="separator" />
    <button type="button" role="menuitem" :class="item" data-cy="bell-pass" @click="emit('close'), emit('pass', tasks)">{{ t('Pass to somebody else…', 'Pasar a otra persona…') }}</button>
    <button type="button" role="menuitem" :class="item" data-cy="bell-menu-delete" @click="remove">{{ t('Delete', 'Borrar') }}</button>
  </div>
</template>

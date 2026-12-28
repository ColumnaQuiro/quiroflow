<script setup lang="ts">
import type { HelpMessage } from '../../utils/helpAnswer'
import { helpScreenCrumb, helpScreenOf } from '../../utils/helpScreens'

// One answer of the assistant. The model writes the words of an answered
// question; everything else (not in the help, this role cannot, too many
// questions) is worded here from what kind of answer it is.
const props = defineProps<{ message: HelpMessage; app?: boolean; last?: boolean }>()
const emit = defineEmits<{ go: [HelpGo] }>()
const help = useHelp()
const { draft, chat } = help
const { preference: lang } = useLang()
const t = useT()

const p = computed(() => props.message.payload ?? { outcome: 'unavailable' as const })
const screen = computed(() => (p.value.screen ? helpScreenOf(p.value.screen) : null))
const crumb = computed(() => (screen.value ? helpScreenCrumb(screen.value, t) : ''))
const firstName = (name: string) => name.split(' ')[0] ?? name

const said = computed(() => {
  switch (p.value.outcome) {
    case 'answered':
      return props.message.body
    case 'denied': {
      const start = t(`It is changed in **${crumb.value}**, but your role cannot open it.`, `Se cambia en **${crumb.value}**, pero tu rol no puede entrar ahí.`)
      const names = (p.value.canDo ?? []).map((x) => x.name)
      if (!names.length) return start
      const list = new Intl.ListFormat(uiLocaleTag(lang.value), { type: 'disjunction' }).format(names)
      return `${start} ${t(`In your clinic, ${list} can do it.`, `En tu clínica puede hacerlo ${list}.`)}`
    }
    case 'person':
      return t('This needs a person to look at it.', 'Esto tiene que mirarlo una persona.')
    case 'off_topic':
      return t('I can only help with using QuiroFlow.', 'Solo puedo ayudarte a usar QuiroFlow.')
    case 'limit_hour':
      return t('That is a lot of questions in one hour. Try again in a while, or pass it to the QuiroFlow team.', 'Son muchas preguntas en una hora. Vuelve a probar dentro de un rato o pásaselo al equipo de QuiroFlow.')
    case 'limit_day':
      return t('That is all the questions for today. Try again tomorrow, or pass it to the QuiroFlow team.', 'Has llegado al máximo de preguntas por hoy. Vuelve a probar mañana o pásaselo al equipo de QuiroFlow.')
    case 'unavailable':
      return t('I can’t answer right now. Shall I pass it to the QuiroFlow team?', 'Ahora mismo no puedo responder. ¿Se lo paso al equipo de QuiroFlow?')
    default:
      return t('I don’t have this in the help. Shall I pass it to the QuiroFlow team?', 'Esto no lo tengo en la ayuda. ¿Se lo paso al equipo de QuiroFlow?')
  }
})
const offersTeam = computed(() => ['unknown', 'person', 'limit_hour', 'limit_day', 'unavailable'].includes(p.value.outcome) && !chat.value.threadId && !(props.last && draft.value))

// Steps: ticked as the person is taken through them on the page.
const progress = computed(() => (props.app ? null : help.guideProgress(props.message)))
const stepLook = (i: number) => {
  const at = progress.value
  if (at === null) return 'todo'
  return i < at ? 'done' : i === at ? 'now' : 'todo'
}

// "Llévame allí". In the app, only to a screen the app has.
const { currentRoute } = useRouter()
const canGo = computed(() => {
  if (!screen.value || p.value.outcome !== 'answered' || p.value.slots) return false
  if (props.app) return !!screen.value.app
  return !!p.value.guide || currentRoute.value.path !== screen.value.path
})
const onlyOnWeb = computed(() => !!props.app && p.value.outcome === 'answered' && !!screen.value && !screen.value.app)
function go() {
  if (props.app) return emit('go', { type: 'screen', path: screen.value!.app! })
  const path = help.startGuide(props.message)
  if (path) emit('go', { type: 'screen', path })
}

// Free times: a few of each person's, the rest on asking.
const SHOWN = 6
const opened = ref(new Set<string>())
function timesOf(key: string, times: string[]) {
  return opened.value.has(key) || times.length <= SHOWN + 1 ? times : times.slice(0, SHOWN)
}
const dayName = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(uiLocaleTag(lang.value), { weekday: 'long', day: 'numeric', month: 'long' })
const clock = (hm: string) => new Date(`2000-01-01T${hm}:00`).toLocaleTimeString(uiLocaleTag(lang.value), { ...clockHourOptions(), minute: '2-digit' })

const asking = ref<string | null>(null)
async function askFor(id: string) {
  asking.value = id
  await help.askColleague(props.message, id)
  asking.value = null
}
const asked = computed(() => (p.value.canDo ?? []).filter((x) => p.value.asked?.includes(x.id)).map((x) => firstName(x.name)))
const rated = computed(() => p.value.outcome === 'answered' || p.value.outcome === 'denied')
const text = computed(() => (props.app ? 'text-[16px]' : 'text-[14px]'))
const size = computed(() => (props.app ? 'lg' : 'md'))
</script>

<script lang="ts">
export type HelpGo = { type: 'screen'; path: string } | { type: 'slot'; date: string; time: string; practitionerId: string | null; typeId: string; clinicId: string }
</script>

<template>
  <div class="flex flex-col gap-[18px] leading-[1.55] text-ink-900" :class="text" data-cy="help-answer" :data-outcome="p.outcome">
    <p v-if="said"><HelpText :text="said" /></p>

    <ol v-if="p.steps?.length" class="flex flex-col gap-3">
      <li v-for="(s, i) in p.steps" :key="i" class="flex gap-3" :class="stepLook(i) === 'done' && 'text-ink-muted'" :aria-current="stepLook(i) === 'now' ? 'step' : undefined" :data-step="stepLook(i)">
        <span class="mt-px flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border text-[12px] font-medium tabular-nums" :class="stepLook(i) === 'now' ? 'border-ink-900 bg-ink-900 text-surface' : 'border-line-control'">
          <HelpIcon v-if="stepLook(i) === 'done'" name="check" :size="13" /><template v-else>{{ i + 1 }}</template>
        </span>
        <HelpText :text="s" class="min-w-0 flex-1" />
      </li>
    </ol>

    <template v-if="p.slots">
      <section v-for="d in p.slots.days" :key="d.date" data-cy="help-slots">
        <h3 v-if="p.slots.days.length > 1" class="mb-1 text-[13px] text-ink-muted first-letter:uppercase">{{ dayName(d.date) }}</h3>
        <div v-for="person in d.people" :key="person.id ?? 'anyone'" class="border-t border-line-row py-3">
          <p class="mb-1.5">{{ person.name ?? t('Whoever is on duty', 'Quien esté de turno') }}</p>
          <div class="flex flex-wrap gap-2">
            <UiBtn
              v-for="hm in timesOf(`${d.date}|${person.id}`, person.times)"
              :key="hm"
              class="font-medium tabular-nums text-ink-900"
              :size="app ? 'lg' : 'sm'"
              data-cy="help-slot"
              @click="emit('go', { type: 'slot', date: d.date, time: hm, practitionerId: person.id, typeId: p.slots.typeId, clinicId: p.slots.clinicId })"
            >{{ clock(hm) }}</UiBtn>
            <UiBtn v-if="timesOf(`${d.date}|${person.id}`, person.times).length < person.times.length" variant="ghost" :size="app ? 'lg' : 'sm'" @click="opened = new Set([...opened, `${d.date}|${person.id}`])">{{ t(`+${person.times.length - SHOWN} more`, `+${person.times.length - SHOWN} más`) }}</UiBtn>
          </div>
        </div>
      </section>
      <p>{{ t('Press a time and I’ll open the visit already filled in.', 'Pulsa una hora y te abro la cita ya rellena.') }}</p>
    </template>

    <p v-if="p.outro"><HelpText :text="p.outro" /></p>
    <p v-if="onlyOnWeb" class="text-ink-muted">{{ t('This is done in QuiroFlow on a computer.', 'Esto se hace en QuiroFlow desde el ordenador.') }}</p>

    <div v-if="p.outcome === 'denied' && p.canDo?.length" class="flex flex-wrap items-center gap-2">
      <template v-for="x in p.canDo.slice(0, 2)" :key="x.id">
        <UiBtn v-if="!p.asked?.includes(x.id)" :variant="x.id === p.canDo[0]!.id ? 'primary' : 'secondary'" :size="size" :loading="asking === x.id" :disabled="!!asking" data-cy="help-ask-colleague" @click="askFor(x.id)">{{ t(`Ask ${firstName(x.name)}`, `Pedírselo a ${firstName(x.name)}`) }}</UiBtn>
      </template>
      <p v-if="asked.length" class="w-full" role="status" data-cy="help-asked">{{ t(`Asked ${asked.join(', ')}. It is in their tasks.`, `Pedido a ${asked.join(', ')}. Le aparece en sus tareas.`) }}</p>
    </div>
    <div v-if="offersTeam">
      <UiBtn variant="primary" :size="size" data-cy="help-pass" @click="help.passToTeam(message.id)">{{ t('Pass it to the team', 'Pasar al equipo') }}</UiBtn>
    </div>
    <div v-if="canGo || message.source" class="flex flex-wrap items-center gap-[18px]">
      <UiBtn v-if="canGo" variant="primary" :size="size" data-cy="help-go" @click="go">{{ t('Take me there', 'Llévame allí') }}</UiBtn>
      <a v-if="message.source" :href="message.source" target="_blank" rel="noopener" class="text-ink-900 underline-offset-[3px] hover:underline" data-cy="help-article">{{ t('Read the article', 'Leer el artículo') }}</a>
    </div>

    <div v-if="rated" class="-ml-1.5 flex gap-0.5">
      <UiIconBtn :label="t('This helped', 'Me ha servido')" :size="app ? 'lg' : 'sm'" :active="message.feedback === 'up'" :aria-pressed="message.feedback === 'up'" data-cy="help-up" @click="help.rate(message, 'up')"><HelpIcon name="thumb" :size="16" /></UiIconBtn>
      <UiIconBtn :label="t('This did not help', 'No me ha servido')" :size="app ? 'lg' : 'sm'" :active="message.feedback === 'down'" :aria-pressed="message.feedback === 'down'" data-cy="help-down" @click="help.rate(message, 'down')"><HelpIcon name="thumb" :size="16" class="rotate-180" /></UiIconBtn>
    </div>
    <div v-if="last && p.followUps?.length">
      <HelpRow v-for="f in p.followUps" :key="f" :app="app" :label="f" data-cy="help-follow-up" @click="help.ask(f)" />
    </div>
  </div>
</template>

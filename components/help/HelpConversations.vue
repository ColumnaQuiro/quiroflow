<script setup lang="ts">
import type { HelpListRow } from '../../composables/useHelp'

// "Conversaciones": one's own by day, then the clinic's threads with the
// QuiroFlow team that a colleague opened.
defineProps<{ app?: boolean }>()
const help = useHelp()
const { own, clinic, listFailed } = help
const { preference: lang } = useLang()
const t = useT()

const groups = computed(() => {
  const rows = own.value ?? []
  const at = (from: number, to: number) => rows.filter((r) => { const n = helpDaysAgo(r.at); return n >= from && n <= to })
  const list = [
    { key: 'today', label: t('Today', 'Hoy'), rows: at(-1, 0), time: true },
    { key: 'yesterday', label: t('Yesterday', 'Ayer'), rows: at(1, 1), time: true },
    { key: 'before', label: t('Earlier', 'Antes'), rows: at(2, 100_000), time: false },
    { key: 'clinic', label: t('Your clinic with the QuiroFlow team', 'Tu clínica con el equipo de QuiroFlow'), rows: clinic.value, time: false },
  ]
  return list.filter((g) => g.rows.length)
})
const answered = () => t('The QuiroFlow team has answered', 'Ha respondido el equipo de QuiroFlow')
const sub = (g: { key: string }, r: HelpListRow) => (g.key === 'clinic' ? (r.by ?? null) : r.answered ? answered() : null)
</script>

<template>
  <div>
    <div v-if="!own && !listFailed" class="space-y-3 pt-2" aria-busy="true"><UiSkeleton v-for="i in 4" :key="i" class="h-10 rounded-ctl" /></div>
    <p v-else-if="listFailed && !own" class="text-[14px] text-ink-700" role="alert">
      {{ t('Your conversations could not be loaded.', 'No se han podido cargar tus conversaciones.') }}
      <UiBtn variant="link" tone="inherit" @click="help.loadList()">{{ t('Try again', 'Reintentar') }}</UiBtn>
    </p>
    <p v-else-if="!groups.length" class="text-[14px] text-ink-muted">{{ t('No conversations yet.', 'Todavía no hay conversaciones.') }}</p>
    <section v-for="(g, i) in groups" :key="g.key" :class="i ? 'mt-[26px]' : ''">
      <h3 class="mb-1 text-[13px] text-ink-muted">{{ g.label }}</h3>
      <HelpRow
        v-for="r in g.rows"
        :key="r.id ?? r.threadId"
        :app="app"
        :label="r.title"
        :sub="sub(g, r)"
        :unread="r.unread"
        :meta="g.time ? helpClock(r.at, lang) : helpDay(r.at, lang)"
        data-cy="help-conversation"
        @click="help.openConversation(r)"
      />
    </section>
  </div>
</template>

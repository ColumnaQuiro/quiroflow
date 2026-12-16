<script setup lang="ts">
import { formatTime } from '~/utils/billing'
import type { ThreadKey } from '~/utils/teamMessages'

// Team: messages between the people who work here -- the whole team in one
// thread, and one thread with each colleague. Reached from the Inbox's
// "Patients | Team" switch, and from the sidebar for everyone, because the
// people who most need it (practitioners asking the desk for the next
// patient) are the ones whose role has no Inbox. Open to every team member
// for the same reason; what each person can read is RLS's
// (20261020074859_team_messages.sql).
const t = useT()
const { formatShortDate } = useDates()
const route = useRoute()
const router = useRouter()
const chat = useTeamChat()
const { members, me, unread } = chat

const selected = ref<ThreadKey | null>(typeof route.query.thread === 'string' ? route.query.thread : null)
watch(
  () => route.query.thread,
  (q) => {
    if (typeof q === 'string') selected.value = q
  },
)

const colleagues = computed(() => members.value.filter((m) => m.id !== me.value))

interface ThreadRow {
  key: ThreadKey
  name: string
  last: string | null
  lastAt: string | null
  unread: number
}
const threads = computed<ThreadRow[]>(() => {
  const rows: ThreadRow[] = [{ key: 'team', name: t('Whole team', 'Todo el equipo'), last: null, lastAt: null, unread: unread.value.team ?? 0 }]
  for (const c of colleagues.value) rows.push({ key: c.id, name: c.full_name, last: null, lastAt: null, unread: unread.value[c.id] ?? 0 })
  for (const r of rows) {
    const lastMsg = chat.thread(r.key).at(-1)
    r.last = lastMsg ? `${lastMsg.sender_id === me.value ? `${t('You', 'Tú')}: ` : r.key === 'team' ? `${chat.memberName(lastMsg.sender_id).split(' ')[0]}: ` : ''}${lastMsg.body}` : null
    r.lastAt = lastMsg?.created_at ?? null
  }
  // The team thread first, then whoever wrote last, then everyone else by name.
  const [team, ...rest] = rows
  rest.sort((a, b) => (b.lastAt ?? '').localeCompare(a.lastAt ?? '') || a.name.localeCompare(b.name, 'es'))
  return [team!, ...rest]
})

const current = computed(() => (selected.value ? chat.thread(selected.value) : []))
const currentName = computed(() => threads.value.find((r) => r.key === selected.value)?.name ?? '')

function open(key: ThreadKey) {
  selected.value = key
  router.replace({ query: { ...route.query, thread: key } })
}

const scroller = ref<HTMLElement | null>(null)
watch(
  () => [selected.value, current.value.length],
  async () => {
    if (!selected.value) return
    await nextTick()
    if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
    chat.markRead(selected.value)
  },
  { immediate: true },
)

const draft = ref('')
const sending = ref(false)
const sendError = ref('')
async function send() {
  const text = draft.value.trim()
  if (!text || !selected.value || sending.value) return
  sending.value = true
  sendError.value = ''
  try {
    await chat.send(selected.value, text)
    draft.value = ''
  } catch (e: any) {
    sendError.value = e?.data?.statusMessage ?? t('Could not send. Try again.', 'No se pudo enviar. Inténtalo de nuevo.')
  } finally {
    sending.value = false
  }
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    send()
  }
}

// Two letters, as the Inbox draws a person (pages/inbox.vue avatarInitials).
function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase()
}

function when(iso: string) {
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString() ? formatTime(iso) : `${formatShortDate(iso)} ${formatTime(iso)}`
}

onMounted(() => {
  chat.start()
  if (!chat.loaded.value) chat.load()
})
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Team chat', 'Chat de equipo')">
      <InboxTeamSwitch current="team" />
    </UiPageHeader>
    <div class="flex flex-1 overflow-hidden">
      <div class="w-full flex-col border-r border-line bg-surface md:flex md:w-[300px] md:shrink-0" :class="selected ? 'hidden md:flex' : 'flex'" data-cy="team-threads">
        <!-- Until the first load answers there is only "Whole team" to list,
        and a colleague's thread would appear a moment later under it. -->
        <div v-if="!chat.loaded.value" class="flex-1 py-1" aria-busy="true" :aria-label="t('Loading conversations', 'Cargando conversaciones')">
          <div v-for="i in 3" :key="i" class="flex items-center gap-3 px-3.5 py-2.5">
            <UiSkeleton class="h-10 w-10 shrink-0 rounded-full" />
            <div class="min-w-0 flex-1 space-y-1.5">
              <UiSkeleton class="h-3.5 w-28 rounded-ctlSm" />
              <UiSkeleton class="h-3 w-44 rounded-ctlSm" />
            </div>
          </div>
        </div>
        <ul v-else class="flex-1 overflow-y-auto py-1">
          <li v-for="r in threads" :key="r.key">
            <button
              type="button"
              class="flex w-full items-center gap-3 px-3.5 py-2.5 text-left"
              :class="selected === r.key ? 'bg-brand-tint' : 'hover:bg-surface-subtle'"
              :aria-current="selected === r.key ? 'true' : undefined"
              :data-cy="`team-thread-${r.key === 'team' ? 'team' : 'member'}`"
              :data-key="r.key"
              @click="open(r.key)"
            >
              <!-- The Inbox's avatar: indigo wash for the whole team, as it is
              for a linked patient, and grey initials for one person. The
              border keeps it visible on the selected row's own wash. -->
              <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-[13px] font-semibold" :class="r.key === 'team' ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-transparent bg-chip-bg text-ink-700'">
                <svg v-if="r.key === 'team'" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.25" /><path d="M3 19.5c.6-3.2 3-5 6-5s5.4 1.8 6 5" /><path d="M15.5 4.9a3.25 3.25 0 0 1 0 6.2M17.5 14.8c1.9.6 3.1 2.2 3.5 4.7" /></svg>
                <template v-else>{{ initials(r.name) }}</template>
              </span>
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="flex items-center justify-between gap-2">
                  <span class="truncate text-[14px]" :class="r.unread ? 'font-semibold text-ink-900' : 'font-semibold text-ink-700'">{{ r.name }}</span>
                  <span v-if="r.lastAt" class="shrink-0 tabular-nums text-[11px] text-ink-faint">{{ when(r.lastAt) }}</span>
                </span>
                <span class="flex items-center justify-between gap-2">
                  <span class="truncate text-[12.5px] text-ink-muted">{{ r.last ?? (r.key === 'team' ? t('Everyone who works here', 'Todas las personas de la clínica') : t('No messages yet', 'Sin mensajes todavía')) }}</span>
                  <span v-if="r.unread" class="shrink-0 rounded-pill bg-brand px-1.5 py-px tabular-nums text-[11px] font-normal text-brand-on" :aria-label="t(`${r.unread} unread`, `${r.unread} sin leer`)" data-cy="team-thread-unread">{{ r.unread }}</span>
                </span>
              </span>
            </button>
          </li>
        </ul>
      </div>

      <div v-if="selected" class="flex min-w-0 flex-1 flex-col bg-surface-page" data-cy="team-thread">
        <div class="flex min-h-16 shrink-0 items-center gap-2 border-b border-line bg-surface px-3 py-2.5 sm:px-4">
          <button type="button" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle touch:h-11 touch:w-11 md:hidden" :aria-label="t('Back to conversations', 'Volver a conversaciones')" @click="selected = null">
            <svg width="8" height="13" viewBox="0 0 8 13" fill="none" aria-hidden="true"><path d="M7 1L1 6.5L7 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>
          <template v-if="!currentName">
            <UiSkeleton class="h-10 w-10 shrink-0 rounded-full" />
            <UiSkeleton class="h-4 w-32 rounded-ctlSm" />
          </template>
          <template v-else>
          <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-[13px] font-semibold" :class="selected === 'team' ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-transparent bg-chip-bg text-ink-700'" aria-hidden="true">
            <svg v-if="selected === 'team'" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.25" /><path d="M3 19.5c.6-3.2 3-5 6-5s5.4 1.8 6 5" /><path d="M15.5 4.9a3.25 3.25 0 0 1 0 6.2M17.5 14.8c1.9.6 3.1 2.2 3.5 4.7" /></svg>
            <template v-else>{{ initials(currentName) }}</template>
          </span>
          <h2 class="min-w-0 truncate text-[16px] font-semibold tracking-tightTitle text-ink-900">{{ currentName }}</h2>
          </template>
        </div>
        <div ref="scroller" class="flex-1 overflow-y-auto px-4 py-3">
          <div v-if="!chat.loaded.value" class="flex flex-col gap-3" aria-busy="true">
            <UiSkeleton class="h-14 w-3/5 rounded-card" />
            <UiSkeleton class="ml-auto h-10 w-2/5 rounded-card" />
          </div>
          <!-- An empty thread is the start of one, not a load that failed. -->
          <UiEmptyState
            v-else-if="current.length === 0"
            :title="selected === 'team' ? t('Nothing said to the team yet', 'Aún no hay mensajes al equipo') : t(`No messages with ${currentName} yet`, `Aún no hay mensajes con ${currentName}`)"
            :description="selected === 'team' ? t('Say something to the whole team.', 'Escribe algo a todo el equipo.') : t(`Start a conversation with ${currentName}.`, `Empieza una conversación con ${currentName}.`)"
            class="!px-0 !py-6"
            data-cy="team-thread-empty"
          >
            <template #icon>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z" /></svg>
            </template>
          </UiEmptyState>
          <div v-for="m in current" :key="m.id" class="mb-2 flex" :class="m.sender_id === me ? 'justify-end' : 'justify-start'" data-cy="team-message">
            <div
              class="min-w-0 max-w-[75%] rounded-card px-3 py-2 shadow-card [overflow-wrap:anywhere]"
              :class="m.kind === 'alert' ? 'border border-danger-border bg-danger-bg text-danger-text' : m.sender_id === me ? 'bg-brand text-brand-on' : 'border border-line bg-surface text-ink-900'"
            >
              <p v-if="m.sender_id !== me && selected === 'team'" class="mb-0.5 text-[11px] font-normal" :class="m.kind === 'alert' ? '' : 'text-brand-text'">{{ chat.memberName(m.sender_id) }}</p>
              <p v-if="m.kind === 'alert'" class="text-[11px] font-medium uppercase tracking-[.07em]">{{ t('Help needed', 'Piden ayuda') }}</p>
              <p class="whitespace-pre-wrap text-[14px] leading-snug">{{ m.body }}</p>
              <p class="mt-0.5 text-right tabular-nums text-[11px] opacity-75">
                {{ when(m.created_at) }}
                <template v-if="m.kind === 'alert' && m.acknowledged_at"> · {{ t(`${chat.memberName(m.acknowledged_by)} answered`, `${chat.memberName(m.acknowledged_by)} respondió`) }}</template>
              </p>
            </div>
          </div>
        </div>
        <p v-if="sendError" class="border-t border-danger-border bg-danger-bg px-3 py-2 text-[12.5px] text-danger-text" role="alert">{{ sendError }}</p>
        <form class="flex shrink-0 items-end gap-2 border-t border-line bg-surface p-3" @submit.prevent="send">
          <textarea
            v-model="draft"
            rows="1"
            maxlength="2000"
            data-cy="team-composer"
            :aria-label="selected === 'team' ? t('Message the whole team', 'Mensaje a todo el equipo') : t(`Message ${currentName}`, `Mensaje a ${currentName}`)"
            :placeholder="selected === 'team' ? t('Message the whole team…', 'Mensaje a todo el equipo…') : t(`Message ${currentName}…`, `Mensaje a ${currentName}…`)"
            class="max-h-40 min-h-9 min-w-0 flex-1 resize-none rounded-ctl border border-line-control bg-surface px-3 py-[7px] text-[14px] text-ink-900 placeholder:text-ink-faint2 focus:border-brand focus:outline-none touch:min-h-11 touch:py-[10px]"
            @keydown="onKey"
          />
          <UiBtn type="submit" variant="primary" data-cy="team-send" :disabled="sending || !draft.trim()">
            {{ t('Send', 'Enviar') }}
          </UiBtn>
        </form>
      </div>
      <div v-else class="hidden flex-1 items-center justify-center text-[13px] text-ink-faint md:flex">
        {{ t('Pick a conversation', 'Elige una conversación') }}
      </div>
    </div>
  </div>
</template>

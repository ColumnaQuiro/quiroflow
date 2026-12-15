<script setup lang="ts">
import type { Tables } from '~/types/database.types'

// Settings > Saved Replies: answers the team inserts in the Inbox
// (InboxSavedRepliesList, in the message bar's + menu) instead of retyping them. Shared by everyone.
//
// The list and the editor sit side by side, where the list used to turn
// into the editor and back. A reply saves itself a moment after typing
// stops («lujo y simplicidad», canvas 3), and opening another one saves the
// one being edited first, so moving between them never loses a change.

type SavedReply = Tables<'saved_replies'>

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const replies = ref<SavedReply[]>([])
const loading = ref(true)
const activeId = ref<string | null>(null)
const title = ref('')
const body = ref('')
const saving = ref(false)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')
const query = ref('')

const active = computed(() => replies.value.find((r) => r.id === activeId.value) ?? null)
const dirty = computed(() => !!active.value && (title.value !== active.value.title || body.value !== active.value.body))

const shown = computed(() => {
  const q = query.value.trim().toLowerCase()
  return q ? replies.value.filter((r) => r.title.toLowerCase().includes(q) || r.body.toLowerCase().includes(q)) : replies.value
})

async function load() {
  const { data } = await supabase.from('saved_replies').select('*').order('title')
  replies.value = data ?? []
  loading.value = false
  if (!activeId.value && replies.value[0]) openReply(replies.value[0])
}
onMounted(load)

function show(r: SavedReply) {
  activeId.value = r.id
  title.value = r.title
  body.value = r.body
}

// A failed save keeps the reply open with its edits rather than switching
// away and dropping them. A click while a save is in flight waits for it
// instead of being dropped: dropping "New reply" left the open reply in the
// editor, and what was typed next went into it.
async function openReply(r: SavedReply) {
  if (inFlight && !(await inFlight)) return
  if (r.id === activeId.value) return
  if (dirty.value && !(await save())) return
  show(r)
}

// A second click while the first is still creating made a second
// "Untitled reply".
const creating = ref(false)
async function newReply() {
  if (creating.value) return
  creating.value = true
  if ((inFlight && !(await inFlight)) || (dirty.value && !(await save()))) {
    creating.value = false
    return
  }
  const { data, error } = await supabase
    .from('saved_replies')
    .insert({
      account_id: store.accountId!,
      title: t('Untitled reply', 'Respuesta sin título'),
      body: '',
      created_by: store.teamMember?.id ?? null,
      updated_by: store.teamMember?.id ?? null,
    })
    .select('*')
    .single()
  creating.value = false
  if (error || !data) {
    showToast(error?.message ?? t('Could not create the reply.', 'No se pudo crear la respuesta.'), 'error')
    return
  }
  replies.value = [...replies.value, data].sort((a, b) => a.title.localeCompare(b.title))
  query.value = ''
  show(data)
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="reply-title"]')?.select())
}

// Saves itself a moment after typing stops.
let typingTimer: ReturnType<typeof setTimeout> | undefined
watch([title, body], () => {
  clearTimeout(typingTimer)
  if (!dirty.value) return
  typingTimer = setTimeout(() => {
    if (dirty.value && !saving.value) save()
  }, 800)
})
onBeforeUnmount(() => {
  clearTimeout(typingTimer)
  if (dirty.value && !saving.value) save()
})

// The save in flight, so a click that arrives meanwhile can wait for it.
let inFlight: Promise<boolean> | null = null
function save(): Promise<boolean> {
  if (inFlight) return inFlight
  inFlight = saveNow().finally(() => {
    inFlight = null
  })
  return inFlight
}

async function saveNow(): Promise<boolean> {
  const r = active.value
  if (!r) return false
  clearTimeout(typingTimer)
  saving.value = true
  saveState.value = 'saving'
  const values = { title: title.value.trim() || t('Untitled reply', 'Respuesta sin título'), body: body.value, updated_by: store.teamMember?.id ?? null }
  const { data, error } = await supabase.from('saved_replies').update(values).eq('id', r.id).select('*').single()
  saving.value = false
  if (error || !data) {
    saveState.value = 'error'
    showToast(error?.message ?? t('Could not save.', 'No se pudo guardar.'), 'error')
    return false
  }
  replies.value = replies.value.map((x) => (x.id === r.id ? data : x)).sort((a, b) => a.title.localeCompare(b.title))
  // Only the blank-title fallback is taken back from the row; anything typed
  // while the request was out stays in the box, and stays unsaved.
  if (activeId.value === r.id && !title.value.trim()) title.value = data.title
  saveState.value = 'saved'
  // Typed while the request was out: that goes with the next one.
  if (dirty.value) typingTimer = setTimeout(() => save(), 800)
  return true
}

// Asked in an in-app dialog rather than confirm().
const deleting = ref<SavedReply | null>(null)
async function confirmDelete() {
  const r = deleting.value
  if (!r) return
  const { error } = await supabase.from('saved_replies').delete().eq('id', r.id)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  deleting.value = null
  replies.value = replies.value.filter((x) => x.id !== r.id)
  if (activeId.value === r.id) {
    activeId.value = null
    if (replies.value[0]) show(replies.value[0])
  }
}

const inputClass = 'h-9 touch:h-11 w-full rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 placeholder:text-ink-faint2 focus:border-ink-500 focus:outline-none'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Saved Replies', 'Respuestas guardadas')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[940px] flex-1 flex-col gap-6" data-cy="replies-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex flex-wrap items-start justify-between gap-4">
            <div class="flex flex-col gap-1.5">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Saved Replies', 'Respuestas guardadas') }}</h2>
              <p class="text-[13px] leading-snug text-ink-500">
                {{ t('Answers the team inserts in the Inbox instead of retyping them: hours, prices, how to find you. Shared by everyone.', 'Respuestas que el equipo inserta en la Bandeja en lugar de reescribirlas: horarios, precios, cómo llegar. Compartidas por todos.') }}
              </p>
            </div>
            <UiBtn variant="primary" data-cy="reply-new" :disabled="creating" @click="newReply">{{ t('New reply', 'Nueva respuesta') }}</UiBtn>
          </header>

          <section class="flex min-h-[520px] flex-col border-t border-line-row md:flex-row">
            <!-- The list -->
            <div class="flex w-full shrink-0 flex-col border-line-row max-md:border-b md:w-[320px] md:border-r">
              <div class="py-3.5 pr-3.5">
                <label class="flex h-9 touch:h-11 items-center gap-2 rounded-ctl border border-line-control px-3 text-ink-muted focus-within:border-ink-500">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
                  <input v-model="query" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" :placeholder="t(`Search ${replies.length} replies`, `Buscar en ${replies.length} respuestas`)" :aria-label="t('Search replies', 'Buscar respuestas')" class="min-w-0 flex-1 border-0 bg-transparent text-[14px] text-ink-900 outline-none" />
                </label>
              </div>
              <template v-if="loading">
                <div v-for="i in 4" :key="i" class="flex flex-col gap-2 border-t border-line-row px-3.5 py-3">
                  <UiSkeleton class="h-3.5 w-32 rounded-ctlSm" />
                  <UiSkeleton class="h-3 w-48 rounded-ctlSm" />
                </div>
              </template>
              <p v-else-if="replies.length === 0" class="border-t border-line-row px-3.5 py-6 text-center text-[13.5px] text-ink-muted">{{ t('No saved replies yet.', 'Aún no hay respuestas guardadas.') }}</p>
              <p v-else-if="shown.length === 0" class="border-t border-line-row px-3.5 py-6 text-center text-[13.5px] text-ink-muted">{{ t('No reply matches.', 'Ninguna respuesta coincide.') }}</p>
              <ul v-else>
                <li v-for="r in shown" :key="r.id">
                  <button
                    type="button"
                    data-cy="reply-row"
                    :aria-current="r.id === activeId ? 'true' : undefined"
                    class="flex w-full flex-col gap-0.5 border-t border-line-row py-2.5 pl-1 pr-3.5 text-left hover:bg-surface-subtle"
                    :class="r.id === activeId ? 'bg-surface-subtle' : ''"
                    @click="openReply(r)"
                  >
                    <strong class="truncate text-[14px] text-ink-900">{{ r.id === activeId ? title || t('Untitled reply', 'Respuesta sin título') : r.title }}</strong>
                    <span class="truncate text-[12.5px] text-ink-muted">{{ (r.id === activeId ? body : r.body) || t('Empty', 'Vacía') }}</span>
                  </button>
                </li>
              </ul>
            </div>

            <!-- The editor -->
            <div v-if="active" class="flex min-w-0 flex-1 flex-col gap-3.5 py-3.5 md:pl-6" data-cy="reply-editor">
              <div class="flex items-end gap-2">
                <label class="flex flex-1 flex-col gap-1.5 text-[13px] text-ink-500">
                  {{ t('Name', 'Nombre') }}
                  <input v-model="title" type="text" data-cy="reply-title" :placeholder="t('Untitled reply', 'Respuesta sin título')" :class="inputClass" @blur="dirty && save()" />
                </label>
                <button type="button" :class="iconBtn" :title="t('Delete', 'Eliminar')" :aria-label="t('Delete', 'Eliminar')" data-cy="reply-delete" @click="deleting = active">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12M9 7V4h6v3" /></svg>
                </button>
              </div>
              <label class="flex flex-col gap-1.5 text-[13px] text-ink-500">
                {{ t('Message', 'Mensaje') }}
                <textarea
                  v-model="body"
                  rows="7"
                  data-cy="reply-body"
                  :placeholder="t('What should this reply say?', '¿Qué debería decir esta respuesta?')"
                  class="resize-y rounded-ctl border border-line-control bg-surface px-3 py-2 text-[14px] leading-relaxed text-ink-900 placeholder:text-ink-faint2 focus:border-ink-500 focus:outline-none"
                  @blur="dirty && save()"
                />
              </label>
              <div v-if="body.trim()" class="flex flex-col gap-2">
                <span class="text-[13px] text-ink-500">{{ t('How it looks in the Inbox', 'Así se ve en la Bandeja') }}</span>
                <div class="flex justify-end rounded-ctl bg-surface-page p-4">
                  <p class="max-w-[380px] whitespace-pre-line rounded-[12px_12px_4px_12px] bg-brand px-3 py-2.5 text-[13.5px] leading-snug text-brand-on">{{ body }}</p>
                </div>
              </div>
            </div>
            <div v-else-if="!loading" class="flex flex-1 items-center justify-center p-8 text-center text-[14px] text-ink-muted">
              {{ t('Create a reply to start.', 'Crea una respuesta para empezar.') }}
            </div>
          </section>
        </div>
      </div>
    </div>

    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :title="t(`Delete “${deleting.title}”?`, `¿Eliminar «${deleting.title}»?`)"
      :confirm-label="t('Delete reply', 'Eliminar respuesta')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">{{ t('It disappears from the Inbox for the whole team. Messages already sent with it are not affected.', 'Desaparece de la Bandeja para todo el equipo. Los mensajes ya enviados con ella no cambian.') }}</p>
    </UiConfirmDialog>
    <SettingsSaveState :state="saveState" />
  </div>
</template>

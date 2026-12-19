<script setup lang="ts">
import { PHRASE_SECTIONS, type NotePhrase, type PhraseSection } from '~/utils/notePhrases'

// Settings > Quick text: the clinic's short sentences for visit notes
// (note_phrases, utils/notePhrases.ts). Each has a name -- what its button
// says, and what follows "/" in a note -- the sentence, the box it goes to
// when tapped with no cursor in the note, and the visit types whose notes
// show it as a button (none: every type). Saves as it changes, like Note
// templates beside it.

const supabase = useSupabaseClient()
const typeDir = useAppointmentTypeDirectory()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const phrases = ref<NotePhrase[]>([])
const appointmentTypes = ref<{ id: string; name: string }[]>([])
const loading = ref(true)

async function load() {
  loading.value = true
  const [rows, types] = await Promise.all([
    supabase.from('note_phrases').select('id, name, body, section, appointment_type_ids').order('name'),
    typeDir.read('active'),
  ])
  phrases.value = ((rows.data ?? []) as { id: string; name: string; body: string; section: string | null; appointment_type_ids: string[] | null }[]).map((p) => ({
    ...p,
    section: (p.section as PhraseSection | null) ?? null,
    appointment_type_ids: p.appointment_type_ids ?? [],
  }))
  appointmentTypes.value = types.data ?? []
  loading.value = false
}
onMounted(load)

const sectionName = (s: PhraseSection | null) =>
  s === 'Subjective' ? t('Subjective', 'Subjetivo') : s === 'Objective' ? t('Objective', 'Objetivo') : s === 'Action' ? t('Action', 'Acción') : s === 'Plan' ? t('Plan', 'Plan') : t('First box', 'Primer apartado')
function typeNames(p: NotePhrase) {
  const names = p.appointment_type_ids.map((id) => appointmentTypes.value.find((x) => x.id === id)?.name).filter(Boolean)
  return names.length ? names.join(', ') : t('Every visit type', 'Todos los tipos de cita')
}

// ---- the editor. A new phrase is written once it has a name and a
// sentence («Crear frase»), then saved as it changes.
const active = ref<NotePhrase | null>(null)
const name = ref('')
const body = ref('')
const section = ref<PhraseSection | null>(null)
const typeIds = ref<string[]>([])
const creating = ref(false)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

function open(p: NotePhrase) {
  active.value = p
  name.value = p.name
  body.value = p.body
  section.value = p.section
  typeIds.value = [...p.appointment_type_ids]
  saveState.value = 'idle'
}
function newPhrase() {
  open({ id: '', name: '', body: '', section: null, appointment_type_ids: [] })
}
async function backToList() {
  await flush()
  active.value = null
  await load()
}
function toggleType(id: string) {
  typeIds.value = typeIds.value.includes(id) ? typeIds.value.filter((x) => x !== id) : [...typeIds.value, id]
}
const row = () => ({ name: name.value.trim(), body: body.value.trim(), section: section.value, appointment_type_ids: typeIds.value })
const notSaved = () => t("Not saved: your role can't change quick text.", 'No se ha guardado: tu rol no puede cambiar las frases rápidas.')

async function create() {
  if (!store.accountId || !active.value || active.value.id) return
  if (!name.value.trim() || !body.value.trim()) {
    showToast(t('Give the phrase a name and a sentence.', 'Ponle a la frase un nombre y un texto.'), 'error')
    return
  }
  creating.value = true
  const { data, error } = await supabase.from('note_phrases').insert({ ...row(), account_id: store.accountId, created_by: store.teamMember?.id ?? null }).select('id')
  creating.value = false
  if (error || !data?.length) {
    showToast(error?.message ?? notSaved(), 'error', 6000)
    return
  }
  invalidateNotePhrases()
  active.value = { ...active.value, id: data[0]!.id }
  saveState.value = 'saved'
}

let timer: ReturnType<typeof setTimeout> | null = null
let pending = false
async function save() {
  timer = null
  const p = active.value
  if (!p?.id || !name.value.trim() || !body.value.trim()) return
  pending = false
  saveState.value = 'saving'
  // Read back: a write RLS refuses changes no row and reports no error.
  const { data, error } = await supabase.from('note_phrases').update(row()).eq('id', p.id).select('id')
  if (error || !data?.length) {
    saveState.value = 'error'
    showToast(error?.message ?? notSaved(), 'error', 6000)
    return
  }
  invalidateNotePhrases()
  saveState.value = 'saved'
}
async function flush() {
  if (timer) clearTimeout(timer)
  if (pending || timer) await save()
}
watch([name, body, section, typeIds], () => {
  if (!active.value?.id) return
  pending = true
  if (timer) clearTimeout(timer)
  timer = setTimeout(save, 700)
}, { deep: true })
onBeforeUnmount(() => {
  if (timer) save()
})

const deleting = ref<NotePhrase | null>(null)
async function confirmDelete() {
  const p = deleting.value
  if (!p) return
  deleting.value = null
  const { data, error } = await supabase.from('note_phrases').delete().eq('id', p.id).select('id')
  if (error || !data?.length) {
    showToast(error?.message ?? t("Not deleted: your role can't change quick text.", 'No se ha eliminado: tu rol no puede cambiar las frases rápidas.'), 'error', 6000)
    return
  }
  invalidateNotePhrases()
  phrases.value = phrases.value.filter((x) => x.id !== p.id)
  if (active.value?.id === p.id) active.value = null
}

const input = 'h-9 touch:h-11 min-w-0 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
const fieldRow = 'flex min-h-[52px] flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line-row py-2 text-[14.5px]'
const fieldLabel = 'flex min-w-0 flex-1 items-center gap-1 text-ink-900'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Quick text', 'Frases rápidas')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[920px] flex-1 flex-col" data-cy="note-phrases-settings" :data-ready="loading ? undefined : 'true'">
          <!-- The list -->
          <template v-if="!active">
            <header class="flex items-center gap-3">
              <div class="flex flex-1 items-center gap-1">
                <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Quick text', 'Frases rápidas') }}</h2>
                <UiHelpIcon
                  :text="
                    t(
                      'Short sentences your team adds to a visit note with one tap, from the buttons above the note, or by typing / and the name in any box of it. A note keeps the words: editing or deleting a phrase never changes a note already written.',
                      'Frases cortas que tu equipo añade a la nota de la visita con un toque, desde los botones sobre la nota, o escribiendo / y el nombre en cualquier apartado. La nota guarda el texto: editar o eliminar una frase no cambia ninguna nota ya escrita.',
                    )
                  "
                />
              </div>
              <UiBtn variant="primary" data-cy="note-phrase-new" @click="newPhrase">{{ t('New phrase', 'Nueva frase') }}</UiBtn>
            </header>
            <section aria-labelledby="h-note-phrases" class="mt-6">
              <h3 id="h-note-phrases" class="sr-only">{{ t('Phrases', 'Frases') }}</h3>
              <template v-if="loading">
                <div v-for="i in 3" :key="i" class="flex min-h-[60px] items-center border-t border-line-row" aria-hidden="true"><UiSkeleton class="h-4 w-48 rounded-ctlSm" /></div>
              </template>
              <p v-else-if="phrases.length === 0" class="border-t border-line-row py-4 text-[13.5px] text-ink-muted">
                {{ t('No phrases yet.', 'Todavía no hay frases.') }}
              </p>
              <div v-for="p in phrases" :key="p.id" data-cy="note-phrase-row" class="flex min-h-[60px] items-center gap-3 border-t border-line-row py-2">
                <button type="button" class="flex min-w-0 flex-1 items-baseline gap-4 text-left" data-cy="note-phrase-open" @click="open(p)">
                  <span class="w-24 shrink-0 truncate text-[14px] font-semibold text-ink-900" data-cy="note-phrase-name">{{ p.name }}</span>
                  <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span class="truncate text-[14px] text-ink-800">{{ p.body }}</span>
                    <span class="truncate text-[12.5px] text-ink-muted">{{ sectionName(p.section) }} · {{ typeNames(p) }}</span>
                  </span>
                </button>
                <span class="flex shrink-0">
                  <button type="button" :class="iconBtn" :aria-label="t(`Edit ${p.name}`, `Editar ${p.name}`)" :title="t('Edit', 'Editar')" data-cy="note-phrase-edit" @click="open(p)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>
                  </button>
                  <button type="button" :class="iconBtn" :aria-label="t(`Delete ${p.name}`, `Eliminar ${p.name}`)" :title="t('Delete', 'Eliminar')" data-cy="note-phrase-delete" @click="deleting = p">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                  </button>
                </span>
              </div>
              <div class="border-t border-line-row" />
            </section>
          </template>

          <!-- The editor -->
          <section v-else data-cy="note-phrase-editor">
            <div class="flex items-center gap-3">
              <button type="button" class="inline-flex h-9 items-center gap-1.5 rounded-ctl px-2 text-[13.5px] text-ink-500 hover:bg-surface-subtle touch:h-11" data-cy="note-phrase-back" @click="backToList">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
                {{ t('Quick text', 'Frases rápidas') }}
              </button>
              <span class="flex-1" />
              <UiBtn v-if="!active.id" variant="primary" :disabled="creating" data-cy="note-phrase-save" @click="create">{{ creating ? t('Creating…', 'Creando…') : t('Create phrase', 'Crear frase') }}</UiBtn>
            </div>
            <div :class="fieldRow" class="mt-4">
              <label for="note-phrase-name" :class="fieldLabel">
                {{ t('Name', 'Nombre') }}
                <UiHelpIcon :text="t('What its button says, and what you type after / to find it.', 'Lo que dice su botón, y lo que escribes después de / para encontrarla.')" />
              </label>
              <input id="note-phrase-name" v-model="name" type="text" maxlength="40" placeholder="EXAM" :class="[input, 'w-[220px]']" data-cy="note-phrase-name-input" />
            </div>
            <div class="flex flex-col gap-2 border-t border-line-row py-3 text-[14.5px]">
              <label for="note-phrase-body" class="text-ink-900">{{ t('Sentence', 'Texto') }}</label>
              <textarea
                id="note-phrase-body"
                v-model="body"
                rows="3"
                maxlength="4000"
                :placeholder="t('The patient came in for an initial exam…', 'El paciente viene a su primera exploración…')"
                class="w-full rounded-ctl border border-line-control bg-surface px-3 py-2 text-[14px] leading-[1.5] text-ink-900 focus:border-ink-500 focus:outline-none"
                data-cy="note-phrase-body-input"
              ></textarea>
            </div>
            <div :class="fieldRow">
              <label for="note-phrase-section" :class="fieldLabel">
                {{ t('Goes in', 'Va en') }}
                <UiHelpIcon :text="t('Where a tapped phrase goes when nobody has clicked in the note yet. Once the cursor is in a box, it goes there.', 'Dónde va la frase al pulsarla si aún no se ha hecho clic en la nota. Si el cursor ya está en un apartado, va ahí.')" />
              </label>
              <select id="note-phrase-section" v-model="section" :class="[input, 'w-[220px]']" data-cy="note-phrase-section">
                <option :value="null">{{ sectionName(null) }}</option>
                <option v-for="s in PHRASE_SECTIONS" :key="s" :value="s">{{ sectionName(s) }}</option>
              </select>
            </div>
            <div :class="fieldRow">
              <span :class="fieldLabel">
                {{ t('Button on', 'Botón en') }}
                <UiHelpIcon :text="t('The visit types whose notes show this phrase as a button. With none chosen, every visit shows it. Typing / finds it on any visit.', 'Los tipos de cita cuya nota muestra esta frase como botón. Sin ninguno elegido, la muestran todas. Escribiendo / se encuentra en cualquier visita.')" />
              </span>
              <span class="flex max-w-[460px] flex-wrap justify-end gap-1.5">
                <button
                  v-for="type in appointmentTypes"
                  :key="type.id"
                  type="button"
                  :aria-pressed="typeIds.includes(type.id)"
                  class="inline-flex h-7 items-center rounded-full border px-3 text-[13px] touch:h-10"
                  :class="typeIds.includes(type.id) ? 'border-ink-900 bg-ink-900 text-surface' : 'border-line bg-surface text-ink-700 hover:border-line-controlHover'"
                  data-cy="note-phrase-type"
                  @click="toggleType(type.id)"
                >
                  {{ type.name }}
                </button>
                <span v-if="!appointmentTypes.length" class="text-[13px] text-ink-muted">{{ t('No appointment types yet.', 'Aún no hay tipos de cita.') }}</span>
              </span>
            </div>
          </section>
        </div>
      </div>
    </div>

    <SettingsSaveState v-if="active?.id" :state="saveState" />

    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :title="t(`Delete “${deleting.name}”?`, `¿Eliminar «${deleting.name}»?`)"
      :confirm-label="t('Delete phrase', 'Eliminar frase')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">
        {{ t('Notes already written with it stay as they are.', 'Las notas ya escritas con ella se quedan como están.') }}
      </p>
    </UiConfirmDialog>
  </div>
</template>

import type { AutoSaveOutcome } from '~/composables/useAutoSave'
import type { ReceptionistConfig } from '~/composables/useGrowthReceptionist'
import { cleanSheet, sheetHasBlank, type KnowledgeSheet } from '~/utils/receptionistKnowledge'

// The draft behind "Lo que sabe" (ReceptionistKnowledgeSheet), saved on its
// own (useAutoSave) a moment after the typing stops, when a field is left and
// on the way out. It used to wait for a Save button: a clinic wrote several
// sections, changed tab, and lost all of it.
//
// One thing still waits for the button: what the interview read off the
// clinic's website (`initialDraft`). Nobody has read it yet, and once saved
// the receptionist repeats it to patients.

function clone(sheet: KnowledgeSheet): KnowledgeSheet {
  return JSON.parse(JSON.stringify(sheet))
}
/** The sheet as it would be stored, to compare two of them. */
function keyOf(sheet: KnowledgeSheet): string {
  return JSON.stringify(cleanSheet(sheet))
}

export function useKnowledgeSheetDraft(opts: {
  config: () => ReceptionistConfig
  initialDraft: () => KnowledgeSheet | null | undefined
  save: (sheet: KnowledgeSheet) => Promise<AutoSaveOutcome>
  reload: () => Promise<boolean>
  onSaved: () => void
}) {
  const t = useT()
  const initial = opts.initialDraft()
  const draft = ref<KnowledgeSheet>(clone(initial ?? opts.config().knowledgeSheet))

  // What is stored, kept here rather than read from the config each time: on
  // the way out (another tab of the page, another page) the config prop stops
  // updating, and a draft compared with it would look unsaved for ever.
  const stored = ref(keyOf(opts.config().knowledgeSheet))
  const dirty = computed(() => keyOf(draft.value) !== stored.value)
  const needsReview = ref(Boolean(initial) && dirty.value)
  const touched = ref(false)

  // The stored sheet changes under the page when a suggestion is applied; a
  // draft nobody has touched follows it. This screen's own save coming back
  // is not such a change: the person may have typed on since.
  let sent = ''
  watch(() => keyOf(opts.config().knowledgeSheet), (now) => {
    const before = stored.value
    stored.value = now
    if (now !== sent && keyOf(draft.value) === before) draft.value = clone(opts.config().knowledgeSheet)
  })

  async function persist(): Promise<AutoSaveOutcome> {
    const sheet = cleanSheet(draft.value)
    const key = JSON.stringify(sheet)
    sent = key
    const outcome = await opts.save(sheet)
    if (outcome.ok) {
      stored.value = key
      touched.value = true
      needsReview.value = false
      opts.onSaved()
    }
    return outcome
  }

  const hold = () => (sheetHasBlank(draft.value) ? t('Not saved: fill in every ___ first', 'Sin guardar: rellena antes cada ___') : null)

  const autosave = useAutoSave({
    source: draft,
    ready: () => !needsReview.value,
    dirty: () => dirty.value,
    hold,
    save: persist,
    delay: () => 1500,
  })

  /** The button: what the interview found, or a sheet still read from old cards. */
  function confirm() {
    return autosave.run(async () => {
      const reason = hold()
      return reason ? { ok: false, state: 'held', message: reason } : persist()
    })
  }

  // After a conflict: take what is stored now, or write this over it.
  async function loadLatest() {
    if (!(await opts.reload())) return
    await nextTick()
    draft.value = clone(opts.config().knowledgeSheet)
    stored.value = keyOf(opts.config().knowledgeSheet)
    autosave.resolve()
  }
  async function keepMine() {
    if (!(await opts.reload())) return
    await nextTick()
    autosave.resolve()
    await autosave.flush()
  }

  /** Write what is pending now, if it may be written. */
  async function flush() {
    if (dirty.value && !needsReview.value) await autosave.flush()
  }

  return { draft, dirty, needsReview, touched, state: autosave.state, message: autosave.message, acting: autosave.acting, flush, retry: autosave.flush, confirm, loadLatest, keepMine }
}

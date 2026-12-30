import { patientReplyDraftStore } from '../utils/inboxAiState'

type OpenPatient = {
  /** The open patient, while a drafted reply could be sent to them; else null. */
  patientId: () => string | null
  /** Read again when this changes: a message arrived, the list says there is one. */
  changed: () => unknown
}

// The reply the receptionist has ready for the open patient: written without
// being asked (receptionist-draft-cron, inbox_reply_drafts) or just asked for
// from the + menu. It waits in the message box itself (useInboxDraftBox).
// A lead's lives on the lead, and comes with its thread.
//
// The web Inbox's and the staff app's alike.
export function useInboxSavedDraft(opts: OpenPatient) {
  const supabase = useSupabaseClient()
  const store = (id: string) => patientReplyDraftStore(supabase, id)
  const read = ref<{ patientId: string; body: string | null } | null>(null)

  // Drafts asked for or thrown away here. A read already on its way then does
  // not know of it: opening a conversation reads twice, and the second one
  // used to take a draft just asked for back out of the box.
  let changes = 0
  // The one asked for here, and the conversation as it was then. It is stored
  // nowhere, so a read finding none says nothing about it: every refresh of
  // the open thread used to take it back out of the box. It goes when there
  // is something new to answer, or when it is sent or thrown away.
  let asked: { patientId: string; when: unknown } | null = null
  function set(patientId: string, body: string | null) {
    changes++
    asked = body ? { patientId, when: opts.changed() } : null
    read.value = { patientId, body }
  }

  watch(
    () => [opts.patientId(), opts.changed()] as const,
    async ([id]) => {
      if (!id) return
      const before = changes
      const body = await store(id).load().catch(() => null)
      if (changes !== before && read.value?.patientId === id) return
      if (opts.patientId() !== id) return
      const found = body && body !== '-' ? body : null
      if (!found && asked?.patientId === id && asked.when === opts.changed() && read.value?.patientId === id) return
      asked = null
      read.value = { patientId: id, body: found }
    },
    { immediate: true },
  )
  /** Null for none; undefined while it is not known yet. */
  const body = computed<string | null | undefined>(() => {
    const id = opts.patientId()
    if (!id) return null
    return read.value?.patientId === id ? read.value.body : undefined
  })
  /** Whether one was waiting for this patient, even if it can no longer be sent. */
  const waitingFor = (id: string) => read.value?.patientId === id && !!read.value.body

  /** Sent, answered some other way, or thrown away: never shown again. */
  async function dismiss(id: string) {
    if (read.value?.patientId === id || opts.patientId() === id) set(id, null)
    await store(id).dismiss().catch(() => {})
  }
  return { body, set, waitingFor, dismiss }
}

export function useInboxPatientDraft(opts: OpenPatient) {
  const t = useT()
  const { body, set, dismiss } = useInboxSavedDraft(opts)
  const drafting = ref(false)

  /** Asks for one. Null when it came (and `body` holds it), or the sentence saying why not. */
  async function ask(): Promise<string | null> {
    const id = opts.patientId()
    if (!id || drafting.value) return null
    drafting.value = true
    try {
      const r = await useStaffFetch<{ available: boolean; draft: string; refused?: boolean }>(`/api/inbox/patients/${id}/draft-reply`, { method: 'POST' })
      if (opts.patientId() !== id) return null
      if (!r.available) return t("Reply drafts aren't available right now. Reply yourself.", 'Los borradores de respuesta no están disponibles ahora mismo. Responde tú.')
      if (r.refused || !r.draft) return t("The receptionist didn't write a draft for this message. Reply yourself.", 'La recepcionista no ha redactado nada para este mensaje. Responde tú.')
      set(id, r.draft)
      return null
    } catch (e) {
      const msg = (e as { data?: { statusMessage?: string } })?.data?.statusMessage ?? ''
      if (/nothing new/i.test(msg)) return t('Nothing new from them to reply to.', 'No hay nada nuevo suyo que responder.')
      if (/Growth/i.test(msg)) return t('Reply drafts are part of Growth.', 'Los borradores de respuesta son parte de Growth.')
      return t("Couldn't draft a reply. Try again.", 'No se ha podido redactar una respuesta. Inténtalo de nuevo.')
    } finally {
      drafting.value = false
    }
  }

  return { body, drafting, ask, dismiss }
}

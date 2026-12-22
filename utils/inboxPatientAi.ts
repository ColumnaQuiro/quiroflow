// The AI receptionist on the Inbox's patient conversations, web and app
// alike: who has each one (handling, needs a person, paused), which have a
// draft waiting, and who took each paused one -- plus "Tomar el control"
// itself.
//
// A plain module (no Nuxt auto-imports): the app imports it by path.
//
// The click changes the banner at once, and the pause it is writing is laid
// over every read until it lands (withPendingPauses). Before, nothing moved
// until a re-read came back, and a refresh already on its way when someone
// clicked could put the old state back -- "Tomar el control" looked as if it
// had done nothing although it was saved.
import { ref } from 'vue'
import { fetchPatientAiDetails, setPatientAiPaused, withPendingPauses, type InboxAiState, type PatientAiDetails } from './inboxAiState'

export function usePatientAiStates(supabase: any, opts: {
  /** The receptionist is part of this clinic's plan. */
  enabled: () => boolean
  /** The patients whose conversations are on screen. */
  ids: () => string[]
  /** Who is clicking, for the banner before the save answers. */
  myName: () => string | null
}) {
  const states = ref<Record<string, InboxAiState>>({})
  const drafts = ref<Set<string>>(new Set())
  const pausedBy = ref<Record<string, string | null>>({})
  const writes = new Map<string, boolean>()
  let token = 0

  function show(details: PatientAiDetails) {
    const shown = withPendingPauses(details, writes, opts.myName())
    states.value = shown.states
    drafts.value = shown.drafts
    pausedBy.value = shown.pausedBy
  }

  /** Reads them again; an answer overtaken by a newer read is dropped. */
  async function load() {
    const ids = opts.ids()
    const mine = ++token
    const details = opts.enabled() && ids.length ? await fetchPatientAiDetails(supabase, ids) : { states: {}, drafts: new Set<string>(), pausedBy: {} }
    if (mine !== token) return
    show(details)
  }

  /**
   * Takes a patient's conversation off the receptionist, or hands it back,
   * in `teamMemberId`'s name. Shown at once; returns the error (and the
   * screen goes back to what is saved), or null.
   */
  async function setPaused(accountId: string, patientId: string, paused: boolean, teamMemberId: string | null): Promise<string | null> {
    writes.set(patientId, paused)
    show({ states: states.value, drafts: drafts.value, pausedBy: pausedBy.value })
    const error = await setPatientAiPaused(supabase, accountId, patientId, paused, teamMemberId)
    writes.delete(patientId)
    void load()
    return error
  }

  return { states, drafts, pausedBy, load, setPaused }
}

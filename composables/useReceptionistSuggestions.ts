import type { ReceptionistConfig } from '~/composables/useGrowthReceptionist'
import type { DismissReason, PendingReceptionistSuggestion, ReceptionistSuggestionsResponse, SuggestionEdit } from '~/utils/receptionistSuggestions'

// Growth > AI receptionist: the "Mejoras sugeridas" waiting for the clinic
// (server/api/growth/receptionist/suggestions). Approving one changes the
// cards on the server and hands back the saved settings, which replace the
// page's copy -- so the card list below shows the new lines at once and the
// next save carries the right updatedAt.

/** One decided in this visit to the page: the row that says so, with Deshacer for a dismissal. */
export interface DecidedSuggestion {
  suggestion: PendingReceptionistSuggestion
  outcome: 'applied' | 'dismissed'
}

function serverReason(e: unknown): string | null {
  const err = e as { data?: { statusMessage?: string }; statusMessage?: string } | null
  return err?.data?.statusMessage ?? err?.statusMessage ?? null
}

function statusOf(e: unknown): number | null {
  const err = e as { statusCode?: number; status?: number } | null
  return err?.statusCode ?? err?.status ?? null
}

export function useReceptionistSuggestions(config: Ref<ReceptionistConfig | null>) {
  const t = useT()
  const { showToast } = useToast()
  const pending = ref<PendingReceptionistSuggestion[]>([])
  const decided = ref<DecidedSuggestion[]>([])
  const month = ref({ applied: 0, dismissed: 0 })
  const ranAt = ref<string | null>(null)
  const canRefresh = ref(false)
  const loaded = ref(false)
  /** The suggestion being sent, or 'refresh'. */
  const busy = ref<string | null>(null)

  async function load() {
    try {
      const data = await useStaffFetch<ReceptionistSuggestionsResponse>('/api/growth/receptionist/suggestions')
      pending.value = data.pending
      month.value = data.month
      ranAt.value = data.ranAt
      canRefresh.value = data.canRefresh
    } catch {
      // Not included, no permission, or offline: the section stays empty
      // and the rest of the page works as before.
      pending.value = []
    } finally {
      loaded.value = true
    }
  }

  function settle(s: PendingReceptionistSuggestion, outcome: DecidedSuggestion['outcome']) {
    pending.value = pending.value.filter((p) => p.id !== s.id)
    decided.value = [...decided.value.filter((d) => d.suggestion.id !== s.id), { suggestion: s, outcome }]
    month.value = { ...month.value, [outcome]: month.value[outcome] + 1 }
  }

  async function apply(s: PendingReceptionistSuggestion, edit?: SuggestionEdit): Promise<boolean> {
    busy.value = s.id
    try {
      const data = await useStaffFetch<{ config: ReceptionistConfig }>(`/api/growth/receptionist/suggestions/${s.id}/apply`, { method: 'POST', body: edit ?? {} })
      config.value = data.config
      settle(edit?.lines ? { ...s, addLines: edit.lines, title: edit.title ?? s.title } : s, 'applied')
      return true
    } catch (e) {
      const reason = serverReason(e)
      const messages: Record<string, string> = {
        card_gone: t('That card is no longer there. Edit the suggestion to add it as a card of its own.', 'Esa tarjeta ya no existe. Edita la sugerencia para añadirla como tarjeta nueva.'),
        line_gone: t('That line has changed on the card since. Edit the card below, or dismiss this.', 'Esa línea ha cambiado en la tarjeta desde entonces. Edita la tarjeta abajo o descarta esta sugerencia.'),
        empty: t('Write at least one line.', 'Escribe al menos una línea.'),
        settings_changed: t('Someone changed these settings just now. Reload the page and try again.', 'Alguien acaba de cambiar estos ajustes. Recarga la página y vuelve a intentarlo.'),
        already_decided: t('Someone already decided this one.', 'Alguien ya ha decidido esta sugerencia.'),
      }
      showToast((reason && messages[reason]) || withServerDetail(t('Could not save.', 'No se ha podido guardar.'), e, t('Details:', 'Detalle:')), 'error')
      if (reason === 'already_decided') await load()
      return false
    } finally {
      busy.value = null
    }
  }

  async function dismiss(s: PendingReceptionistSuggestion, reason: DismissReason): Promise<boolean> {
    busy.value = s.id
    try {
      await useStaffFetch(`/api/growth/receptionist/suggestions/${s.id}/dismiss`, { method: 'POST', body: { reason } })
      settle(s, 'dismissed')
      return true
    } catch (e) {
      showToast(withServerDetail(t('Could not dismiss it.', 'No se ha podido descartar.'), e, t('Details:', 'Detalle:')), 'error')
      return false
    } finally {
      busy.value = null
    }
  }

  async function restore(s: PendingReceptionistSuggestion) {
    busy.value = s.id
    try {
      await useStaffFetch(`/api/growth/receptionist/suggestions/${s.id}/restore`, { method: 'POST' })
      decided.value = decided.value.filter((d) => d.suggestion.id !== s.id)
      month.value = { ...month.value, dismissed: Math.max(0, month.value.dismissed - 1) }
      pending.value = [s, ...pending.value]
    } catch (e) {
      showToast(withServerDetail(t('Could not undo it.', 'No se ha podido deshacer.'), e, t('Details:', 'Detalle:')), 'error')
    } finally {
      busy.value = null
    }
  }

  async function refresh() {
    busy.value = 'refresh'
    try {
      const run = await useStaffFetch<{ available: boolean; episodes: number; suggested: number }>('/api/growth/receptionist/suggestions/refresh', { method: 'POST' })
      await load()
      if (!run.available) showToast(t('Not available here.', 'No disponible aquí.'), 'error')
      else if (run.suggested === 1) showToast(t('1 new suggestion.', '1 sugerencia nueva.'))
      else if (run.suggested) showToast(t(`${run.suggested} new suggestions.`, `${run.suggested} sugerencias nuevas.`))
      else showToast(t('Nothing new to suggest this week.', 'Nada nuevo que sugerir esta semana.'))
    } catch (e) {
      showToast(
        statusOf(e) === 429
          ? t('It looked recently. Try again in an hour.', 'Ya se ha revisado hace poco. Prueba dentro de una hora.')
          : withServerDetail(t('Could not look for suggestions.', 'No se han podido buscar sugerencias.'), e, t('Details:', 'Detalle:')),
        'error',
      )
    } finally {
      busy.value = null
    }
  }

  return { pending, decided, month, ranAt, canRefresh, loaded, busy, load, apply, dismiss, restore, refresh }
}

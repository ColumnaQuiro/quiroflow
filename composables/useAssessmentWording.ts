import type { Ref } from 'vue'
import type { PostureView } from '../utils/posture'
import { postureMissing } from '../utils/posture'

/** How the posture and squat assessments of one patient are named on screen: by the day they were taken. */
export function useAssessmentWording(list: Ref<{ id: string; taken_at: string }[]>) {
  const t = useT()
  const locale = () => regionalLocale(t('en-GB', 'es-ES'))
  const day = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })
  const shortDay = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })
  const num = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString(t('en-GB', 'es-ES'), { maximumFractionDigits: 2 }))
  /** The day, and the time as well when two were taken on the same one. */
  const takenOn = (a: { id: string; taken_at: string }) =>
    list.value.some((x) => x.id !== a.id && day(x.taken_at) === day(a.taken_at)) ? `${day(a.taken_at)}, ${new Date(a.taken_at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}` : day(a.taken_at)
  /** Which plane an assessment lacks: it can be a single photo (postureMissing). */
  const viewsNote = (a: { views: Partial<Record<PostureView, unknown>> }) => {
    const m = postureMissing(a.views as Parameters<typeof postureMissing>[0])
    if (m.includes('frontal')) return t('side only', 'solo de lado')
    if (m.includes('side')) return t('no side photo', 'sin foto de lado')
    return !a.views.front && a.views.back ? t('from the back, no front', 'de espalda, sin frente') : null
  }
  return { day, shortDay, num, takenOn, viewsNote }
}

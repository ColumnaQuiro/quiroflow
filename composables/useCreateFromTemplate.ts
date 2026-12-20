import { instantiateTemplate, type AutomationTemplate } from '~/utils/automationTemplates'
import { serverMessage } from '~/utils/serverMessage'

/**
 * Creates an automation from a template, PAUSED, with the clinic's name and
 * address written in, and resolves its id. Shared by the templates gallery and
 * the empty list's «Usar»: these reach real patients, so nothing created here
 * starts sending until someone reads it and switches it on.
 */
export function useCreateFromTemplate() {
  const t = useT()
  const { preference } = useLang()
  const store = useAccountStore()
  const creating = ref<string | null>(null)
  const error = ref('')

  async function create(tpl: AutomationTemplate): Promise<string | null> {
    if (creating.value) return null
    creating.value = tpl.key
    error.value = ''
    try {
      const clinic = store.clinics[0] ? { name: store.clinics[0].name, address: store.clinics[0].address } : null
      const { rule, steps } = instantiateTemplate(tpl, preference.value === 'es' ? 'es' : 'en', clinic)
      const res = await useStaffFetch<{ id: string }>('/api/automations', { method: 'POST', body: { rule, steps, enabled: false } })
      return res.id
    } catch (e) {
      error.value = serverMessage(e) ?? t('Could not create it.', 'No se ha podido crear.')
      return null
    } finally {
      creating.value = null
    }
  }

  return { create, creating, error }
}

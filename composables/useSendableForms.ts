import { ref } from 'vue'

/**
 * The clinic's own forms, for a menu that chooses one to send. Originals
 * only: a legacy translation row is sent through its original, in the
 * patient's language.
 *
 * `failed` is not `loaded` with nothing in it: a list that could not be read
 * must not be shown as "this clinic has no forms yet".
 */
export function useSendableForms() {
  const supabase = useSupabaseClient()
  const forms = ref<{ id: string; title: string }[]>([])
  const loaded = ref(false)
  const failed = ref(false)

  async function load() {
    failed.value = false
    const { data, error } = await supabase.from('doc_templates').select('id, title').is('translation_of', null).order('title')
    if (error) {
      failed.value = true
      return
    }
    forms.value = data ?? []
    loaded.value = true
  }

  return { forms, loaded, failed, load }
}

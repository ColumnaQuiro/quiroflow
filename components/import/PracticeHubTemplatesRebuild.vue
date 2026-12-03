<script setup lang="ts">
import type { PracticeHubWebStatus } from '~/composables/usePracticeHubWeb'

// Rebuilds the form templates the Form responses step left behind, from
// PracticeHub's form editor. Those templates were guessed from one patient's
// answers; the editor has each form exactly, so the server rebuilds them with
// a real signature block, the drawable image with its picture, every option.
// Practitioner forms become note templates (Settings > Note templates).
//
// It reads PracticeHub's WEBSITE, not its API, so it runs on the saved
// website sign-in (ImportPracticeHubWebSignIn), and goes wherever that
// sign-in is shown: Signed forms, Treatment notes, Form responses. A few
// forms per call; `after` is where the last call stopped.
const props = defineProps<{
  /** A sign-in action is in flight. */
  busy: boolean
}>()
const status = defineModel<PracticeHubWebStatus>('status', { required: true })
const error = defineModel<string>('error', { default: '' })

const t = useT()

interface TemplateSync {
  total: number
  next: number | null
  updated: number
  created: number
  skipped: number
  failed: string[]
  /** Practitioner forms, which become note templates (Settings > Note templates). */
  noteTemplates?: number
}
const templatesBusy = ref(false)
const templatesDone = ref<{ updated: number; created: number; noteTemplates: number; failed: string[] } | null>(null)

async function rebuildTemplates() {
  templatesBusy.value = true
  templatesDone.value = null
  error.value = ''
  const sum = { updated: 0, created: 0, noteTemplates: 0, failed: [] as string[] }
  try {
    for (let after: number | null = 0; after !== null; ) {
      const answer: PracticeHubWebStatus & { templates: TemplateSync | null } = await useStaffFetch<PracticeHubWebStatus & { templates: TemplateSync | null }>('/api/import/practicehub-web', { method: 'POST', body: { op: 'templates', after } })
      status.value = answer
      // PracticeHub asked for a code instead: the sign-in's prompt takes over.
      if (!answer.templates) return
      sum.updated += answer.templates.updated
      sum.created += answer.templates.created
      sum.noteTemplates += answer.templates.noteTemplates ?? 0
      sum.failed.push(...answer.templates.failed)
      after = answer.templates.next
    }
    templatesDone.value = sum
  } catch (e: any) {
    error.value = e?.data?.statusMessage ?? e?.statusMessage ?? e?.message ?? String(e)
  } finally {
    templatesBusy.value = false
  }
}
</script>

<template>
  <div class="rounded-card border border-line bg-surface p-4" data-cy="ph-templates">
    <p class="text-[13px] font-normal text-ink-900">{{ t('Form and note templates', 'Plantillas de formulario y de nota') }}</p>
    <p class="mt-1 text-[12.5px] text-ink-700">
      {{ t('Rebuilds the templates imported from PracticeHub exactly as its form editor has them: a signature where the form had one, the image to draw on, every option of every question and what was required. Practitioner forms become note templates. It replaces the questions of those templates, so changes made to them in QuiroFlow since are lost. Forms patients already filled in are not touched.', 'Rehace las plantillas importadas de PracticeHub tal como están en su editor de formularios: una firma donde el formulario la tenía, la imagen para dibujar, todas las opciones de cada pregunta y lo que era obligatorio. Los formularios de profesional pasan a ser plantillas de nota. Sustituye las preguntas de esas plantillas, así que se pierden los cambios hechos en QuiroFlow desde entonces. Los formularios que los pacientes ya rellenaron no se tocan.') }}
    </p>
    <div class="mt-3 flex flex-wrap items-center gap-3">
      <UiBtn variant="secondary" :disabled="props.busy || templatesBusy || Boolean(status.code)" data-cy="ph-templates-sync" @click="rebuildTemplates">
        {{ templatesBusy ? t('Rebuilding…', 'Rehaciendo…') : t('Rebuild templates from PracticeHub', 'Rehacer plantillas desde PracticeHub') }}
      </UiBtn>
      <p v-if="templatesDone" class="text-[12.5px] text-ink-700" data-cy="ph-templates-done">
        {{ t(`Templates rebuilt: ${templatesDone.updated}. New: ${templatesDone.created}.`, `Plantillas rehechas: ${templatesDone.updated}. Nuevas: ${templatesDone.created}.`) }}
        <span v-if="templatesDone.noteTemplates" data-cy="ph-note-templates-done">
          {{
            t(
              `${templatesDone.noteTemplates} of the new ones are practitioner forms: they are in Settings › Note templates. Run “Sync everything” again and the notes written on them are read section by section.`,
              `${templatesDone.noteTemplates} de las nuevas son formularios de profesional: están en Ajustes › Plantillas de nota. Vuelve a lanzar «Sincronizar todo» y las notas escritas con ellos se leerán por secciones.`,
            )
          }}
        </span>
      </p>
    </div>
    <p v-if="templatesDone && templatesDone.failed.length > 0" class="mt-2 text-[12.5px] text-warning-text">
      {{ t(`Could not be rebuilt: ${templatesDone.failed.join(', ')}. Try again.`, `No se pudieron rehacer: ${templatesDone.failed.join(', ')}. Inténtalo de nuevo.`) }}
    </p>
  </div>
</template>

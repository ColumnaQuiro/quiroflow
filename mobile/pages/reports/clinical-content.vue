<script setup lang="ts">
// Documentos y lecturas, on the phone: the web's
// pages/reports/clinical-content.vue -- how far each form and each reading has
// reached. Head counts, one pair per form: a clinic's forms sent run to the
// thousands and a select of them would hit the row cap.
definePageMeta({ layout: 'practitioner' })

interface DocLine { id: string; title: string; sent: number; done: number }
interface ReadingLine { id: string; title: string; sent: number }

const PATH = '/reports/clinical-content'
const supabase = useSupabaseClient()
const t = useT()
const { canOpen, context } = useReportAccess()
const loading = ref(true)
const failed = ref(false)
const docs = ref<DocLine[]>([])
const readings = ref<ReadingLine[]>([])

// A count that could not be read is a failed report, not a zero.
async function countOf(q: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> {
  const { count, error } = await q
  if (error) throw error
  return count ?? 0
}
async function load() {
  loading.value = true
  failed.value = false
  try {
    const [tpls, arts] = await Promise.all([
      supabase.from('doc_templates').select('id, title').is('translation_of', null).order('title'),
      supabase.from('learn_articles').select('id, title').is('archived_at', null).order('title'),
    ])
    if (tpls.error || arts.error) throw tpls.error ?? arts.error
    const forms = () => supabase.from('patient_docs').select('id', { count: 'exact', head: true })
    const [d, r] = await Promise.all([
      Promise.all(
        (tpls.data ?? []).map(async (tpl) => {
          const [sent, done] = await Promise.all([countOf(forms().eq('template_id', tpl.id)), countOf(forms().eq('template_id', tpl.id).not('completed_at', 'is', null))])
          return { id: tpl.id, title: tpl.title, sent, done }
        }),
      ),
      Promise.all((arts.data ?? []).map(async (a) => ({ id: a.id, title: a.title, sent: await countOf(supabase.from('learn_sends').select('id', { count: 'exact', head: true }).eq('article_id', a.id)) }))),
    ])
    docs.value = d
    readings.value = r
  } catch {
    failed.value = true
  }
  loading.value = false
}
watch(() => !!context.value && canOpen(PATH), (ok) => { if (ok) load() }, { immediate: true })

function docLabel(d: DocLine) {
  if (d.sent === 0) return t('Not sent yet', 'Aún sin enviar')
  return t(`${d.sent} sent · ${d.done} completed`, `${d.sent} enviados · ${d.done} completados`)
}
function readingLabel(r: ReadingLine) {
  if (r.sent === 0) return t('Not sent yet', 'Aún sin enviar')
  return r.sent === 1 ? t('sent once', 'enviada 1 vez') : t(`sent ${r.sent} times`, `enviada ${r.sent} veces`)
}
</script>

<template>
  <ReportScreen :title="t('Documents and readings', 'Documentos y lecturas')" :path="PATH" :description="t('How many patients each form and each reading reached', 'A cuántos pacientes ha llegado cada formulario y cada lectura')">
    <p v-if="failed" class="rounded-card border border-danger-border bg-danger-bg px-3.5 py-3 text-[13.5px] text-danger-text" role="alert">
      {{ t('Could not load the report.', 'No se ha podido cargar el informe.') }}
      <button type="button" class="ml-1 font-normal underline" @click="load">{{ t('Try again', 'Reintentar') }}</button>
    </p>
    <template v-if="!failed">
      <ReportsModule :title="t('Documents', 'Documentos')" :loading="loading" skeleton="list" :rows="4">
        <p v-if="!docs.length" class="py-4 text-center text-[13.5px] text-ink-faint">{{ t('No document templates yet.', 'Aún no hay plantillas de documento.') }}</p>
        <ul v-else class="mt-1" data-cy="report-docs">
          <ReportRow v-for="d in docs" :key="d.id" :title="d.title" :subtitle="docLabel(d)" />
        </ul>
      </ReportsModule>
      <ReportsModule :title="t('Readings', 'Lecturas')" :loading="loading" skeleton="list" :rows="4">
        <p v-if="!readings.length" class="py-4 text-center text-[13.5px] text-ink-faint">{{ t('No readings yet.', 'Aún no hay lecturas.') }}</p>
        <ul v-else class="mt-1" data-cy="report-readings">
          <ReportRow v-for="r in readings" :key="r.id" :title="r.title" :subtitle="readingLabel(r)" />
        </ul>
      </ReportsModule>
    </template>
  </ReportScreen>
</template>

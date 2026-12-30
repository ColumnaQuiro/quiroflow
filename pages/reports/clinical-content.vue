<script setup lang="ts">
// Documents and readings (canvas «Ajustes 8», 13 Dec 2026): how far each
// form and each reading has reached. These counts used to sit on Settings ›
// Documents («1 enviados · 1 completados») and on each reading («enviada N
// veces»); Settings is where things are set up, so they moved here.
//
// Head counts, one pair per form: a clinic's forms sent run to the thousands
// and a select of them would hit the row cap. Clinic-wide, like the other
// counts of things sent (CLINIC_WIDE_REPORTS).
const supabase = useSupabaseClient()
const t = useT()

interface DocLine { id: string; title: string; sent: number; done: number }
interface ReadingLine { id: string; title: string; sent: number }

const loading = ref(true)
const failed = ref(false)
const docs = ref<DocLine[]>([])
const readings = ref<ReadingLine[]>([])

async function load() {
  loading.value = true
  failed.value = false
  const [tpls, arts] = await Promise.all([
    supabase.from('doc_templates').select('id, title').is('translation_of', null).order('title'),
    supabase.from('learn_articles').select('id, title').is('archived_at', null).order('title'),
  ])
  if (tpls.error || arts.error) {
    failed.value = true
    loading.value = false
    return
  }
  const docCounts = await Promise.all(
    (tpls.data ?? []).map((tpl) =>
      Promise.all([
        supabase.from('patient_docs').select('id', { count: 'exact', head: true }).eq('template_id', tpl.id),
        supabase.from('patient_docs').select('id', { count: 'exact', head: true }).eq('template_id', tpl.id).not('completed_at', 'is', null),
      ]),
    ),
  )
  // A count that could not be read is not zero.
  if (docCounts.some((c) => c.some((r) => r.error))) {
    failed.value = true
    loading.value = false
    return
  }
  docs.value = (tpls.data ?? []).map((tpl, i) => ({ id: tpl.id, title: tpl.title, sent: docCounts[i]![0].count ?? 0, done: docCounts[i]![1].count ?? 0 }))
  const readingCounts = await Promise.all((arts.data ?? []).map((a) => supabase.from('learn_sends').select('id', { count: 'exact', head: true }).eq('article_id', a.id)))
  if (readingCounts.some((r) => r.error)) {
    failed.value = true
    loading.value = false
    return
  }
  readings.value = (arts.data ?? []).map((a, i) => ({ id: a.id, title: a.title, sent: readingCounts[i]!.count ?? 0 }))
  loading.value = false
}
onMounted(load)

function docLabel(d: DocLine) {
  if (d.sent === 0) return t('Not sent yet', 'Aún sin enviar')
  return t(`${d.sent} sent · ${d.done} completed`, `${d.sent} enviados · ${d.done} completados`)
}
function readingLabel(r: ReadingLine) {
  if (r.sent === 0) return t('Not sent yet', 'Aún sin enviar')
  return r.sent === 1 ? t('sent once', 'enviada 1 vez') : t(`sent ${r.sent} times`, `enviada ${r.sent} veces`)
}

const th = 'px-3 py-2 text-left text-[13px] font-normal text-ink-500'
const td = 'px-3 py-2.5 text-[13.5px] text-ink-700 tabular-nums'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Documents and readings', 'Documentos y lecturas')">
      <ReportsBackLink />
    </UiPageHeader>

    <div class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8" data-cy="clinical-content-report" :data-ready="loading ? undefined : 'true'">
      <p v-if="failed" role="alert" class="text-[13.5px] text-danger-text">
        {{ t('The report could not be loaded.', 'No se ha podido cargar el informe.') }}
        <UiBtn variant="link" tone="inherit" class="ml-2" @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
      </p>

      <section aria-labelledby="h-report-docs" class="max-w-[760px]">
        <h2 id="h-report-docs" class="text-[15px] font-medium text-ink-900">{{ t('Documents', 'Documentos') }}</h2>
        <div v-if="loading" class="mt-2 flex flex-col gap-3" aria-hidden="true"><UiSkeleton v-for="i in 3" :key="i" class="h-4 w-64 rounded-ctlSm" /></div>
        <p v-else-if="!docs.length" class="mt-2 text-[13px] text-ink-muted">{{ t('No document templates yet.', 'Aún no hay plantillas de documento.') }}</p>
        <table v-else class="mt-2 w-full">
          <thead class="border-b border-line">
            <tr>
              <th :class="th">{{ t('Name', 'Nombre') }}</th>
              <th :class="th" class="text-right">{{ t('Sent · completed', 'Enviados · completados') }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-line-divider">
            <tr v-for="d in docs" :key="d.id" data-cy="report-doc-row">
              <td :class="td" class="text-ink-900">{{ d.title }}</td>
              <td :class="td" class="text-right" data-cy="doc-counts">{{ docLabel(d) }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section aria-labelledby="h-report-readings" class="mt-10 max-w-[760px]">
        <h2 id="h-report-readings" class="text-[15px] font-medium text-ink-900">{{ t('Readings', 'Lecturas') }}</h2>
        <div v-if="loading" class="mt-2 flex flex-col gap-3" aria-hidden="true"><UiSkeleton v-for="i in 3" :key="i" class="h-4 w-64 rounded-ctlSm" /></div>
        <p v-else-if="!readings.length" class="mt-2 text-[13px] text-ink-muted">{{ t('No readings yet.', 'Aún no hay lecturas.') }}</p>
        <table v-else class="mt-2 w-full">
          <thead class="border-b border-line">
            <tr>
              <th :class="th">{{ t('Name', 'Nombre') }}</th>
              <th :class="th" class="text-right">{{ t('Sent', 'Enviadas') }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-line-divider">
            <tr v-for="r in readings" :key="r.id" data-cy="report-reading-row">
              <td :class="td" class="text-ink-900">{{ r.title }}</td>
              <td :class="td" class="text-right" data-cy="reading-counts">{{ readingLabel(r) }}</td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>
  </div>
</template>

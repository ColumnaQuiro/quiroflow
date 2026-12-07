<script setup lang="ts">
import { newBlockId, normaliseBlocks, reportLibrary } from '~/utils/reportBlocks'
import { METRIC_BY_KEY } from '~/utils/reportMetrics'

// The ··· beside a report's PDF icon: «Añadir a una página de informes».
// It puts this report's sections -- the same ones a report page offers under
// Add a block › From reports (reportLibrary) -- at the end of a page the
// person picks, skipping any already there. Only drawn for a report that has
// sections in the library.
const props = defineProps<{ report: string }>()

const t = useT()
const supabase = useSupabaseClient()
const toast = useToast()
const router = useRouter()
const store = useAccountStore()
const { reportsPractitionerId } = useOwnScope()

const sections = computed(() => {
  const group = reportLibrary(t).find((g) => g.report === props.report)
  // Someone pinned to their own figures is not offered the clinic-wide
  // ones, as on the page itself (AddBlockPanel).
  return (group?.blocks ?? []).filter((b) => !(reportsPractitionerId.value && METRIC_BY_KEY.get(b.config.metric)?.clinicWide))
})

const open = ref(false)
const root = ref<HTMLElement | null>(null)
useDismissOnOutside(root, open)

interface PageOption {
  id: string
  name: string
  created_by: string | null
}
const choosing = ref(false)
const pages = ref<PageOption[] | null>(null)
const pageId = ref('')
const busy = ref(false)
// The ones this person can change: an owner, or whoever made it
// (pages/reports/pages/[id].vue's canEdit).
const editable = computed(() => (pages.value ?? []).filter((p) => store.isOwner || (!!p.created_by && p.created_by === store.teamMember?.id)))

async function startChoosing() {
  open.value = false
  choosing.value = true
  const { data } = await supabase.from('report_pages').select('id, name, created_by').order('updated_at', { ascending: false })
  pages.value = (data ?? []) as PageOption[]
  pageId.value = editable.value[0]?.id ?? ''
}

async function add() {
  if (!pageId.value || busy.value) return
  busy.value = true
  try {
    const { data, error } = await supabase.from('report_pages').select('blocks').eq('id', pageId.value).maybeSingle()
    if (error || !data) throw error ?? new Error(t('the page was not found.', 'no se ha encontrado la página.'))
    const blocks = normaliseBlocks(data.blocks)
    const already = (c: { metric: string; split: string; chart: string }) => blocks.some((b) => b.config.metric === c.metric && b.config.split === c.split && b.config.chart === c.chart)
    const added = sections.value.filter((s) => !already(s.config)).map((s) => ({ ...s, id: newBlockId() }))
    if (added.length) {
      const { data: saved, error: saveError } = await supabase
        .from('report_pages')
        .update({ blocks: [...blocks, ...added] as never })
        .eq('id', pageId.value)
        .select('id')
      if (saveError || !saved?.length) throw saveError ?? new Error(t('you cannot change it.', 'no puedes modificarla.'))
    }
    choosing.value = false
    toast.showToast(added.length ? t('Added to the page.', 'Añadido a la página.') : t('That page already has these sections.', 'Esa página ya tiene estas secciones.'), 'success')
    router.push(`/reports/pages/${pageId.value}`)
  } catch (e) {
    toast.showToast(t('Not added: ', 'No se ha añadido: ') + (e instanceof Error ? e.message : String(e ?? '')), 'error')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div v-if="sections.length" ref="root" class="relative" data-pdf-skip>
    <button
      type="button"
      data-cy="report-more"
      :aria-expanded="open"
      aria-haspopup="menu"
      :aria-label="t('More', 'Más')"
      :data-tip="open ? '' : t('Add to a report page', 'Añadir a una página de informes')"
      class="flex h-9 w-9 items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus touch:h-11 touch:w-11"
      @click="open = !open"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.2" /><circle cx="8" cy="8" r="1.2" /><circle cx="12.5" cy="8" r="1.2" /></svg>
    </button>
    <div v-if="open" role="menu" class="absolute right-0 top-[calc(100%+6px)] z-40 w-64 rounded-card border border-line bg-surface py-1 shadow-popover">
      <button type="button" role="menuitem" data-cy="report-add-to-page" class="block w-full px-3.5 py-2 text-left text-[13px] text-ink-700 hover:bg-surface-subtle" @click="startChoosing">
        {{ t('Add to a report page', 'Añadir a una página de informes') }}
      </button>
    </div>

    <UiConfirmDialog
      v-if="choosing"
      :title="t('Add to a report page', 'Añadir a una página de informes')"
      :confirm-label="t('Add', 'Añadir')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="busy"
      :disabled="!pageId"
      @confirm="add"
      @cancel="choosing = false"
    >
      <div class="space-y-2 text-left text-[13px] text-ink-700" data-cy="report-add-to-page-dialog">
        <p>{{ t(`${sections.length} sections of this report go at the end of the page.`, `Las ${sections.length} secciones de este informe van al final de la página.`) }}</p>
        <UiSkeleton v-if="pages === null" class="h-9 w-full rounded-ctl" />
        <p v-else-if="!editable.length" class="text-ink-muted2">
          {{ t('There is no report page you can change yet. Make one from Reports.', 'Todavía no hay una página de informes que puedas cambiar. Crea una desde Informes.') }}
        </p>
        <select v-else v-model="pageId" data-cy="report-add-to-page-select" :aria-label="t('Report page', 'Página de informes')" class="h-9 w-full rounded-ctl border border-line-control bg-surface px-2.5 text-[13px]">
          <option v-for="p in editable" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
      </div>
    </UiConfirmDialog>
  </div>
</template>

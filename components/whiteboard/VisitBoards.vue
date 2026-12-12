<script setup lang="ts">
// "Pizarra" in a visit's note: the button that opens one, and the drawings
// already made in this visit, as thumbnails that open the full image. Shown in
// My Day's charting pane and in the staff app's visit screen, below the note.
//
// The drawings are the patient_files rows linked to this appointment
// (20261212130000_patient_files_visit_and_patient_note.sql; an id, not a
// foreign key, so a deleted visit simply has none). A file uploaded
// some other way and linked later would show here too, which is what "the
// visit's files" should mean.

const props = defineProps<{
  accountId: string
  patientId: string
  appointmentId: string
  teamMemberId: string | null
  editable: boolean
  patientName?: string
  patientFirstName?: string
}>()

const supabase = useSupabaseClient()
const t = useT()
const { showToast } = useToast()

interface VisitFile { id: string; file_name: string; storage_path: string | null; thumb_path: string | null }
const files = ref<VisitFile[]>([])
const thumbs = ref<Record<string, string>>({})
const launcher = ref<{ open: () => void } | null>(null)

async function load() {
  const appointmentId = props.appointmentId
  const { data } = await supabase
    .from('patient_files')
    .select('id, file_name, storage_path, thumb_path')
    .eq('appointment_id', appointmentId)
    .order('created_at', { ascending: true })
  if (appointmentId !== props.appointmentId) return
  files.value = data ?? []
  const paths = files.value.map((f) => f.thumb_path ?? f.storage_path).filter((p): p is string => !!p)
  if (!paths.length) {
    thumbs.value = {}
    return
  }
  const { data: signed } = await supabase.storage.from('patient-files').createSignedUrls(paths, 3600)
  const byPath = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]))
  const next: Record<string, string> = {}
  for (const f of files.value) {
    const url = byPath.get(f.thumb_path ?? f.storage_path ?? '')
    if (url) next[f.id] = url
  }
  thumbs.value = next
}
watch(() => props.appointmentId, load, { immediate: true })

async function openFile(f: VisitFile) {
  if (!f.storage_path) return
  const path = f.storage_path
  try {
    await openWhenReady(async () => {
      const { data, error } = await supabase.storage.from('patient-files').createSignedUrl(path, 600)
      if (error || !data) throw error ?? new Error('no url')
      return data.signedUrl
    })
  } catch {
    showToast(t("Couldn't open the drawing.", 'No se ha podido abrir el dibujo.'), 'error')
  }
}

// The thumbnail is made in the background after upload; until then the full
// image stands in, and a second look picks up the thumbnail.
function onSaved() {
  load()
  setTimeout(load, 4000)
}
</script>

<template>
  <div v-if="editable || files.length" class="flex flex-col gap-3 border-b border-line py-4" data-cy="visit-whiteboards">
    <div class="flex items-center">
      <span class="text-[12.5px] font-medium text-ink-700">{{ t('Whiteboard', 'Pizarra') }}</span>
      <button
        v-if="editable"
        type="button"
        class="ml-auto inline-flex h-9 items-center gap-1.5 rounded-ctl border border-line-control bg-surface px-2.5 text-[13px] text-ink-900 hover:border-line-controlHover touch:h-11"
        data-cy="visit-whiteboard-new"
        @click="launcher?.open()"
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l4-1L19 8l-3-3L5 16z" /></svg>
        {{ t('New whiteboard', 'Nueva pizarra') }}
      </button>
    </div>
    <ul v-if="files.length" class="flex flex-wrap gap-2.5">
      <li v-for="f in files" :key="f.id">
        <button type="button" class="flex w-[104px] flex-col gap-1.5 text-left" :title="f.file_name" @click="openFile(f)">
          <span class="flex h-[132px] w-full items-center justify-center overflow-hidden rounded-[10px] border border-line-divider bg-surface-subtle">
            <img v-if="thumbs[f.id]" :src="thumbs[f.id]" alt="" class="max-h-full max-w-full object-contain">
          </span>
          <span class="truncate text-[12px] text-ink-muted">{{ f.file_name.replace(/\.png$/i, '') }}</span>
        </button>
      </li>
    </ul>
    <p v-else-if="editable" class="text-[13px] text-ink-muted">{{ t('Draw on the spine or the body to explain it to the patient.', 'Dibuja sobre la columna o el cuerpo para explicárselo al paciente.') }}</p>
    <WhiteboardLauncher
      ref="launcher"
      :account-id="accountId"
      :patient-id="patientId"
      :team-member-id="teamMemberId"
      :appointment-id="appointmentId"
      :patient-name="patientName"
      :patient-first-name="patientFirstName"
      @saved="onSaved"
    />
  </div>
</template>

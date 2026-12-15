<script setup lang="ts">
import type { Tables } from '~/types/database.types'
import { fillLetterBody, sanitizeLetterHtml } from '~/utils/letters'

// Settings › Informes clínicos (called «Cartas» until canvas «Ajustes 8»):
// the templates staff start a clinical report from (letter_templates,
// 20261023064438_letters.sql): a name, a body with merge fields, and whether
// the clinic's logo heads the page. The rest of the letterhead -- name, NIF,
// address -- is the clinic's own, from Settings > Clinics, as on receipts.

type Template = Tables<'letter_templates'>

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const templates = ref<Template[]>([])
const loading = ref(true)
const active = ref<Template | null>(null)
const name = ref('')
const body = ref('')
const showLogo = ref(true)
const saving = ref(false)

async function load() {
  loading.value = true
  const { data } = await supabase.from('letter_templates').select('*').order('name')
  templates.value = data ?? []
  loading.value = false
}
onMounted(load)

const savedState = ref('')
function editorState() {
  return JSON.stringify({ name: name.value.trim(), body: sanitizeLetterHtml(body.value), showLogo: showLogo.value })
}
const dirty = computed(() => !!active.value && editorState() !== savedState.value)

function open(tpl: Template) {
  active.value = tpl
  name.value = tpl.name
  body.value = tpl.body
  showLogo.value = tpl.show_logo
  savedState.value = editorState()
}

async function newTemplate() {
  const { data, error } = await supabase
    .from('letter_templates')
    .insert({ account_id: store.accountId!, name: t('Untitled report', 'Informe sin título'), body: '', created_by: store.teamMember?.id ?? null, updated_by: store.teamMember?.id ?? null })
    .select('*')
    .single()
  if (error || !data) {
    if (error) showToast(error.message, 'error')
    return
  }
  templates.value = [data, ...templates.value]
  open(data)
}

async function save() {
  if (!active.value) return
  saving.value = true
  const { data, error } = await supabase
    .from('letter_templates')
    .update({ name: name.value.trim() || t('Untitled report', 'Informe sin título'), body: sanitizeLetterHtml(body.value), show_logo: showLogo.value, updated_by: store.teamMember?.id ?? null })
    .eq('id', active.value.id)
    .select('*')
    .single()
  saving.value = false
  if (error || !data) {
    if (error) showToast(error.message, 'error')
    return
  }
  active.value = data
  templates.value = templates.value.map((x) => (x.id === data.id ? data : x))
  savedState.value = editorState()
  showToast(t('Saved', 'Guardado'))
}

function backToList() {
  if (dirty.value) {
    leaveOpen.value = true
    return
  }
  closeEditor()
}
function closeEditor() {
  leaveOpen.value = false
  active.value = null
  load()
}

// Leaving the page, not only the editor.
const leaveOpen = ref(false)
const pendingLeave = ref<string | null>(null)
const router = useRouter()
onBeforeRouteLeave((to) => {
  if (!dirty.value || pendingLeave.value === to.fullPath) return true
  pendingLeave.value = to.fullPath
  leaveOpen.value = true
  return false
})
function leaveAnyway() {
  const to = pendingLeave.value
  if (to) {
    leaveOpen.value = false
    router.push(to)
  } else {
    closeEditor()
  }
}
function stayHere() {
  leaveOpen.value = false
  pendingLeave.value = null
}
function onBeforeUnload(e: BeforeUnloadEvent) {
  if (dirty.value) e.preventDefault()
}
onMounted(() => window.addEventListener('beforeunload', onBeforeUnload))
onUnmounted(() => window.removeEventListener('beforeunload', onBeforeUnload))

async function duplicate(tpl: Template) {
  const { error } = await supabase
    .from('letter_templates')
    .insert({ account_id: store.accountId!, name: t(`${tpl.name} (copy)`, `${tpl.name} (copia)`), body: tpl.body, show_logo: tpl.show_logo, created_by: store.teamMember?.id ?? null, updated_by: store.teamMember?.id ?? null })
  if (error) {
    showToast(error.message, 'error')
    return
  }
  await load()
}

const deleting = ref<Template | null>(null)
async function confirmDelete() {
  const tpl = deleting.value
  if (!tpl) return
  const { error } = await supabase.from('letter_templates').delete().eq('id', tpl.id)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  deleting.value = null
  templates.value = templates.value.filter((x) => x.id !== tpl.id)
  if (active.value?.id === tpl.id) active.value = null
}

// Beside the editor, the page as it prints, filled in with an invented
// patient (canvas «Ajustes 8»). The letterhead is the clinic's own, as the
// PDF draws it (server/utils/letterData.ts).
const sampleClinic = computed(() => store.currentClinic ?? store.clinics[0] ?? null)
const sampleLogo = computed(() => {
  const path = sampleClinic.value?.logo_storage_path ?? store.clinics.find((c) => c.logo_storage_path)?.logo_storage_path
  return path ? supabase.storage.from('clinic-logos').getPublicUrl(path).data.publicUrl : null
})
const longDate = (d: Date) => new Intl.DateTimeFormat(t('en-GB', 'es-ES'), { day: 'numeric', month: 'long', year: 'numeric' }).format(d)
const sampleVars = computed<Record<string, string>>(() => {
  const clinic = sampleClinic.value
  const lastVisit = new Date()
  lastVisit.setDate(lastVisit.getDate() - 3)
  return {
    full_name: 'Lucía Prieto Gómez',
    first_name: 'Lucía',
    last_name: 'Prieto Gómez',
    national_id: '00000000T',
    date_of_birth: '03/04/1988',
    address: t('1 Example Street, 46001 Valencia', 'Calle Ejemplo 1, 46001 Valencia'),
    today: longDate(new Date()),
    clinic_name: clinic?.name || store.accountName,
    clinic_tax_id: clinic?.tax_id ?? '',
    clinic_address: clinic?.address ?? '',
    practitioner_name: store.teamMember?.full_name ?? 'Sara Molina',
    last_visit_date: longDate(lastVisit),
    visit_count: '6',
    chief_complaint: t('low back pain when sitting', 'dolor lumbar al estar sentada'),
    diagnosis: t('mechanical low back pain', 'lumbalgia mecánica'),
  }
})
const previewHtml = computed(() => fillLetterBody(body.value, sampleVars.value))
const clinicInitials = computed(() => (sampleClinic.value?.name || store.accountName).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join(''))

const input = 'h-9 touch:h-11 min-w-0 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
const fieldRow = 'flex min-h-[52px] flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line-row py-2 text-[14.5px]'
const fieldLabel = 'flex min-w-0 flex-1 items-center gap-1 text-ink-900'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Clinical reports', 'Informes clínicos')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 flex-1 flex-col" :class="active ? 'max-w-[1280px]' : 'max-w-[920px]'" data-cy="letters-settings" :data-ready="loading ? undefined : 'true'">
          <template v-if="!active">
            <header class="flex items-center gap-3">
              <div class="flex flex-1 items-center gap-1">
                <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Clinical reports', 'Informes clínicos') }}</h2>
                <SettingsHelpIcon
                  :text="
                    t(
                      'What the clinic writes about a patient: a report for their GP, a referral, a certificate of treatment. Start one from the patient’s record, under Attachments; it opens filled in with their details, ready to edit, and prints on your letterhead.',
                      'Lo que la clínica escribe sobre un paciente: un informe para su médico, una derivación, un certificado de tratamiento. Se empiezan desde la ficha del paciente, en Adjuntos; se abren ya rellenos con sus datos, listos para editar, y se imprimen con vuestro membrete.',
                    )
                  "
                />
              </div>
              <UiBtn variant="primary" data-cy="letter-template-new" @click="newTemplate">{{ t('New template', 'Nueva plantilla') }}</UiBtn>
            </header>
            <section aria-labelledby="h-letter-templates" class="mt-6">
              <h3 id="h-letter-templates" class="sr-only">{{ t('Templates', 'Plantillas') }}</h3>
              <div v-if="templates.length" class="grid grid-cols-[1fr_auto] gap-3 pb-2 text-[13px] text-ink-500 sm:grid-cols-[1fr_120px_120px_110px]" aria-hidden="true">
                <span>{{ t('Name', 'Nombre') }}</span>
                <span class="max-sm:hidden">{{ t('Logo', 'Logotipo') }}</span>
                <span class="max-sm:hidden">{{ t('Edited', 'Editada') }}</span>
                <span />
              </div>
              <template v-if="loading">
                <div v-for="i in 2" :key="i" class="flex min-h-[56px] items-center border-t border-line-row" aria-hidden="true"><UiSkeleton class="h-4 w-48 rounded-ctlSm" /></div>
              </template>
              <p v-else-if="templates.length === 0" class="border-t border-line-row py-4 text-[13.5px] text-ink-muted">{{ t('No templates yet.', 'Todavía no hay plantillas.') }}</p>
              <div v-for="tpl in templates" :key="tpl.id" data-cy="letter-template-row" class="grid min-h-[56px] grid-cols-[1fr_auto] items-center gap-3 border-t border-line-row py-2 text-[14px] sm:grid-cols-[1fr_120px_120px_110px]">
                <button type="button" class="min-w-0 truncate text-left text-[14.5px] text-ink-900 hover:underline" data-cy="letter-template-name" @click="open(tpl)">{{ tpl.name }}</button>
                <span class="text-ink-700 max-sm:hidden">{{ tpl.show_logo ? t('Yes', 'Sí') : t('No', 'No') }}</span>
                <span class="text-ink-700 tabular-nums max-sm:hidden">{{ new Date(tpl.updated_at).toLocaleDateString(t('en-GB', 'es-ES')) }}</span>
                <span class="flex justify-end">
                  <button type="button" :class="iconBtn" :aria-label="t(`Edit ${tpl.name}`, `Editar ${tpl.name}`)" :title="t('Edit', 'Editar')" data-cy="letter-template-edit" @click="open(tpl)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>
                  </button>
                  <button type="button" :class="iconBtn" :aria-label="t(`Duplicate ${tpl.name}`, `Duplicar ${tpl.name}`)" :title="t('Duplicate', 'Duplicar')" data-cy="letter-template-duplicate" @click="duplicate(tpl)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 9h10v10H9zM5 15V5h10" /></svg>
                  </button>
                  <button type="button" :class="iconBtn" :aria-label="t(`Delete ${tpl.name}`, `Eliminar ${tpl.name}`)" :title="t('Delete', 'Eliminar')" data-cy="letter-template-delete" @click="deleting = tpl">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                  </button>
                </span>
              </div>
              <div class="border-t border-line-row" />
            </section>
          </template>

          <section v-else data-cy="letter-template-editor">
            <div class="flex items-center gap-3">
              <button type="button" class="inline-flex h-9 touch:h-11 items-center gap-1.5 rounded-ctl px-2 text-[13.5px] text-ink-500 hover:bg-surface-subtle" @click="backToList">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
                {{ t('Clinical reports', 'Informes clínicos') }}
              </button>
              <span class="flex-1" />
              <UiBtn variant="primary" :disabled="saving" data-cy="letter-template-save" @click="save">{{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</UiBtn>
            </div>
            <div :class="fieldRow" class="mt-4">
              <label for="letter-template-name" :class="fieldLabel">{{ t('Name', 'Nombre') }}</label>
              <input id="letter-template-name" v-model="name" type="text" maxlength="120" data-cy="letter-template-name-input" :placeholder="t('Untitled report', 'Informe sin título')" :class="[input, 'w-[320px]']" />
            </div>
            <div :class="fieldRow">
              <label for="letter-template-logo" :class="fieldLabel">
                {{ t('Print the logo', 'Imprimir el logotipo') }}
                <SettingsHelpIcon :text="t('The clinic’s name, NIF and address head every report, from Settings › Clinics, as on receipts.', 'El nombre, el NIF y la dirección de la clínica encabezan cada informe, desde Ajustes › Clínicas, como en los recibos.')" />
              </label>
              <SettingsToggle id="letter-template-logo" v-model="showLogo" tone="ink" data-cy="letter-template-logo" :aria-label="t('Print the logo', 'Imprimir el logotipo')" />
            </div>
            <div class="mt-6 flex items-center gap-1 pb-2.5">
              <h3 class="text-[15px] font-medium text-ink-900">{{ t('Text', 'Texto') }}</h3>
              <SettingsHelpIcon
                :text="
                  t(
                    'Details are filled in with the patient’s and the clinic’s data when a report is started from this template. Chief complaint and diagnosis are filled in only for someone allowed to see clinical notes.',
                    'Los datos se rellenan con los del paciente y la clínica al empezar un informe con esta plantilla. Motivo de consulta y diagnóstico solo se rellenan para quien puede ver las notas clínicas.',
                  )
                "
              />
            </div>
            <div class="grid gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
              <LettersEditor v-model="body" fields :label="t('Template text', 'Texto de la plantilla')" />
              <figure class="flex flex-col gap-2" data-cy="letter-template-preview">
                <figcaption class="text-[13px] text-ink-500">{{ t('Preview with a sample patient', 'Vista previa con un paciente de ejemplo') }}</figcaption>
                <!-- An A4 sheet: 210 × 297. -->
                <div class="aspect-[210/297] w-full overflow-hidden rounded-[3px] border border-line bg-white px-[9%] py-[8%] shadow-[0_1px_3px_rgba(0,0,0,0.06)]" data-theme="light">
                  <div class="flex items-start gap-3 border-b border-line-row pb-3">
                    <template v-if="showLogo">
                      <img v-if="sampleLogo" :src="sampleLogo" alt="" class="h-9 w-auto max-w-[96px] object-contain" />
                      <span v-else class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl bg-surface-subtle text-[12px] font-semibold text-ink-700" aria-hidden="true">{{ clinicInitials }}</span>
                    </template>
                    <div class="min-w-0 text-[10.5px] leading-snug text-ink-500">
                      <p class="text-[12px] font-semibold text-ink-900">{{ sampleVars.clinic_name }}</p>
                      <p v-if="sampleVars.clinic_tax_id || sampleVars.clinic_address">{{ [sampleVars.clinic_tax_id, sampleVars.clinic_address].filter(Boolean).join(' · ') }}</p>
                    </div>
                  </div>
                  <!-- fillLetterBody's output is sanitizeLetterHtml's: paragraphs, lists and b/i/u only. -->
                  <!-- eslint-disable-next-line vue/no-v-html -->
                  <div class="mt-2 text-[11px] leading-relaxed text-ink-900 [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5" data-cy="letter-preview-body" v-html="previewHtml" />
                </div>
              </figure>
            </div>
          </section>
        </div>
      </div>
    </div>

    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :title="t(`Delete “${deleting.name}”?`, `¿Eliminar «${deleting.name}»?`)"
      :confirm-label="t('Delete template', 'Eliminar plantilla')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">{{ t('Reports already written with it stay on each patient’s record.', 'Los informes ya escritos con ella se quedan en la ficha de cada paciente.') }}</p>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="leaveOpen"
      :title="t('Leave without saving?', '¿Salir sin guardar?')"
      :confirm-label="t('Leave without saving', 'Salir sin guardar')"
      :cancel-label="t('Keep editing', 'Seguir editando')"
      @confirm="leaveAnyway"
      @cancel="stayHere"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t('The changes to this template have not been saved.', 'Los cambios de esta plantilla no se han guardado.') }}</p>
    </UiConfirmDialog>
  </div>
</template>

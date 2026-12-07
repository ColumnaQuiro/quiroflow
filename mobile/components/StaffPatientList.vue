<script setup lang="ts">
import { normalizeSearchTerm, sanitizeSearchToken } from '../../utils/searchText'
// The patients list: the Patients tab on a phone, and the left column of the
// record on a wide iPad (pages/patients/[id].vue), with the open one marked.
defineProps<{ selectedId?: string }>()

interface Patient {
  id: string
  first_name: string
  last_name: string | null
  status: string
  photo_storage_path: string | null
}

const supabase = useSupabaseClient()
const t = useT()
// Scanning a bono pass at the desk (usePassScan).
const passScan = usePassScan()
// Kept across remounts: on a wide iPad this list sits inside the record page,
// which Nuxt rebuilds for every patient tapped -- the search used to clear
// itself on each tap.
const search = useState('staff-patient-search', () => '')
const patients = ref<Patient[]>([])
const loading = ref(true)
const loadError = ref(false)
// The Patients tab is kept alive: back on it, the list is where it was left,
// and re-read in case someone was added or renamed meanwhile.
const listBox = ref<HTMLElement | null>(null)
useKeptAlive({ scrollers: [listBox], onReturn: () => load({ silent: true }) })
const adding = ref(false)
// A new patient opens straight on their record, where booking is one tap.
function created(p: { id: string }) {
  adding.value = false
  navigateTo(`/patients/${p.id}`)
}

// Every word has to match the name -- search_name, the accent-folded
// "first last" the web searches too, so "Martin" finds "Martín" (ilike on
// the columns did not, and the desk created a duplicate) -- so "Elena Martín"
// finds her (the whole phrase was matched against each column and found
// nobody). Characters PostgREST reads as filter syntax are dropped -- a comma
// used to invalidate the query, which then read as "No patients found". Only
// the newest search's answer is kept. The same rules as NewVisitSheet.
let run = 0
async function load(opts: { silent?: boolean } = {}) {
  const mine = ++run
  if (!opts.silent) loading.value = true
  loadError.value = false
  let query = supabase.from('patients').select('id, first_name, last_name, status, photo_storage_path').eq('status', 'active').order('first_name').limit(100)
  const words = search.value.trim().split(/\s+/).map(sanitizeSearchToken).filter(Boolean)
  for (const w of words) query = query.ilike('search_name', `%${normalizeSearchTerm(w)}%`)
  const { data, error } = await query
  if (mine !== run) return
  if (error) loadError.value = true
  else patients.value = (data as Patient[] | null) ?? []
  loading.value = false
}
onMounted(() => load())

let debounceTimer: ReturnType<typeof setTimeout>
watch(search, () => {
  clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => load(), 300)
})
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-surface">
    <!-- The head (assets/css/main.css): title, scan and new as ink icons, and
         the search on a grey fill. -->
    <div class="qf-plane qf-lip shrink-0 pl-5 pr-2 pt-3">
      <div class="mb-2 flex min-h-11 items-center gap-0.5">
        <h1 class="text-[22px] font-semibold tracking-[-0.02em] text-ink-900">{{ t('Patients', 'Pacientes') }}</h1>
        <span class="flex-1" />
        <!-- A bono pass's QR: straight to today's visit, or the record
        (usePassScan). Only in the app, where there is a camera to ask for. -->
        <button
          v-if="passScan.available"
          type="button"
          class="flex h-11 w-11 items-center justify-center rounded-full text-ink-700 active:bg-surface-subtle disabled:opacity-60"
          :title="t('Scan', 'Escanear')"
          :aria-label="t('Scan', 'Escanear')"
          :disabled="passScan.scanning.value"
          data-cy="patients-scan"
          @click="passScan.scan()"
        >
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3M2.5 8h11" /></svg>
        </button>
        <button type="button" class="flex h-11 w-11 items-center justify-center rounded-full text-ink-900 active:bg-surface-subtle" :title="t('New patient', 'Nuevo paciente')" :aria-label="t('New patient', 'Nuevo paciente')" data-cy="patients-new" @click="adding = true">
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
        </button>
      </div>
      <input
        v-model="search"
        :aria-label="t('Search patients…', 'Buscar pacientes…')"
        type="search"
        autocomplete="off"
        name="search"
        data-1p-ignore
        data-lpignore="true"
        :placeholder="t('Search patients…', 'Buscar pacientes…')"
        class="mr-3 block h-10 w-[calc(100%-0.75rem)] rounded-[10px] border-0 bg-surface-subtle px-3 text-[16px] text-ink-900 placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-brand/30"
      />
      <p v-if="passScan.error.value" role="alert" class="mt-2 text-[12.5px] text-danger-text" data-cy="patients-scan-error">{{ passScan.error.value }}</p>
    </div>

    <AppSkeletonList v-if="loading && patients.length === 0" avatar :rows="8" class="flex-1" />
    <div v-else-if="loadError && patients.length === 0" class="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center" data-cy="patients-load-error">
      <p class="text-sm text-danger-text">{{ t('Could not load the patients.', 'No se han podido cargar los pacientes.') }}</p>
      <AppButton @click="load()">{{ t('Try again', 'Reintentar') }}</AppButton>
    </div>
    <p v-else-if="patients.length === 0" class="flex flex-1 items-center justify-center px-6 text-center text-sm text-ink-muted">{{ t('No patients found.', 'No se encontraron pacientes.') }}</p>

    <div v-else ref="listBox" class="flex-1 overflow-y-auto">
      <NuxtLink
        v-for="p in patients"
        :key="p.id"
        :to="`/patients/${p.id}`"
        class="flex items-center gap-3.5 border-b border-line-row px-5 py-2.5 active:bg-surface-subtle"
        :class="p.id === selectedId ? 'bg-brand-tint' : ''"
        :aria-current="p.id === selectedId ? 'page' : undefined"
      >
        <PatientsAvatar :first-name="p.first_name" :last-name="p.last_name" :photo-path="p.photo_storage_path" :size="38" tone="muted" />
        <p class="truncate text-[16px] font-normal text-ink-900">{{ p.first_name }} {{ p.last_name ?? '' }}</p>
      </NuxtLink>
      <p v-if="patients.length >= 100" class="px-4 py-3 text-center text-[12.5px] text-ink-muted" data-cy="patients-capped">
        {{ t('Showing the first 100. Search to find anyone else.', 'Se muestran los 100 primeros. Busca para encontrar a cualquier otro.') }}
      </p>
    </div>
    <NewPatientSheet v-if="adding" :initial-name="search" @created="created" @close="adding = false" />
  </div>
</template>

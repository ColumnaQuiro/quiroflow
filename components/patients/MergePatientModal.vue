<script setup lang="ts">
import { sanitizeSearchToken, searchNameFilter } from '~/utils/searchText'
import { formatMoney } from '~/utils/money'
import type { PatientHoldings } from '~/composables/usePatientMerge'
import type { Tables } from '~/types/database.types'

const props = defineProps<{ patient: Tables<'patients'> }>()
const emit = defineEmits<{ close: []; merged: [survivorId: string] }>()

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()

const { showToast } = useToast()

interface Candidate {
  id: string
  first_name: string
  last_name: string | null
  email: string | null
  date_of_birth: string | null
  external_reference: string | null
  created_at: string
}

// What each side holds, and the merge (composables/usePatientMerge.ts).
const { holdingsFor, merge, appLoginWarning } = usePatientMerge()

const search = ref('')
const results = ref<Candidate[]>([])
const searching = ref(false)
const searchFailed = ref(false)
const selected = ref<Candidate | null>(null)
// Which record survives. Defaults to the one the user opened, but the choice
// matters: the survivor keeps its own values and only its blanks are filled
// from the other, so "which one has the reference/spelling you want to keep"
// is a real decision the front desk has to make, not something to guess.
const keep = ref<'current' | 'other'>('current')
const merging = ref(false)
const error = ref('')

const mine = ref<PatientHoldings | null>(null)
const theirs = ref<PatientHoldings | null>(null)
// A count that could not be read is not a zero: "0 bonos" on the record about
// to be deleted is exactly what this preview is here to rule out. Nothing is
// merged until both sides have been read.
const holdingsFailed = ref(false)

const survivor = computed(() => (keep.value === 'current' ? props.patient : selected.value))
const duplicate = computed(() => (keep.value === 'current' ? selected.value : props.patient))
const appWarning = computed(() => appLoginWarning(mine.value, theirs.value))
const survivorHoldings = computed(() => (keep.value === 'current' ? mine.value : theirs.value))
const duplicateHoldings = computed(() => (keep.value === 'current' ? theirs.value : mine.value))

let searchToken = 0
async function runSearch() {
  const term = search.value.trim()
  selected.value = null
  theirs.value = null
  searchFailed.value = false
  // Taken before the length check too, so an answer still on its way for the
  // longer term does not fill a box that has just been emptied.
  const token = ++searchToken
  if (term.length < 2) {
    results.value = []
    searching.value = false
    return
  }
  searching.value = true
  const { data, error: searchError } = await supabase
    .from('patients')
    .select('id, first_name, last_name, email, date_of_birth, external_reference, created_at')
    .eq('account_id', store.accountId!)
    .neq('id', props.patient.id)
    // Name words accent-folded against search_name (which carries the
    // preferred name too); email and patient number as typed.
    .or(`${searchNameFilter(term)},email.ilike.%${sanitizeSearchToken(term)}%,external_reference.ilike.%${sanitizeSearchToken(term)}%`)
    .order('first_name')
    .limit(20)
  // A slow response for an earlier term must not overwrite a newer one.
  if (token !== searchToken) return
  results.value = (data as Candidate[] | null) ?? []
  searchFailed.value = !!searchError
  searching.value = false
}

watch(search, runSearch)

async function readHoldings() {
  const candidateId = selected.value?.id
  if (!candidateId) return
  holdingsFailed.value = false
  const [own, other] = await Promise.all([mine.value ?? holdingsFor(props.patient.id), holdingsFor(candidateId)])
  if (own) mine.value = own
  // Another record was picked meanwhile: these are not its numbers.
  if (selected.value?.id !== candidateId) return
  theirs.value = other
  holdingsFailed.value = !own || !other
}
function choose(candidate: Candidate) {
  selected.value = candidate
  theirs.value = null
  error.value = ''
  return readHoldings()
}
function pickAnother() {
  selected.value = null
  theirs.value = null
  holdingsFailed.value = false
  error.value = ''
}

// Asked in the app's own dialog (UiConfirmDialog), which names both records
// and stays up, busy, until the merge has answered.
const mergeAsk = ref(false)
function askMerge() {
  if (!mine.value || !theirs.value || merging.value) return
  mergeAsk.value = true
}

async function confirmMerge() {
  const survivorId = survivor.value?.id
  const duplicateId = duplicate.value?.id
  if (!survivorId || !duplicateId || merging.value) return

  merging.value = true
  error.value = ''
  try {
    const refused = await merge(survivorId, duplicateId)
    if (refused) {
      error.value = refused
      return
    }
    showToast(t('Patients merged', 'Pacientes fusionados'))
    emit('merged', survivorId)
  } finally {
    merging.value = false
    mergeAsk.value = false
  }
}

onMounted(async () => {
  mine.value = await holdingsFor(props.patient.id)
})
</script>

<template>
  <UiSheet :title="t('Merge patient', 'Fusionar paciente')" scrim="normal" :busy="merging" cy="merge-patient" @close="emit('close')">
    <p class="text-[13.5px] leading-[1.55] text-ink-muted">
      {{ t('Find the duplicate record for this person. Everything on it moves across and the record is deleted.', 'Busca el registro duplicado de esta persona. Todo lo suyo se traslada y el registro se elimina.') }}
    </p>

    <UiField id="merge-search" :label="t('Search by name, email or reference', 'Buscar por nombre, correo o referencia')" class="mt-4">
      <UiInput v-model="search" type="search" name="search" data-1p-ignore data-lpignore="true" autocomplete="off" data-autofocus />
    </UiField>

    <p v-if="searching" class="mt-2 text-[13px] text-ink-muted2">{{ t('Searching…', 'Buscando…') }}</p>
    <p v-else-if="searchFailed" role="alert" class="mt-2 text-[13px] text-danger-text">{{ t('The search failed. Try again.', 'La búsqueda ha fallado. Vuelve a intentarlo.') }}</p>
    <p v-else-if="search.trim().length >= 2 && results.length === 0" class="mt-2 text-[13px] text-ink-muted2">
      {{ t('No other patient matches.', 'Ningún otro paciente coincide.') }}
    </p>

    <ul v-if="results.length && !selected" class="mt-2 divide-y divide-line rounded-card border border-line">
      <li v-for="r in results" :key="r.id">
        <button type="button" class="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-surface-sidebarHover" @click="choose(r)">
          <span class="text-[13px] font-normal text-ink-900 pii">{{ fullNameOf(r) }}</span>
          <span class="text-[12px] text-ink-muted2">
            {{ r.external_reference || t('no reference', 'sin referencia') }}
            <template v-if="r.email"> · {{ r.email }}</template>
            <template v-if="r.date_of_birth"> · {{ r.date_of_birth }}</template>
          </span>
        </button>
      </li>
    </ul>

    <template v-if="selected">
      <div class="mt-4 rounded-card border border-line">
        <div class="grid grid-cols-2 divide-x divide-line">
          <button
            type="button"
            class="px-3 py-2 text-left"
            :class="keep === 'current' ? 'bg-brand-bg' : 'hover:bg-surface-sidebarHover'"
            @click="keep = 'current'"
          >
            <span class="block text-[12px] text-ink-muted2">{{ keep === 'current' ? t('Keeps everything', 'Conserva todo') : t('Moves across, then deleted', 'Se traslada y se elimina') }}</span>
            <span class="block text-[13px] font-normal text-ink-900 pii">{{ fullNameOf(patient) }}</span>
            <span class="block text-[12px] text-ink-muted2">{{ patient.external_reference || t('no reference', 'sin referencia') }}</span>
          </button>
          <button
            type="button"
            class="px-3 py-2 text-left"
            :class="keep === 'other' ? 'bg-brand-bg' : 'hover:bg-surface-sidebarHover'"
            @click="keep = 'other'"
          >
            <span class="block text-[12px] text-ink-muted2">{{ keep === 'other' ? t('Keeps everything', 'Conserva todo') : t('Moves across, then deleted', 'Se traslada y se elimina') }}</span>
            <span class="block text-[13px] font-normal text-ink-900 pii">{{ fullNameOf(selected) }}</span>
            <span class="block text-[12px] text-ink-muted2">{{ selected.external_reference || t('no reference', 'sin referencia') }}</span>
          </button>
        </div>

        <table class="w-full border-t border-line text-[13px]">
          <thead>
            <tr class="text-ink-muted2">
              <th class="px-3 py-1.5 text-left font-normal">{{ t('On each record', 'En cada ficha') }}</th>
              <th class="px-3 py-1.5 text-right font-normal">{{ t('Already kept', 'Ya en la que queda') }}</th>
              <th class="px-3 py-1.5 text-right font-normal">{{ t('Moves across', 'Se traslada') }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-line">
            <tr>
              <td class="px-3 py-1.5">{{ t('Appointments', 'Citas') }}</td>
              <td class="px-3 py-1.5 text-right">{{ survivorHoldings?.appointments ?? '—' }}</td>
              <td class="px-3 py-1.5 text-right font-normal">{{ duplicateHoldings?.appointments ?? '—' }}</td>
            </tr>
            <tr>
              <td class="px-3 py-1.5">{{ t('Receipts', 'Recibos') }}</td>
              <td class="px-3 py-1.5 text-right">{{ survivorHoldings?.invoices ?? '—' }}</td>
              <td class="px-3 py-1.5 text-right font-normal">{{ duplicateHoldings?.invoices ?? '—' }}</td>
            </tr>
            <tr>
              <td class="px-3 py-1.5">{{ t('Bonos', 'Bonos') }}</td>
              <td class="px-3 py-1.5 text-right">{{ survivorHoldings?.bonos ?? '—' }}</td>
              <td class="px-3 py-1.5 text-right font-normal">{{ duplicateHoldings?.bonos ?? '—' }}</td>
            </tr>
            <tr>
              <td class="px-3 py-1.5">{{ t('Credit', 'Crédito') }}</td>
              <td class="px-3 py-1.5 text-right">{{ survivorHoldings ? formatMoney(survivorHoldings.creditCents) : '—' }}</td>
              <td class="px-3 py-1.5 text-right font-normal">{{ duplicateHoldings ? formatMoney(duplicateHoldings.creditCents) : '—' }}</td>
            </tr>
            <tr>
              <td class="px-3 py-1.5">{{ t('Docs and files', 'Documentos y archivos') }}</td>
              <td class="px-3 py-1.5 text-right">{{ survivorHoldings ? survivorHoldings.docs + survivorHoldings.files : '—' }}</td>
              <td class="px-3 py-1.5 text-right font-normal">{{ duplicateHoldings ? duplicateHoldings.docs + duplicateHoldings.files : '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p class="mt-3 text-[12px] text-ink-muted2">
        {{ t('The kept record keeps its own details; only its blank fields are filled in from the other. Tags and contact numbers from both are kept.', 'El registro conservado mantiene sus datos; solo se rellenan sus campos vacíos con los del otro. Se conservan las etiquetas y los teléfonos de ambos.') }}
      </p>

      <p v-if="appWarning" class="mt-3 text-[13px] text-warning-text" data-cy="merge-app-warning">{{ appWarning }}</p>
      <p v-if="holdingsFailed" role="alert" class="mt-3 text-[13px] text-danger-text">
        {{ t('Could not read what each record holds, so they cannot be merged yet.', 'No se ha podido leer lo que tiene cada ficha, así que todavía no se pueden fusionar.') }}
      </p>
      <p v-if="error" role="alert" class="mt-3 text-[13px] text-danger-text">{{ error }}</p>
    </template>

    <template v-if="selected" #footer>
      <UiBtn :disabled="merging" @click="pickAnother">{{ t('Pick another', 'Elegir otro') }}</UiBtn>
      <UiBtn v-if="holdingsFailed" variant="primary" @click="readHoldings">{{ t('Try again', 'Reintentar') }}</UiBtn>
      <UiBtn v-else variant="primary" :disabled="!mine || !theirs || merging" data-cy="merge-submit" @click="askMerge">
        {{ merging ? t('Merging…', 'Fusionando…') : t('Merge', 'Fusionar') }}
      </UiBtn>
    </template>
  </UiSheet>

  <!-- In <body> like the panel it asks over, so nothing on the page can put it underneath. -->
  <Teleport to="body">
    <UiConfirmDialog
      v-if="mergeAsk && survivor && duplicate"
      tone="danger"
      :title="t(`Merge ${fullNameOf(duplicate)} into ${fullNameOf(survivor)}?`, `¿Fusionar ${fullNameOf(duplicate)} en ${fullNameOf(survivor)}?`)"
      :confirm-label="merging ? t('Merging…', 'Fusionando…') : t('Merge', 'Fusionar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="merging"
      @confirm="confirmMerge"
      @cancel="() => { if (!merging) mergeAsk = false }"
    >
      <p class="text-[14px] leading-snug text-ink-700">
        {{
          t(
            `Every appointment, receipt, factura, payment, bono and credit entry moves onto ${fullNameOf(survivor)}, and the other record is deleted. This can't be undone.`,
            `Todas las citas, recibos, facturas, pagos, bonos y créditos pasarán a ${fullNameOf(survivor)}, y el otro registro se eliminará. Esta acción no se puede deshacer.`,
          )
        }}
      </p>
    </UiConfirmDialog>
  </Teleport>
</template>

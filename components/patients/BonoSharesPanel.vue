<script setup lang="ts">
// Who else can draw sessions from a bono: explicit, staff-managed
// beneficiaries (not inferred from any family/tutor relationship). A shared
// patient then uses a session from this same purchase through
// usePackageSession/useSession, which already just take a purchase id. Opened
// under a bono card on the Billing tab; it reports how many people the bono is
// shared with, for the button that opens it.
const props = defineProps<{ packageId: string; patientId: string }>()
const emit = defineEmits<{ count: [n: number] }>()

interface SharedPatient { id: string; first_name: string; last_name: string | null }

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { showToast } = useToast()

const shares = ref<SharedPatient[]>([])
const search = ref('')
const { results } = usePatientSearch<SharedPatient>(search, { exclude: () => [props.patientId] })

async function load() {
  const { data } = await supabase.from('package_purchase_shares').select('patients(id, first_name, last_name)').eq('package_purchase_id', props.packageId)
  shares.value = (data ?? []).map((r) => r.patients).filter((p): p is SharedPatient => p !== null)
  emit('count', shares.value.length)
}
load()

async function add(patient: SharedPatient) {
  const { error } = await supabase.from('package_purchase_shares').insert({ account_id: store.accountId!, package_purchase_id: props.packageId, patient_id: patient.id })
  if (error) {
    showToast(t('This bono was not shared. Try again.', 'No se ha compartido este bono. Inténtalo de nuevo.') + ` (${error.message})`, 'error')
    return
  }
  search.value = ''
  results.value = []
  await load()
}

async function remove(patientId: string) {
  const { error } = await supabase.from('package_purchase_shares').delete().eq('package_purchase_id', props.packageId).eq('patient_id', patientId)
  if (error) {
    showToast(t('This bono is still shared. Try again.', 'Este bono sigue compartido. Inténtalo de nuevo.') + ` (${error.message})`, 'error')
    return
  }
  await load()
}
</script>

<template>
  <div class="mt-2.5 rounded-ctl border border-line-divider bg-surface-subtle p-2.5">
    <ul v-if="shares.length" class="space-y-1">
      <li v-for="sp in shares" :key="sp.id" class="flex items-center justify-between text-[11.5px] text-ink-600">
        <span><span class="pii">{{ sp.first_name }} {{ sp.last_name }}</span></span>
        <button type="button" :aria-label="t(`Stop sharing with ${sp.first_name}`, `Dejar de compartir con ${sp.first_name}`)" class="flex h-6 w-6 shrink-0 items-center justify-center rounded-ctlSm text-ink-faint outline-none hover:text-danger-text focus-visible:shadow-focus touch:h-10 touch:w-10" @click="remove(sp.id)"><UiCloseIcon /></button>
      </li>
    </ul>
    <div class="relative mt-1.5 max-w-sm">
      <input
        v-model="search"
        type="search"
        autocomplete="off"
        name="search"
        data-1p-ignore
        data-lpignore="true"
        :placeholder="t('Search a patient to share with…', 'Buscar un paciente con quien compartir…')"
        class="w-full rounded-ctlSm border border-line-control bg-surface px-2.5 py-1.5 text-[12px] focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
      />
      <ul v-if="results.length" class="absolute z-10 mt-1 w-full rounded-ctlSm border border-line bg-surface shadow-popover">
        <li v-for="sp in results" :key="sp.id" class="cursor-pointer px-2 py-1 text-[11.5px] text-ink-700 hover:bg-surface-subtle" @click="add(sp)"><span class="pii">{{ sp.first_name }} {{ sp.last_name }}</span></li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
// Settings › Cuentas y colaboradores (canvas «Cuentas con colaboradores»,
// 28 Dec 2026): whether the clinic works with practitioners paid a
// commission, and the few choices that go with it. Owners only: none of these
// columns is in accounts_settings_permission, so the database agrees. Each
// one saves as it changes.
const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { showToast } = useToast()

type Flag = 'collaborators_enabled' | 'collaborator_receipts_required' | 'collaborators_see_summary'
type Rate = 'tax_provision_pct' | 'collaborator_irpf_pct'
const flags = ref<Record<Flag, boolean>>({ collaborators_enabled: false, collaborator_receipts_required: false, collaborators_see_summary: true })
const rates = ref<Record<Rate, string>>({ tax_provision_pct: '25', collaborator_irpf_pct: '7' })
const kept = ref<Record<Rate, number>>({ tax_provision_pct: 25, collaborator_irpf_pct: 7 })
const rateError = ref<Partial<Record<Rate, string>>>({})
const savedFlash = ref<string | null>(null)
const loading = ref(true)
const failed = ref(false)
const text = (n: number) => String(n).replace('.', ',')

async function load() {
  loading.value = true
  const { data, error } = await supabase.from('accounts').select('collaborators_enabled, collaborator_receipts_required, collaborators_see_summary, tax_provision_pct, collaborator_irpf_pct').eq('id', store.accountId!).single()
  failed.value = !!error
  if (data) {
    flags.value = { collaborators_enabled: data.collaborators_enabled, collaborator_receipts_required: data.collaborator_receipts_required, collaborators_see_summary: data.collaborators_see_summary }
    kept.value = { tax_provision_pct: Number(data.tax_provision_pct), collaborator_irpf_pct: Number(data.collaborator_irpf_pct) }
    rates.value = { tax_provision_pct: text(kept.value.tax_provision_pct), collaborator_irpf_pct: text(kept.value.collaborator_irpf_pct) }
  }
  loading.value = false
}
onMounted(load)

let timer: ReturnType<typeof setTimeout> | undefined
onUnmounted(() => clearTimeout(timer))
async function write(key: Flag | Rate, value: boolean | number): Promise<boolean> {
  const { error } = await supabase.from('accounts').update({ [key]: value } as never).eq('id', store.accountId!)
  if (error) {
    showToast(t('Could not save. Try again.', 'No se ha podido guardar. Inténtalo de nuevo.'), 'error')
    return false
  }
  savedFlash.value = key
  clearTimeout(timer)
  timer = setTimeout(() => (savedFlash.value = null), 2000)
  store.setCollaborators({ ...flags.value, collaborator_irpf_pct: kept.value.collaborator_irpf_pct })
  return true
}
async function toggle(key: Flag) {
  flags.value[key] = !flags.value[key]
  if (!(await write(key, flags.value[key]))) flags.value[key] = !flags.value[key]
}
async function commit(key: Rate) {
  const n = Number(rates.value[key].replace(',', '.'))
  if (!rates.value[key].trim() || !Number.isFinite(n) || n < 0 || n > 100) {
    rateError.value = { ...rateError.value, [key]: t('A percentage from 0 to 100.', 'Un porcentaje de 0 a 100.') }
    return
  }
  rateError.value = { ...rateError.value, [key]: undefined }
  const value = Math.round(n * 100) / 100
  if (value === kept.value[key]) return
  const before = kept.value[key]
  kept.value[key] = value
  if (await write(key, value)) rates.value[key] = text(value)
  else {
    kept.value[key] = before
    rates.value[key] = text(before)
  }
}

const SWITCHES = computed<{ key: Flag; title: string; note: string }[]>(() => [
  { key: 'collaborators_enabled', title: t('I work with collaborators paid a commission', 'Trabajo con colaboradores que cobran comisión'), note: t('While it is off, nobody sees “own patient”, proofs of payment or these accounts.', 'Si está apagado, nadie ve «propio», justificantes ni estas cuentas.') },
  ...(flags.value.collaborators_enabled
    ? [
        { key: 'collaborator_receipts_required' as const, title: t('Ask for the proof of payment when charging', 'Pedir justificante al cobrar'), note: t('For Bizum, card and transfer. Off: you can charge without it and it stays pending.', 'En Bizum, tarjeta y transferencia. Apagado: se puede cobrar sin él y queda pendiente.') },
        { key: 'collaborators_see_summary' as const, title: t('Collaborators see their summary and invoice draft', 'Los colaboradores ven su resumen y su borrador'), note: t('Only their own figures.', 'Solo sus datos.') },
      ]
    : []),
])
const RATES = computed<{ key: Rate; title: string }[]>(() => [
  { key: 'tax_provision_pct', title: t('Set aside for taxes (%)', 'Provisión de impuestos (%)') },
  { key: 'collaborator_irpf_pct', title: t('Income tax withheld for new collaborators (%)', 'Retención de IRPF para nuevos colaboradores (%)') },
])
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Accounts and collaborators', 'Cuentas y colaboradores')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col" data-cy="collaborator-settings" :data-ready="loading ? undefined : 'true'">
          <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Accounts and collaborators', 'Cuentas y colaboradores') }}</h2>
          <p v-if="failed" class="mt-4 text-[13.5px] text-danger-text" role="alert">
            {{ t('Could not load the settings.', 'No se han podido cargar los ajustes.') }}
            <UiBtn variant="link" tone="inherit" class="ml-1" @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
          </p>
          <div v-else class="mt-5 border-t border-line-row">
            <template v-if="loading">
              <div v-for="i in 3" :key="i" class="flex h-[64px] items-center justify-between border-b border-line-row" aria-hidden="true">
                <UiSkeleton class="h-3.5 w-64 rounded-ctlSm" />
                <UiSkeleton class="h-[26px] w-11 rounded-pill" />
              </div>
            </template>
            <template v-else>
              <div v-for="s in SWITCHES" :key="s.key" class="flex min-h-[64px] items-center gap-4 border-b border-line-row py-3">
                <span :id="s.key" class="flex min-w-0 flex-1 items-center gap-1 text-[14px] text-ink-900">{{ s.title }}<UiInfoTip :text="s.note" /></span>
                <span v-if="savedFlash === s.key" role="status" class="text-[12px] text-ink-muted">{{ t('Saved', 'Guardado') }}</span>
                <UiSwitch :model-value="flags[s.key]" size="lg" tone="ink" :aria-labelledby="s.key" :data-cy="s.key" @update:model-value="toggle(s.key)" />
              </div>
              <template v-if="flags.collaborators_enabled">
                <div v-for="r in RATES" :key="r.key" class="border-b border-line-row py-3">
                  <div class="flex min-h-[40px] items-center gap-4">
                    <label :for="r.key" class="min-w-0 flex-1 text-[14px] text-ink-900">{{ r.title }}</label>
                    <span v-if="savedFlash === r.key" role="status" class="text-[12px] text-ink-muted">{{ t('Saved', 'Guardado') }}</span>
                    <UiInput :id="r.key" v-model="rates[r.key]" inputmode="decimal" class="w-[88px] text-right tabular-nums" :invalid="!!rateError[r.key]" :data-cy="r.key" @blur="commit(r.key)" @keydown.enter.prevent="($event.target as HTMLInputElement).blur()" />
                  </div>
                  <p v-if="rateError[r.key]" role="alert" class="mt-1 text-[12.5px] text-danger-text">{{ rateError[r.key] }}</p>
                </div>
              </template>
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

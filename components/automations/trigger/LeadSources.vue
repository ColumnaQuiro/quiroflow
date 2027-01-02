<script setup lang="ts">
import type { TriggerAtom } from '~/utils/automationTrigger'
import { CHECK, CHECK_ROW, HINT, SECTION } from '~/utils/automationUi'

// Where the lead came from: any form or ad, or only some of them. The names
// are the ones the leads carry (leads.source), read from the last ninety
// days, with how many came from each this month.

const props = defineProps<{ atom: TriggerAtom }>()
const emit = defineEmits<{ options: [patch: Record<string, unknown>] }>()
const b = useBuilder()
const t = useT()
const supabase = useSupabaseClient()

const list = (k: string) => (Array.isArray(props.atom.options[k]) ? (props.atom.options[k] as string[]) : [])
const only = computed(() => Array.isArray(props.atom.options.trigger_lead_sources))
const chosen = computed(() => list('trigger_lead_sources'))
const never = computed(() => list('trigger_lead_not_sources'))

const counts = ref(new Map<string, number>())
const failed = ref(false)
onMounted(async () => {
  const now = new Date()
  const { data, error } = await supabase
    .from('leads')
    .select('source, created_at')
    .not('source', 'is', null)
    .gte('created_at', new Date(now.getTime() - 90 * 86_400_000).toISOString())
    .order('created_at', { ascending: false })
    .limit(1000)
  failed.value = !!error
  const month = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
  const next = new Map<string, number>()
  for (const r of (data ?? []) as { source: string | null; created_at: string }[]) {
    const s = r.source?.trim()
    if (s) next.set(s, (next.get(s) ?? 0) + (new Date(r.created_at).getTime() >= month ? 1 : 0))
  }
  counts.value = next
})
// A source chosen that no lead has come from lately stays on the list.
const sources = computed(() => [...new Set([...counts.value.keys(), ...chosen.value])].sort((x, y) => (counts.value.get(y) ?? 0) - (counts.value.get(x) ?? 0) || x.localeCompare(y)))

const set = (key: string, value: string[] | undefined) => emit('options', { [key]: value })
function toggle(s: string, on: boolean) {
  set('trigger_lead_sources', on ? [...chosen.value, s] : chosen.value.filter((x) => x !== s))
}
function exclude(s: string) {
  if (!never.value.includes(s)) set('trigger_lead_not_sources', [...never.value, s])
}
function allow(s: string) {
  const rest = never.value.filter((x) => x !== s)
  set('trigger_lead_not_sources', rest.length ? rest : undefined)
}
const toExclude = computed(() => sources.value.filter((s) => !never.value.includes(s) && !(only.value && !chosen.value.includes(s))))
</script>

<template>
  <div class="flex flex-col gap-5" data-test="trigger-lead-sources">
    <div class="flex flex-col gap-3" role="radiogroup" :aria-label="t('Where from', 'De dónde')">
      <span :class="SECTION">{{ t('Where from', 'De dónde') }}</span>
      <label :class="CHECK_ROW">
        <input type="radio" name="lead-from" :class="CHECK" :checked="!only" data-test="lead-from-any" @change="set('trigger_lead_sources', undefined)" />
        {{ t('Any form or ad', 'Cualquier formulario o anuncio') }}
      </label>
      <label :class="CHECK_ROW">
        <input type="radio" name="lead-from" :class="CHECK" :checked="only" data-test="lead-from-some" @change="set('trigger_lead_sources', [])" />
        {{ t('Only these', 'Solo estos') }}
      </label>
      <div v-if="only" class="flex flex-col pl-7">
        <label v-for="(s, i) in sources" :key="s" class="flex cursor-pointer items-center gap-3 border-b border-line-divider py-2 text-[14.5px] leading-snug text-ink-900 touch:min-h-11">
          <input type="checkbox" class="h-4 w-4 shrink-0 accent-ink-900" :checked="chosen.includes(s)" data-test="lead-source" @change="toggle(s, ($event.target as HTMLInputElement).checked)" />
          <span class="min-w-0 flex-1">{{ s }}</span>
          <span class="shrink-0 tabular-nums text-[13px] text-ink-muted">{{ i === 0 ? t(`${counts.get(s) ?? 0} this month`, `${counts.get(s) ?? 0} este mes`) : (counts.get(s) ?? 0) }}</span>
        </label>
        <p v-if="!sources.length" :class="HINT">{{ failed ? t('They could not be loaded.', 'No se han podido cargar.') : t('No lead has come in the last 90 days. Each form and ad shows here once it brings one.', 'No ha llegado ningún lead en los últimos 90 días. Cada formulario o anuncio sale aquí en cuanto trae uno.') }}</p>
      </div>
    </div>
    <div class="flex flex-col gap-2">
      <span :class="SECTION">{{ t('Never to', 'Nunca a') }}</span>
      <div v-for="s in never" :key="s" class="flex items-center gap-3 border-b border-line-divider text-[14.5px] text-ink-900">
        <span class="min-w-0 flex-1">{{ t(`Leads from ${s}`, `Leads de ${s}`) }}</span>
        <UiIconBtn icon="close" size="md" tone="danger" :label="t(`Remove ${s}`, `Quitar ${s}`)" @click="allow(s)" />
      </div>
      <AutomationsAddPick
        v-if="toExclude.length"
        :text="t('Leave out…', 'Excluir a…')"
        :label="t('Add an exclusion', 'Añadir una exclusión')"
        :groups="[{ label: t('Leads from', 'Leads de'), options: toExclude.map((s) => ({ value: s, label: s })) }]"
        data-test="lead-exclude"
        @pick="exclude"
      />
      <p :class="HINT">{{ b.hasGrowth.value ? t('Each lead enters once. They leave when moved to "Patient" or "Lost".', 'Cada lead entra una vez. Sale al pasar a «Paciente» o «Perdido».') : '' }}</p>
    </div>
  </div>
</template>

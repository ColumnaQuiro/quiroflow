<script setup lang="ts">
import { LINE, ROWS, SECTION } from '~/utils/automationUi'

// Add or remove a tag on the patient's record. Tags are free text in
// patients.tags, so what is offered is what the clinic already uses, with how
// many patients carry each; anything else typed is a new one.

const props = defineProps<{ stepId: string }>()
const b = useBuilder()
const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const config = computed(() => b.stepsById.value.get(props.stepId)!.config)
const set = (patch: Record<string, any>) => b.updateStepConfig(props.stepId, patch)

const known = ref<{ tag: string; count: number }[]>([])
const loaded = ref(false)
onMounted(async () => {
  const { data } = await supabase.rpc('account_patient_tags', { p_account_id: store.accountId! })
  known.value = (data ?? []).filter((x) => x.tag.length < 40).map((x) => ({ tag: x.tag, count: Number(x.patient_count) }))
  loaded.value = true
})

const typed = computed(() => String(config.value.tag ?? '').trim())
const isNewTag = computed(() => loaded.value && !!typed.value && !known.value.some((x) => x.tag === typed.value))

// A list under the field rather than a <datalist>. Headless Electron -- what
// CI runs Cypress in -- segfaults (exit 139) when a datalist's popup opens,
// and this one opens whenever the clinic already has tags. The chosen one
// first; while a new one is being typed, only those that look like it.
const rows = computed(() => {
  const q = typed.value.toLowerCase()
  const chosen = known.value.find((x) => x.tag === typed.value)
  const rest = known.value.filter((x) => x !== chosen && (chosen || !q || x.tag.toLowerCase().includes(q)))
  return [...(chosen ? [chosen] : []), ...rest].slice(0, 8)
})
</script>

<template>
  <div class="flex flex-col gap-6">
    <AutomationsInlineRadios
      :model-value="config.mode === 'remove' ? 'remove' : 'add'"
      :label="t('What it does', 'Qué hace')"
      :options="[{ value: 'add', label: t('Add', 'Añadir'), test: 'tag-add' }, { value: 'remove', label: t('Remove', 'Quitar'), test: 'tag-remove' }]"
      @update:model-value="set({ mode: $event })"
    />
    <div class="flex flex-col gap-2">
      <label :for="`tag-${stepId}`" :class="SECTION">{{ t('Tag', 'Etiqueta') }}</label>
      <UiInput :id="`tag-${stepId}`" class="w-full min-w-0" :model-value="config.tag ?? ''" :placeholder="t('Search or create a tag', 'Buscar o crear una etiqueta')" autocomplete="off" data-test="tag-input" @update:model-value="set({ tag: String($event) })" />
      <p v-if="isNewTag" class="text-[13px] text-ink-muted" data-test="tag-new">{{ t(`"${typed}" is a new tag.`, `«${typed}» es una etiqueta nueva.`) }}</p>
      <div v-if="rows.length" :class="[ROWS, 'border-t-0']" role="radiogroup" :aria-label="t('Tags the clinic uses', 'Etiquetas de la clínica')" data-test="tag-suggestions">
        <!-- ui-primitives-ok: a line of a list that is chosen whole -->
        <button v-for="(x, i) in rows" :key="x.tag" type="button" role="radio" :aria-checked="x.tag === typed" class="flex items-center gap-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-900" @click="set({ tag: x.tag })">
          <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border" :class="x.tag === typed ? 'border-ink-900' : 'border-line-control'" aria-hidden="true"><span v-if="x.tag === typed" class="h-2 w-2 rounded-full bg-ink-900" /></span>
          <span class="min-w-0 flex-1 truncate" :class="LINE">{{ x.tag }}</span>
          <span class="shrink-0 text-[13px] tabular-nums text-ink-muted">{{ i === 0 ? t(`${x.count} patient${x.count === 1 ? '' : 's'}`, `${x.count} paciente${x.count === 1 ? '' : 's'}`) : x.count }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { bonoTemplateMatches } from '../../utils/bonoTemplateOrder'
import { formatMoney } from '../../utils/money'

// Which bono to sell, on a phone: the clinic's bonos in the order it chose
// (Ajustes › Bonos › Orden, already applied to `templates`) with a search on
// top, and only the chosen one once chosen. The web's is
// components/patients/BonoPicker.vue, whose list drops down over the page and
// would be cut off by a sheet; both search with bonoTemplateMatches.
interface ChoiceBono { id: string; name: string; session_count: number; price_cents: number }
const props = defineProps<{ templates: readonly ChoiceBono[]; disabled?: boolean; cy?: string }>()
const model = defineModel<string>({ required: true })

const t = useT()
const query = ref('')
const choosing = ref(false)
const selected = computed(() => props.templates.find((b) => b.id === model.value) ?? null)
const shown = computed(() => props.templates.filter((b) => bonoTemplateMatches(b.name, query.value)))
const facts = (b: ChoiceBono) => `${b.session_count === 1 ? t('1 session', '1 sesión') : t(`${b.session_count} sessions`, `${b.session_count} sesiones`)} · ${formatMoney(b.price_cents)}`
function pick(id: string) {
  model.value = id
  choosing.value = false
  query.value = ''
}
</script>

<template>
  <button v-if="selected && !choosing" type="button" :disabled="disabled" class="flex min-h-12 w-full items-center gap-3 rounded-ctl border border-line-control bg-surface px-3 py-1.5 text-left" :data-cy="cy" @click="choosing = true">
    <span class="min-w-0 flex-1">
      <span class="block truncate text-[15px] text-ink-900" data-cy="bono-choice-chosen">{{ selected.name }}</span>
      <span class="block text-[12.5px] tabular-nums text-ink-muted">{{ facts(selected) }}</span>
    </span>
    <span class="shrink-0 text-[13px] text-ink-700 underline underline-offset-[3px]">{{ t('Change', 'Cambiar') }}</span>
  </button>
  <div v-else class="overflow-hidden rounded-ctl border border-line-control bg-surface" :data-cy="cy">
    <input v-if="templates.length > 5" v-model="query" type="search" autocomplete="off" :disabled="disabled" :placeholder="t('Search bonos…', 'Buscar bono…')" :aria-label="t('Search bonos', 'Buscar bono')" class="h-11 w-full border-b border-line-divider bg-surface px-3 text-[16px] text-ink-900 focus:outline-none" data-cy="bono-choice-search" />
    <ul class="max-h-[264px] overflow-y-auto overscroll-contain" :aria-label="t('Bonos', 'Bonos')">
      <li v-for="b in shown" :key="b.id" class="border-t border-line-divider first:border-t-0">
        <button type="button" :disabled="disabled" class="flex min-h-11 w-full items-center gap-3 px-3 py-1.5 text-left active:bg-surface-subtle" data-cy="bono-choice-option" @click="pick(b.id)">
          <span class="min-w-0 flex-1 text-[15px] leading-snug text-ink-900">{{ b.name }}</span>
          <span class="shrink-0 text-[12.5px] tabular-nums text-ink-muted">{{ facts(b) }}</span>
        </button>
      </li>
      <li v-if="!shown.length" class="px-3 py-3 text-[13.5px] text-ink-muted">{{ t('No bono is called that.', 'Ningún bono se llama así.') }}</li>
    </ul>
  </div>
</template>

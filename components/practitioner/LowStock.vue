<script setup lang="ts">
import { stockStatus } from '../../utils/products'

// Products at or under their minimum, on an owner's My Day (web and app):
// one line to say what to reorder, linking to Settings > Products & stock on
// the web. Nothing at all when the shelf is fine. Shared by both, so the
// caller decides who sees it and where the link goes.
//
// `plain`: the web's Mi Día, at the foot of its right-hand column -- quiet,
// grey, no warning colours. The staff app keeps the coloured strip.
const props = defineProps<{ to?: string | null; plain?: boolean }>()
const t = useT()
const supabase = useSupabaseClient()

const low = ref<{ name: string; units: number }[]>([])
onMounted(async () => {
  const { data } = await supabase.from('services_products').select('name, stock_units, min_stock').eq('kind', 'product').not('stock_units', 'is', null).order('name')
  low.value = ((data as { name: string; stock_units: number; min_stock: number | null }[] | null) ?? [])
    .filter((p) => ['low', 'out'].includes(stockStatus(p.stock_units, p.min_stock)))
    .map((p) => ({ name: p.name, units: p.stock_units }))
})
const line = computed(() => low.value.map((p) => (p.units === 0 ? `${p.name} (${t('out', 'agotado')})` : `${p.name} (${p.units})`)).join(', '))
</script>

<template>
  <section v-if="low.length && plain" class="flex flex-col gap-1.5" data-cy="low-stock">
    <p class="flex items-center gap-2 text-[13px] text-ink-700">
      <svg class="h-4 w-4 shrink-0 text-ink-600" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M2.5 5L8 2.5 13.5 5v6L8 13.5 2.5 11z" stroke-linejoin="round" /><path d="M2.5 5L8 7.5 13.5 5M8 7.5v6" stroke-linejoin="round" /></svg>
      {{ t(`${low.length} ${low.length === 1 ? 'product' : 'products'} low on stock`, `${low.length} ${low.length === 1 ? 'producto' : 'productos'} con stock bajo`) }}
    </p>
    <p class="text-[12.5px] leading-snug text-ink-muted2">{{ line }}</p>
    <NuxtLink v-if="props.to" :to="props.to" class="self-start text-[12.5px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-700">{{ t('Receive a delivery', 'Recibir mercancía') }}</NuxtLink>
  </section>
  <div v-else-if="low.length" class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card border border-warning-border bg-warning-bg2 px-4 py-2.5" data-cy="low-stock">
    <span class="text-[13px] font-normal text-warning-text">{{ t(`${low.length} ${low.length === 1 ? 'product' : 'products'} low on stock`, `${low.length} ${low.length === 1 ? 'producto' : 'productos'} con stock bajo`) }}</span>
    <span class="min-w-0 flex-1 text-[12.5px] text-ink-700">{{ line }}</span>
    <NuxtLink v-if="props.to" :to="props.to" class="inline-flex items-center gap-0.5 text-[12.5px] font-normal text-brand-text hover:underline">{{ t('Receive a delivery', 'Recibir mercancía') }}<UiChevron dir="right" class="!h-3.5 !w-3.5" /></NuxtLink>
  </div>
</template>

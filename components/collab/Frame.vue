<script setup lang="ts">
// The web page around each of these reports: its name, the month, the actions,
// and what is shown while it loads or when it could not.
defineProps<{ title: string; loading: boolean; failed: boolean; cy: string }>()
const emit = defineEmits<{ retry: [] }>()
const month = defineModel<string>('month')
const { t, monthOptions, monthTitle } = useCollabText()
// A month further back than the list, reached by a link, is still said.
const options = computed(() => (!month.value || monthOptions.value.some((m) => m.id === month.value) ? monthOptions.value : [...monthOptions.value, { id: month.value, name: monthTitle(month.value) }]))
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="title">
      <div class="flex flex-wrap items-center gap-3">
        <ReportsBackLink />
        <UiSelect v-if="month !== undefined" v-model="month" :aria-label="t('Month', 'Mes')" data-cy="collab-month">
          <option v-for="m in options" :key="m.id" :value="m.id">{{ m.name }}</option>
        </UiSelect>
        <slot name="actions" />
      </div>
    </UiPageHeader>
    <div data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-14 pt-6 sm:px-8" :data-cy="cy" :data-ready="loading ? undefined : 'true'">
      <div class="max-w-[1080px]">
        <p v-if="failed" class="text-[13.5px] text-danger-text" role="alert">
          {{ t('Could not load the report.', 'No se ha podido cargar el informe.') }}
          <UiBtn variant="link" tone="inherit" class="ml-1" @click="emit('retry')">{{ t('Try again', 'Reintentar') }}</UiBtn>
        </p>
        <div v-else-if="loading" class="space-y-3" aria-busy="true"><UiSkeleton class="h-16 w-full rounded-ctl" /><UiSkeleton v-for="i in 5" :key="i" class="h-10 w-full rounded-ctl" /></div>
        <slot v-else />
      </div>
    </div>
  </div>
</template>

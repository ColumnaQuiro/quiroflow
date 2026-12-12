<script setup lang="ts">
export interface Param {
  name: string
  type: string
  required?: boolean
  description: string
}
defineProps<{ params: Param[]; title?: string }>()
const { tr } = useDevPortal()
</script>

<template>
  <div class="my-4">
    <p v-if="title" class="mb-1.5 text-[12.5px] font-normal text-ink-700">{{ title }}</p>
    <div class="overflow-x-auto rounded-card border border-line">
      <table class="w-full min-w-[520px] text-[12.5px]">
        <!-- Quiet, but there: without a header row the page's Markdown has
             no table header and its first parameter becomes one. -->
        <thead>
          <tr class="border-b border-line-row text-left text-[12px] text-ink-faint">
            <th class="w-[30%] px-3 py-2 font-normal">{{ tr('Name', 'Nombre') }}</th>
            <th class="px-3 py-2 font-normal">{{ tr('Description', 'Descripción') }}</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-line-row">
          <tr v-for="param in params" :key="param.name" class="align-top">
            <td class="w-[30%] px-3 py-2">
              <code class="font-mono text-[12px] text-ink-900">{{ param.name }}</code>
              <p class="mt-0.5 tabular-nums text-[11.5px] text-ink-faint">
                {{ param.type }}<span v-if="param.required" class="text-danger-text"> · {{ tr('required', 'obligatorio') }}</span>
              </p>
            </td>
            <td class="px-3 py-2 leading-relaxed text-ink-muted2">
              <!-- eslint-disable-next-line vue/no-v-html -- authored copy, not user input -->
              <span v-html="param.description" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

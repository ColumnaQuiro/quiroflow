<template>
  <!-- Mirrors DashboardBody's layout so nothing jumps when the data lands. -->
  <div class="flex animate-pulse flex-col gap-[26px]" aria-hidden="true">
    <div class="flex gap-6 border-b border-line pb-6">
      <div v-for="i in 4" :key="i" class="h-[52px] flex-1 rounded-ctl bg-surface-subtle" />
    </div>
    <div class="grid gap-x-14 gap-y-8 xl:grid-cols-[minmax(0,1fr)_330px]">
      <div class="h-[268px] rounded-ctl bg-surface-subtle" />
      <div class="h-[160px] rounded-ctl bg-surface-subtle" />
    </div>
  </div>
</template>

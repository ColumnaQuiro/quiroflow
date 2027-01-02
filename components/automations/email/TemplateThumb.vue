<template>
  <!-- A page with a header and three lines: which template it is, the name says. -->
  <span aria-hidden="true" class="flex h-[58px] w-[46px] shrink-0 flex-col overflow-hidden rounded-[6px] border border-line bg-surface">
    <span class="h-3.5 bg-surface-subtle" />
    <span class="flex flex-1 flex-col justify-center gap-[5px] px-[7px]">
      <span v-for="i in 3" :key="i" class="h-[2px] rounded-full bg-line" />
    </span>
  </span>
</template>

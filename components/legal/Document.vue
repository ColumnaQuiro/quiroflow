<script setup lang="ts">
// One legal text: numbered sections of paragraphs and lists. /legal/terms and
// /legal/dpa hold the words, already in the reader's language; this draws them.
export interface LegalSection {
  id: string
  title: string
  /** A string is a paragraph, an array is a list. */
  body: (string | string[])[]
}

defineProps<{ title: string; updated: string; intro: string; sections: LegalSection[] }>()
</script>

<template>
  <div class="min-h-screen bg-surface-page">
    <div class="mx-auto max-w-[760px] px-4 py-12 sm:px-6 sm:py-16">
      <div class="flex items-center justify-between gap-4">
        <NuxtLink to="/" class="text-[13px] font-normal text-brand-text hover:text-brand-hover">&larr; QuiroFlow</NuxtLink>
        <AuthLangToggle />
      </div>

      <h1 class="mt-8 text-2xl font-semibold text-ink-900">{{ title }}</h1>
      <p class="mt-1 text-[13px] text-ink-faint">{{ updated }}</p>
      <p class="mt-6 text-[14px] leading-relaxed text-ink-700">{{ intro }}</p>

      <section class="mt-8 space-y-8 text-[13.5px] leading-relaxed text-ink-700">
        <div v-for="s in sections" :id="s.id" :key="s.id" class="scroll-mt-6" data-cy="legal-section">
          <h2 class="text-[15px] font-semibold text-ink-900">{{ s.title }}</h2>
          <template v-for="(part, i) in s.body" :key="i">
            <p v-if="typeof part === 'string'" class="mt-2">{{ part }}</p>
            <ul v-else class="mt-2 list-disc space-y-1.5 pl-5">
              <li v-for="(item, j) in part" :key="j">{{ item }}</li>
            </ul>
          </template>
        </div>
        <slot />
      </section>
    </div>
  </div>
</template>

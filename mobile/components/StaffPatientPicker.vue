<script setup lang="ts" generic="T extends { id: string; first_name: string; last_name: string | null; date_of_birth?: string | null }">
// Find another patient: a search box and the people it finds, each a row.
// The same search as everywhere else (usePatientSearch): name, phone, email
// or DNI. `select` is what the caller needs of the person chosen.
const props = defineProps<{ select: string; exclude: () => Iterable<string | null | undefined>; label: string; cy: string }>()
const emit = defineEmits<{ pick: [person: T] }>()
const t = useT()
const query = ref('')
const { results, searching } = usePatientSearch<T>(query, { select: props.select, exclude: props.exclude, anyField: true, limit: 12 })
</script>

<template>
  <div>
    <input
      v-model="query"
      type="search"
      autocomplete="off"
      autocapitalize="words"
      :aria-label="label"
      :placeholder="t('Name, phone, email or DNI', 'Nombre, teléfono, correo o DNI')"
      class="h-11 w-full rounded-ctl border border-line-control bg-surface px-3 text-ink-900 placeholder:text-ink-faint2 focus:border-ink-500 focus:outline-none"
      :data-cy="`${cy}-search`"
    />
    <ul v-if="results.length" class="pt-1">
      <li v-for="p in results" :key="p.id" class="border-b border-line-divider last:border-b-0">
        <button type="button" class="flex min-h-11 w-full items-center gap-3 py-2 text-left active:bg-surface-subtle" :data-cy="`${cy}-result`" @click="emit('pick', p)">
          <span class="min-w-0 flex-1 truncate text-[15px] text-ink-900 pii">{{ fullNameOf(p) }}</span>
          <span v-if="patientAge(p.date_of_birth) !== null" class="shrink-0 text-[13px] tabular-nums text-ink-muted">{{ t(`${patientAge(p.date_of_birth)} years`, `${patientAge(p.date_of_birth)} años`) }}</span>
        </button>
      </li>
    </ul>
    <p v-else-if="query.trim() && !searching" class="pt-3 text-[14px] text-ink-muted">{{ t('Nobody found.', 'No se ha encontrado a nadie.') }}</p>
    <!-- Before anything is typed: whoever the caller thinks it will be. -->
    <slot v-else-if="!query.trim()" />
  </div>
</template>

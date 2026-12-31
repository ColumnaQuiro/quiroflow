<script setup lang="ts">
// "Nuevo mensaje", in the Inbox's header: who to write to. Choosing somebody
// opens their conversation, or an empty one, where the message box says which
// channel it goes on (useInboxChannel).
export interface NewMessagePatient { id: string; first_name: string; last_name: string | null }

const emit = defineEmits<{ pick: [patient: NewMessagePatient] }>()
const t = useT()
const supabase = useSupabaseClient()

const open = ref(false)
const query = ref('')
const root = ref<HTMLElement | null>(null)
const { results } = usePatientSearch<NewMessagePatient>(query, { limit: 20 })
// Bounded on purpose: what the empty box shows. Typing asks the database.
const first = ref<NewMessagePatient[]>([])
onMounted(async () => {
  const { data, error } = await supabase.from('patients').select('id, first_name, last_name').order('first_name').limit(20)
  if (error) throw error
  first.value = data ?? []
})
const shown = computed(() => (query.value.trim() ? results.value : first.value))

function onClickOutside(e: MouseEvent) {
  if (root.value && !root.value.contains(e.target as Node)) open.value = false
}
onMounted(() => document.addEventListener('click', onClickOutside))
onUnmounted(() => document.removeEventListener('click', onClickOutside))

function pick(p: NewMessagePatient) {
  open.value = false
  query.value = ''
  emit('pick', p)
}
</script>

<template>
  <div ref="root" class="relative shrink-0" @keydown.esc="open = false">
    <UiBtn variant="secondary" data-cy="inbox-new" :aria-expanded="open" aria-haspopup="dialog" @click="open = !open">{{ t('New message', 'Nuevo mensaje') }}</UiBtn>
    <div v-if="open" class="absolute right-0 top-[calc(100%+4px)] z-30 w-72 max-w-[calc(100vw-2rem)] rounded-card border border-line bg-surface p-2 shadow-popover">
      <UiInput
        v-model="query"
        type="search"
        autocomplete="off"
        name="search"
        data-1p-ignore
        data-lpignore="true"
        autofocus
        :aria-label="t('Search patients', 'Buscar pacientes')"
        :placeholder="t('Search patients…', 'Buscar pacientes…')"
        class="w-full"
      />
      <ul class="mt-1 max-h-64 overflow-y-auto">
        <li v-for="p in shown" :key="p.id">
          <button type="button" class="flex min-h-9 touch:min-h-11 w-full items-center rounded-ctlSm px-2.5 text-left text-[14px] text-ink-700 hover:bg-surface-subtle" @click="pick(p)">
            <span class="pii">{{ p.first_name }} {{ p.last_name ?? '' }}</span>
          </button>
        </li>
        <li v-if="shown.length === 0" class="px-2.5 py-2 text-[13px] text-ink-faint">{{ t('No matches', 'Sin coincidencias') }}</li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { BellTask } from '../../utils/bellTasks'

// "Pasar a otra persona": who takes it. A chat goes to a person, because the
// Inbox assigns a conversation to one; anything else can go to a role too.
const props = defineProps<{ tasks: BellTask[] }>()
const emit = defineEmits<{ done: [] }>()
const t = useT()
const bell = useBell()
const { people, roleOptions, loadAssignees } = useTaskAssignees()
onMounted(loadAssignees)
const others = computed(() => people.value.filter((p) => p.value !== `member:${bell.me.value}`))
const isChat = computed(() => props.tasks.some((x) => x.kind === 'chat'))
const to = ref('')
const saving = ref(false)
async function save() {
  if (!to.value || saving.value) return
  saving.value = true
  const ok = await bell.reassign(props.tasks.map((x) => x.id), to.value)
  saving.value = false
  if (ok) emit('done')
}
</script>

<template>
  <form class="flex flex-col gap-4" data-cy="bell-pass-form" @submit.prevent="save">
    <UiField :label="t('Who takes it', 'Quién se encarga')">
      <UiSelect v-model="to" class="w-full" required data-cy="bell-pass-to">
        <option value="" disabled>{{ t('Choose', 'Elige') }}</option>
        <optgroup :label="t('People', 'Personas')"><option v-for="o in others" :key="o.value" :value="o.value">{{ o.label }}</option></optgroup>
        <optgroup v-if="roleOptions.length && !isChat" :label="t('Everyone in a role', 'Todo un rol')"><option v-for="o in roleOptions" :key="o.value" :value="o.value">{{ o.label }}</option></optgroup>
      </UiSelect>
    </UiField>
    <div class="flex justify-end pb-1"><UiBtn type="submit" variant="primary" :disabled="!to" :loading="saving" data-cy="bell-pass-save">{{ t('Pass on', 'Pasar') }}</UiBtn></div>
  </form>
</template>

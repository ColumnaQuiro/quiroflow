<script setup lang="ts">
import type { BellTarget, BellTask } from '../../utils/bellTasks'

// "Tareas y avisos": what the web shows in its side panel, as a screen of
// its own behind the bell on My Day (components/bell/BellLists.vue, shared).
definePageMeta({ layout: 'practitioner' })

const user = useSupabaseUser()
watch(user, (u) => { if (!u) navigateTo('/login') }, { immediate: true })

const t = useT()
const router = useRouter()
const { context, can } = usePractitionerContext()
const { privacy } = usePrivacyMode()
const { show, hide } = useBell()
// Open while on screen, which is what keeps the lists fresh. Once the person
// is known: on a cold start the screen is up before their team record is.
watch(() => context.value?.teamMemberId, (id) => { if (id) show() }, { immediate: true })
onBeforeUnmount(hide)

function go(target: BellTarget) {
  if (target.type === 'chat') {
    if (can('inbox_access')) {
      pendingConversationKey.value = target.key
      return navigateTo('/inbox')
    }
    return /^[0-9a-f-]{36}$/.test(target.key) ? navigateTo(`/patients/${target.key}`) : undefined
  }
  if (target.type === 'patient') return navigateTo(`/patients/${target.id}`)
  // Leads and Reputación are the web's: the app has the conversation and the record.
  if (target.type === 'lead') {
    if (!can('inbox_access')) return
    pendingConversationKey.value = `lead:${target.id}`
    return navigateTo('/inbox')
  }
  if (target.type === 'ratings') return target.patientId ? navigateTo(`/patients/${target.patientId}`) : undefined
  if (target.type === 'calendar') return navigateTo({ path: '/calendar', query: { day: target.date, practitioner: target.practitionerId } })
  return navigateTo(`/${target.type}`)
}

const menuFor = ref<BellTask[] | null>(null)
const passing = ref<BellTask[] | null>(null)
const creating = ref(false)
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-surface-page" data-cy="bell-screen">
    <AppPageHeader :title="t('Tasks and notices', 'Tareas y avisos')" back lip="none" @back="router.back()" />
    <div class="mx-auto flex min-h-0 w-full max-w-[760px] flex-1 flex-col">
      <BellLists app :privacy="privacy" @go="go" @menu="(tasks) => (menuFor = tasks)" @create="creating = true" />
    </div>
    <AppSheet v-if="menuFor" :label="t('Task', 'Tarea')" gap="1" cy="bell-menu-sheet" @close="menuFor = null">
      <BellMenuItems app :tasks="menuFor" @close="menuFor = null" @pass="(tasks) => (passing = tasks)" />
    </AppSheet>
    <AppSheet v-if="passing" :label="t('Pass to somebody else', 'Pasar a otra persona')" @close="passing = null">
      <h2 class="text-[18px] font-semibold text-ink-900">{{ t('Pass to somebody else', 'Pasar a otra persona') }}</h2>
      <BellPassForm :tasks="passing" @done="passing = null" />
    </AppSheet>
    <AppSheet v-if="creating" :label="t('New task', 'Nueva tarea')" cy="bell-new-sheet" @close="creating = false">
      <h2 class="text-[18px] font-semibold text-ink-900">{{ t('New task', 'Nueva tarea') }}</h2>
      <BellTaskForm @done="creating = false" />
    </AppSheet>
  </div>
</template>

<script setup lang="ts">
import type { BellTarget, BellTask } from '../../utils/bellTasks'

// The web's side panel (canvas option B): beside the page, which stays usable
// at its left, so a task opens its patient or its chat without closing the
// list. Below lg there is no room for both: it covers the page, and opening
// something closes it.
const { hide } = useBell()
const { can } = usePermission()
const store = useAccountStore()
const router = useRouter()
const t = useT()

function go(target: BellTarget) {
  if (window.matchMedia('(max-width: 1023px)').matches) hide()
  if (target.type === 'chat') {
    // Without the Inbox, a patient's conversation is reached from their record.
    // `again`, so that a chat already opened from here opens once more after
    // the person went to another one inside the Inbox.
    if (can('inbox_access')) return navigateTo({ path: '/inbox', query: { open: target.key, ...(router.currentRoute.value.path === '/inbox' ? { again: Date.now() } : {}) } })
    return /^[0-9a-f-]{36}$/.test(target.key) ? navigateTo(`/patients/${target.key}`) : undefined
  }
  if (target.type === 'patient') return navigateTo(`/patients/${target.id}`)
  if (target.type === 'lead') return navigateTo(`/growth/leads?lead=${target.id}`)
  if (target.type === 'ratings') return store.isOwner || !target.patientId ? navigateTo('/growth/reputation') : navigateTo(`/patients/${target.patientId}`)
  if (target.type === 'calendar') return navigateTo(`/calendar?date=${target.date}`)
  return navigateTo(`/${target.type}`)
}

// --------------------------------------------------------------------- the ⋯
// Drawn over the page rather than in the row: the list scrolls, and would
// cut off the menu of its last rows. Up when there is no room below.
const menuFor = ref<BellTask[] | null>(null)
const menuStyle = ref<Record<string, string>>({})
const menu = ref<HTMLElement | null>(null)
let opener: HTMLElement | null = null
const MENU_HEIGHT = 300
function openMenu(tasks: BellTask[], at: HTMLElement) {
  if (menuFor.value && opener === at) return closeMenu()
  opener = at
  const r = at.getBoundingClientRect()
  const up = r.bottom + MENU_HEIGHT > window.innerHeight
  menuStyle.value = { right: `${Math.max(8, window.innerWidth - r.right)}px`, ...(up ? { bottom: `${window.innerHeight - r.top + 4}px` } : { top: `${r.bottom + 4}px` }) }
  menuFor.value = tasks
}
function closeMenu(refocus = false) {
  menuFor.value = null
  if (refocus) opener?.focus()
}
function onPointerDown(e: PointerEvent) {
  const at = e.target as Node
  if (menuFor.value && !menu.value?.contains(at) && !opener?.contains(at)) closeMenu()
}
const passing = ref<BellTask[] | null>(null)
const creating = ref(false)
function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  if (menuFor.value) closeMenu(true)
}
onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown)
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown)
  document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <aside
    class="absolute inset-0 z-30 flex flex-col bg-surface lg:static lg:z-auto lg:w-[380px] lg:shrink-0 lg:border-l lg:border-line"
    :aria-label="t('Tasks and notices', 'Tareas y avisos')"
    data-cy="bell-panel"
  >
    <BellLists @go="go" @menu="openMenu" @create="creating = true" @close="hide" />
    <Teleport to="body">
      <div v-if="menuFor" ref="menu" class="fixed z-40 w-[250px] rounded-card border border-line bg-surface p-1 shadow-popover" :style="menuStyle">
        <BellMenuItems :tasks="menuFor" @close="closeMenu()" @pass="(tasks) => (passing = tasks)" />
      </div>
    </Teleport>
    <UiModal v-if="creating" :title="t('New task', 'Nueva tarea')" size="sm" keep-on-backdrop @close="creating = false"><BellTaskForm @done="creating = false" /></UiModal>
    <UiModal v-if="passing" :title="t('Pass to somebody else', 'Pasar a otra persona')" size="sm" @close="passing = null"><BellPassForm :tasks="passing" @done="passing = null" /></UiModal>
  </aside>
</template>

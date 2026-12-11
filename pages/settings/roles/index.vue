<script setup lang="ts">
import { displayRoleDescription, displayRoleName, roleNameTaken, permissionsWithDefaults, type RolePermissions } from '~/utils/rolePermissions'

// Every role at a glance: what it is for, who holds it, and the handful of
// permissions that tell it apart from the others. The old page was a bare
// list of names, so choosing a role for someone meant opening each one and
// reading thirty switches.
//
// «Lujo y simplicidad» (canvas Ajustes 4, 11 Dec 2026): one hairline row per
// role -- its name, what it is for in the «i», who has it, «Fijo» in plain
// text for the owner's. The side-by-side comparison table is gone; its route
// comes back here.

const supabase = useSupabaseClient()
const store = useAccountStore()
const router = useRouter()
const t = useT()
const { showToast } = useToast()

interface RoleRow {
  id: string
  name: string
  is_system: boolean
  description: string | null
  permissions: RolePermissions
}
interface Member {
  id: string
  full_name: string
  role_id: string | null
}

const roles = ref<RoleRow[]>([])
const members = ref<Member[]>([])
const ready = ref(false)

async function load() {
  const [r, m] = await Promise.all([
    supabase.from('account_roles').select('id, name, is_system, description, permissions').order('is_system', { ascending: false }).order('name'),
    supabase.from('team_members').select('id, full_name, role_id').is('deleted_at', null).order('full_name'),
  ])
  roles.value = ((r.data ?? []) as any[]).map((row) => ({ ...row, permissions: permissionsWithDefaults(row.permissions) }))
  members.value = (m.data ?? []) as Member[]
  ready.value = true
}
onMounted(load)

const membersByRole = computed(() => {
  const map = new Map<string, Member[]>()
  for (const m of members.value) {
    if (!m.role_id) continue
    map.set(m.role_id, [...(map.get(m.role_id) ?? []), m])
  }
  return map
})

// --- New role -------------------------------------------------------------------
const newOpen = ref(false)
const newName = ref('')
const copyFrom = ref<string>('')
const creating = ref(false)
const newTried = ref(false)

function openNew() {
  newName.value = ''
  // Starting from a real role is the common case -- "like Front Desk, plus
  // reports" -- and an empty role opens to thirty switches all off.
  copyFrom.value = roles.value.find((r) => r.name === 'Front Desk')?.id ?? roles.value.find((r) => !r.is_system)?.id ?? ''
  newTried.value = false
  newOpen.value = true
}

const nameEmpty = computed(() => !newName.value.trim())
const nameTaken = computed(() => roleNameTaken(newName.value, roles.value))

async function createRole() {
  newTried.value = true
  if (nameEmpty.value || nameTaken.value) return
  creating.value = true
  const source = roles.value.find((r) => r.id === copyFrom.value)
  const { data, error } = await supabase
    .from('account_roles')
    .insert({ account_id: store.accountId!, name: newName.value.trim().replace(/\s+/g, ' '), permissions: (source?.permissions ?? {}) as any })
    .select('id')
    .single()
  creating.value = false
  if (error) {
    // The database refuses a duplicate name too (another tab, another
    // admin); say it the same way the check above does.
    if (error.code === '23505') {
      await load()
      return
    }
    showToast(error.message, 'error', 8000)
    return
  }
  newOpen.value = false
  router.push(`/settings/roles/${data.id}`)
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '·'
}
function describe(r: RoleRow) {
  return displayRoleDescription(r.name, r.description, t)
}
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Roles and permissions', 'Roles y permisos')" />

    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col" data-cy="roles-page" :data-ready="ready ? 'true' : undefined">
          <div class="flex items-center gap-3">
            <h2 class="hidden flex-1 text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Roles and permissions', 'Roles y permisos') }}</h2>
            <UiBtn variant="primary" class="ml-auto" data-cy="roles-new" @click="openNew">
              {{ t('New role', 'Nuevo rol') }}
            </UiBtn>
          </div>
          <p class="mt-1.5 text-[13.5px] text-ink-muted">
            {{ t('A role is a set of permissions. Each person is given one from their page in', 'Un rol es un conjunto de permisos. Se asigna a cada persona desde su ficha en') }}
            <NuxtLink to="/settings/team" class="text-ink-900 underline decoration-line-control underline-offset-[3px]">{{ t('Team', 'Equipo') }}</NuxtLink>.
            {{ t('Owners can do everything, whatever role they have.', 'Los propietarios lo pueden todo, tengan el rol que tengan.') }}
          </p>

          <section aria-labelledby="h-roles" class="mt-5">
            <h3 id="h-roles" class="sr-only">{{ t('Roles', 'Roles') }}</h3>
            <div v-if="!ready" aria-hidden="true">
              <div v-for="i in 3" :key="i" class="flex h-[60px] items-center gap-4 border-t border-line-row">
                <UiSkeleton class="h-3.5 w-48 rounded-ctlSm" />
              </div>
            </div>
            <NuxtLink
              v-for="(r, i) in roles"
              v-else
              :key="r.id"
              :to="`/settings/roles/${r.id}`"
              data-cy="role-card"
              :data-role-name="r.name"
              class="flex min-h-[60px] items-center gap-4 border-t border-line-row py-2.5 hover:bg-surface-subtle"
              :class="i === roles.length - 1 ? 'border-b' : ''"
            >
              <span class="flex min-w-0 flex-1 items-center gap-1">
                <span class="text-[14.5px] text-ink-900" data-cy="role-card-name">{{ displayRoleName(r.name, t) }}</span>
                <SettingsInfoTip v-if="describe(r)" :text="describe(r)" @click.prevent />
              </span>
              <span class="flex items-center gap-2" data-cy="role-card-people">
                <span class="flex -space-x-1.5">
                  <span
                    v-for="m in (membersByRole.get(r.id) ?? []).slice(0, 4)"
                    :key="m.id"
                    :title="m.full_name"
                    class="inline-flex h-7 w-7 items-center justify-center rounded-full border-2 border-surface bg-chip-bg text-[11px] font-medium text-ink-700"
                    data-cy="role-card-avatar"
                  >{{ initials(m.full_name) }}</span>
                </span>
                <span v-if="(membersByRole.get(r.id) ?? []).length" class="text-[13.5px] text-ink-500" data-cy="role-card-count">{{ (membersByRole.get(r.id) ?? []).length === 1 ? t('1 person', '1 persona') : t(`${(membersByRole.get(r.id) ?? []).length} people`, `${(membersByRole.get(r.id) ?? []).length} personas`) }}</span>
                <span v-else class="text-[13.5px] text-ink-500" data-cy="role-card-count">{{ t('Nobody has this role', 'Nadie tiene este rol') }}</span>
              </span>
              <span class="w-10 text-right text-[13.5px] text-ink-500">{{ r.is_system ? t('Fixed', 'Fijo') : '' }}</span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-faint3" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
            </NuxtLink>
          </section>
        </div>
      </div>
    </div>

    <UiConfirmDialog
      v-if="newOpen"
      :title="t('New role', 'Nuevo rol')"
      :confirm-label="creating ? t('Creating…', 'Creando…') : t('Create and edit', 'Crear y editar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="creating"
      @confirm="createRole"
      @cancel="newOpen = false"
    >
      <form class="flex flex-col gap-4" data-cy="role-new-form" @submit.prevent="createRole">
        <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
          {{ t('Name', 'Nombre') }}
          <input
            v-model="newName"
            data-cy="role-new-name"
            type="text"
            maxlength="60"
            autocomplete="off"
            class="h-9 touch:h-11 rounded-ctl border bg-surface px-3 text-[15px] font-normal text-ink-900 focus:border-ink-500 focus:outline-none"
            :class="newTried && (nameEmpty || nameTaken) ? 'border-danger-text' : 'border-line-control'"
            :aria-invalid="newTried && (nameEmpty || nameTaken) ? 'true' : undefined"
            aria-describedby="role-new-name-error"
          />
          <span v-if="newTried && nameEmpty" id="role-new-name-error" class="text-[12.5px] font-normal text-danger-text" data-cy="role-new-error">{{ t('A role needs a name.', 'El rol necesita un nombre.') }}</span>
          <span v-else-if="nameTaken" id="role-new-name-error" class="text-[12.5px] font-normal text-danger-text" data-cy="role-new-error">
            {{ t(`"${displayRoleName(nameTaken.name, t)}" already exists. Choose another name, for example "${newName.trim()} (afternoons)".`, `«${displayRoleName(nameTaken.name, t)}» ya existe. Elige otro nombre, por ejemplo «${newName.trim()} de tarde».`) }}
          </span>
        </label>
        <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
          {{ t('Start with the permissions of', 'Empezar con los permisos de') }}
          <select
            v-model="copyFrom"
            data-cy="role-new-copy"
            class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[15px] font-normal text-ink-900 focus:border-ink-500 focus:outline-none"
          >
            <option v-for="r in roles" :key="r.id" :value="r.id">{{ displayRoleName(r.name, t) }}</option>
            <option value="">{{ t('None', 'Ninguno') }}</option>
          </select>
          <span class="text-[12.5px] font-normal leading-snug text-ink-muted">{{ t('You adjust them afterwards. "None" starts with no permissions.', 'Luego los ajustas. «Ninguno» empieza sin permisos.') }}</span>
        </label>
      </form>
    </UiConfirmDialog>
  </div>
</template>

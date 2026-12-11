<script setup lang="ts">
import {
  displayRoleDescription,
  displayRoleName,
  permissionGroups,
  roleNameTaken,
  rowValue,
  setFinancialsMode,
  INCLUDED_BY,
  permissionsWithDefaults,
  type BooleanPermissionKey,
  type FinancialsMode,
  type PermissionGroup,
  type PermissionRow,
  type RolePermissions,
} from '~/utils/rolePermissions'

// One role, in «lujo y simplicidad» (canvas Ajustes 4, approved 11 Dec 2026):
// its name and description, who holds it in a line under the title, and every
// permission -- none dropped, only regrouped -- in six tabs: Qué ve (with the
// two Informes switches), Pacientes, Notas clínicas, Dinero, Comunicación and
// Ajustes. Duplicate and delete are in the ⋯ beside the name.
//
// Saved as it is changed, like the rest of the redesigned settings: a switch
// or a choice at once, the name and description when they are left. A change
// that would lock the editor out of this very page still asks first.

const supabase = useSupabaseClient()
const store = useAccountStore()
const route = useRoute()
const router = useRouter()
const t = useT()
const { showToast } = useToast()
const { can } = usePermission()
const roleId = route.params.id as string

interface Member {
  id: string
  full_name: string
}

const loaded = ref(false)
const missing = ref(false)
const isSystem = ref(false)
const storedName = ref('')
const storedDescription = ref('')
const nameDraft = ref('')
const description = ref('')
// What is stored. Each change is written from a copy and only replaces this
// once the database has it.
const permissions = ref<RolePermissions | null>(null)
const members = ref<Member[]>([])
const pendingInvites = ref(0)
const otherRoles = ref<{ id: string; name: string; is_system: boolean }[]>([])

async function load() {
  const [r, m, all, inv] = await Promise.all([
    supabase.from('account_roles').select('id, name, description, is_system, permissions').eq('id', roleId).maybeSingle(),
    supabase.from('team_members').select('id, full_name').eq('role_id', roleId).is('deleted_at', null).order('full_name'),
    supabase.from('account_roles').select('id, name, is_system').order('is_system', { ascending: false }).order('name'),
    // Readable only with the Team permission (the invites policy); without
    // it this is 0, and delete_account_role moves them regardless.
    supabase.from('account_invites').select('id', { count: 'exact', head: true }).eq('role_id', roleId).is('accepted_at', null),
  ])
  if (r.error || !r.data) {
    missing.value = true
    loaded.value = true
    return
  }
  isSystem.value = r.data.is_system
  storedName.value = r.data.name
  storedDescription.value = r.data.description ?? ''
  // Showing the stored English name for a default role would read as a
  // different role to a Spanish-speaking owner; the input shows it translated
  // until someone actually types a new name.
  nameDraft.value = displayRoleName(r.data.name, t)
  description.value = r.data.description ?? ''
  permissions.value = permissionsWithDefaults(r.data.permissions)
  members.value = (m.data ?? []) as Member[]
  otherRoles.value = ((all.data ?? []) as { id: string; name: string; is_system: boolean }[]).filter((x) => x.id !== roleId)
  pendingInvites.value = inv.count ?? 0
  loaded.value = true
}
onMounted(load)

// --- Tabs: the seven groups as six, Informes inside Qué ve ------------------------------
const TABS = computed(() => {
  const all = permissionGroups(t)
  const reports = all.find((g) => g.id === 'informes')
  return all
    .filter((g) => g.id !== 'informes')
    .map((g) => ({ ...g, title: g.id === 'pacientes' ? t('Patients', 'Pacientes') : g.id === 'notas' ? t('Clinical notes', 'Notas clínicas') : g.id === 'comunicacion' ? t('Communication', 'Comunicación') : g.id === 'ajustes' ? t('Settings', 'Ajustes') : g.title, extra: g.id === 'ver' ? reports : undefined }))
})
const tab = computed(() => {
  const id = route.hash.replace('#', '')
  if (id === 'informes') return 'ver'
  return TABS.value.some((g) => g.id === id) ? id : 'ver'
})
const current = computed<(PermissionGroup & { extra?: PermissionGroup }) | undefined>(() => TABS.value.find((g) => g.id === tab.value))
function openTab(id: string) {
  router.replace({ hash: id === 'ver' ? '' : `#${id}` })
}

// --- Saving as it changes -------------------------------------------------------------
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')
const isMine = computed(() => !!store.teamMember && members.value.some((m) => m.id === store.teamMember!.id))

async function write(values: { name?: string; description?: string | null; permissions?: RolePermissions }) {
  saveState.value = 'saving'
  const { error } = await supabase.from('account_roles').update(values as any).eq('id', roleId).select('id').single()
  if (error) {
    saveState.value = 'error'
    if (error.code === '23505') showToast(t(`A role called "${values.name}" already exists.`, `Ya hay un rol llamado «${values.name}».`), 'error', 8000)
    else showToast(error.message, 'error', 8000)
    return false
  }
  saveState.value = 'saved'
  // Permissions are read from the store everywhere in the app; after
  // changing their own role, the viewer should get the new ones now rather
  // than on their next full page load.
  if (isMine.value) await store.load()
  return true
}

const typedName = computed(() => (nameDraft.value === displayRoleName(storedName.value, t) ? storedName.value : nameDraft.value.trim().replace(/\s+/g, ' ')))
const nameEmpty = computed(() => !nameDraft.value.trim())
const nameTaken = computed(() => (typedName.value !== storedName.value ? roleNameTaken(typedName.value, otherRoles.value) : null))
async function saveName() {
  if (isSystem.value || nameEmpty.value || nameTaken.value || typedName.value === storedName.value) return
  const name = typedName.value
  if (await write({ name })) storedName.value = name
}
async function saveDescription() {
  const value = description.value.trim()
  if (isSystem.value || value === storedDescription.value.trim()) return
  if (await write({ description: value || null })) storedDescription.value = value
}

// "See visit notes" includes "See progress", "Communication and Growth"
// includes "See leads" (INCLUDED_BY): while the including switch is on, the
// included one shows as on and cannot be switched off -- an off switch there
// would say something untrue.
function includedBy(row: PermissionRow) {
  if (row.kind !== 'toggle' || !permissions.value) return false
  const parent = INCLUDED_BY[row.key]
  return !!parent && permissions.value[parent] === true
}
function permValue(row: PermissionRow) {
  if (includedBy(row)) return true
  return permissions.value ? rowValue(permissions.value, row) : false
}
// Would this take away the viewer's own way back into this page? Owners
// pass every check whatever their role says, so it cannot lock them out.
function locksMeOut(next: RolePermissions) {
  if (!isMine.value || store.isOwner || !permissions.value) return false
  const before = permissions.value
  return (before.roles_admin && !next.roles_admin) || (before.settings_access && !next.settings_access)
}
const pendingPerms = ref<RolePermissions | null>(null)
function setValue(row: PermissionRow, value: string | boolean) {
  if (!permissions.value || isSystem.value) return
  const p: RolePermissions = JSON.parse(JSON.stringify(permissions.value))
  // Turning on the including switch stores the included one too, so the
  // stored role says what is in force.
  if (row.kind === 'toggle' && value === true) {
    for (const [child, parent] of Object.entries(INCLUDED_BY)) if (parent === row.key) p[child as BooleanPermissionKey] = true
  }
  if (row.kind === 'toggle') p[row.key] = value === true
  else if (row.key === 'financials') setFinancialsMode(p, value as FinancialsMode)
  else (p as unknown as Record<string, string>)[row.key] = value as string
  if (locksMeOut(p)) {
    pendingPerms.value = p
    return
  }
  savePermissions(p)
}
async function savePermissions(p: RolePermissions) {
  const lockingOut = locksMeOut(p)
  pendingPerms.value = null
  if (!(await write({ permissions: p }))) return
  permissions.value = p
  if (lockingOut) router.push('/dashboard')
}

// --- Duplicate ----------------------------------------------------------------------
const duplicating = ref(false)
async function duplicate() {
  if (!permissions.value) return
  duplicating.value = true
  const base = t(`${displayRoleName(storedName.value, t)} (copy)`, `${displayRoleName(storedName.value, t)} (copia)`)
  const taken = [...otherRoles.value, { id: roleId, name: storedName.value, is_system: isSystem.value }]
  let name = base
  for (let n = 2; roleNameTaken(name, taken); n++) name = `${base} ${n}`
  const { data, error } = await supabase
    .from('account_roles')
    .insert({ account_id: store.accountId!, name, description: storedDescription.value.trim() || null, permissions: permissions.value as any })
    .select('id')
    .single()
  duplicating.value = false
  if (error) {
    showToast(error.message, 'error', 8000)
    return
  }
  showToast(t(`${name} created.`, `${name} creado.`))
  // A new page for the copy: navigateTo re-runs this page's setup.
  await navigateTo(`/settings/roles/${data.id}`)
}

// --- Delete -----------------------------------------------------------------------
// People first: a role deleted from under someone leaves them with no role at
// all, and no role is no permissions -- the next page load shows them an empty
// app. delete_account_role moves them (and pending invites) in the same
// transaction as the delete.
const deleteOpen = ref(false)
const deleting = ref(false)
const moveTo = ref('')
const moveTargets = computed(() => otherRoles.value.filter((r) => !r.is_system))
const hasHolders = computed(() => members.value.length > 0 || pendingInvites.value > 0)
const deleteBlocked = computed(() => {
  if (!hasHolders.value) return ''
  if (!can('team_admin')) return t('Moving people to another role needs the Team permission. Ask an owner or a team admin.', 'Pasar a personas a otro rol necesita el permiso de Equipo. Pídeselo a un propietario o a quien lleve el equipo.')
  if (isMine.value && !store.isOwner) return t('You have this role yourself, and only an owner can change your role.', 'Tienes este rol tú mismo, y solo un propietario puede cambiarte de rol.')
  if (moveTargets.value.length === 0) return t('There is no other role to move them to. Create one first.', 'No hay otro rol al que pasarlas. Crea uno antes.')
  return ''
})

function openDelete() {
  moveTo.value = moveTargets.value.find((r) => r.name === 'Front Desk')?.id ?? moveTargets.value[0]?.id ?? ''
  deleteOpen.value = true
}

async function remove() {
  deleting.value = true
  const { error } = await supabase.rpc('delete_account_role', { p_role_id: roleId, p_move_to_role_id: hasHolders.value ? moveTo.value : undefined })
  deleting.value = false
  if (error) {
    showToast(error.message, 'error', 8000)
    return
  }
  deleteOpen.value = false
  showToast(t('Role deleted', 'Rol eliminado'))
  router.push('/settings/roles')
}

const shownTitle = computed(() => displayRoleName(storedName.value, t))
const peopleLabel = computed(() => {
  const n = members.value.length
  if (n === 0) return t('Nobody has this role yet', 'Nadie tiene este rol todavía')
  return n === 1 ? t('1 person has this role', '1 persona con este rol') : t(`${n} people have this role`, `${n} personas con este rol`)
})
const holdersSentence = computed(() => {
  const names = members.value.map((m) => m.full_name)
  const people = names.length === 0 ? '' : names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')}…`
  const parts: string[] = []
  if (names.length) parts.push(names.length === 1 ? t(`1 person: ${people}`, `1 persona: ${people}`) : t(`${names.length} people: ${people}`, `${names.length} personas: ${people}`))
  if (pendingInvites.value) parts.push(t(`${pendingInvites.value} pending invite${pendingInvites.value === 1 ? '' : 's'}`, `${pendingInvites.value} invitación${pendingInvites.value === 1 ? '' : 'es'} pendiente${pendingInvites.value === 1 ? '' : 's'}`))
  return parts.join(t(' and ', ' y '))
})
const descriptionPlaceholder = computed(() => displayRoleDescription(storedName.value, null, t) ?? '')

const inputClass = 'h-9 w-full rounded-ctl border bg-surface px-3 text-[14.5px] text-ink-900 focus:border-ink-500 focus:outline-none disabled:bg-surface-subtle disabled:text-ink-muted touch:h-11'
</script>

<template>
  <div class="relative flex h-full flex-col">
    <PageHeader :title="t('Roles and permissions', 'Roles y permisos')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-32 sm:px-6 sm:pt-6">
        <UiEmptyState v-if="loaded && missing" class="min-w-0 flex-1 !items-start !justify-start !px-0 !py-0" :title="t('This role does not exist, or is not yours.', 'Este rol no existe o no es tuyo.')" data-cy="role-missing">
          <template #actions>
            <NuxtLink to="/settings/roles" class="inline-flex h-9 items-center rounded-ctl border border-line-control bg-surface px-3.5 text-[13px] font-normal text-ink-500 hover:border-line-controlHover touch:h-11">{{ t('Back to roles', 'Volver a roles') }}</NuxtLink>
          </template>
        </UiEmptyState>
        <div v-else-if="!permissions" class="flex min-w-0 max-w-[880px] flex-1 flex-col gap-4" aria-hidden="true">
          <UiSkeleton class="h-24 w-full rounded-ctl" />
          <UiSkeleton class="h-64 w-full rounded-ctl" />
        </div>
        <main v-else class="flex min-w-0 max-w-[880px] flex-1 flex-col gap-8" data-cy="role-page" :data-ready="loaded ? 'true' : undefined">
          <SettingsDetailHeader :back="{ to: '/settings/roles', label: t('Roles and permissions', 'Roles y permisos'), cy: 'role-back' }" :title="shownTitle || t('Untitled', 'Sin nombre')" title-cy="role-title">
            <template #meta>
              <span data-cy="role-people-count">{{ peopleLabel }}</span>
              <template v-if="members.length">
                <span aria-hidden="true">·</span>
                <span class="flex flex-wrap gap-x-1.5">
                  <NuxtLink v-for="(m, i) in members" :key="m.id" :to="`/settings/team/${m.id}`" data-cy="role-member" class="text-ink-900 hover:underline">{{ m.full_name }}{{ i < members.length - 1 ? ',' : '' }}</NuxtLink>
                </span>
              </template>
              <span aria-hidden="true">·</span>
              <span>{{ t("given from each person's page in", 'se asigna en la ficha de cada persona en') }} <NuxtLink to="/settings/team" class="text-ink-900 underline decoration-line-control underline-offset-[3px]">{{ t('Team', 'Equipo') }}</NuxtLink></span>
              <span v-if="isSystem">· {{ t('Fixed', 'Fijo') }}</span>
            </template>
            <template v-if="!isSystem" #actions>
              <SettingsMoreMenu :label="t('More actions: duplicate or delete', 'Más acciones: duplicar o eliminar')" cy="role-more">
                <SettingsMoreMenuItem data-cy="role-duplicate" :disabled="duplicating" :note="t('A new role with the same permissions, to adjust.', 'Un rol nuevo con los mismos permisos, para ajustarlo.')" @select="duplicate">{{ t('Duplicate', 'Duplicar') }}</SettingsMoreMenuItem>
                <SettingsMoreMenuItem
                  data-cy="role-delete"
                  danger
                  :note="hasHolders ? t('Whoever has it moves to another role first, so nobody is left without permissions.', 'Antes se pasa a otro rol a quien lo tiene, para que nadie se quede sin permisos.') : t('Nobody has it, so it can be deleted straight away.', 'Nadie lo tiene, así que se puede eliminar directamente.')"
                  @select="openDelete"
                >
                  {{ t('Delete', 'Eliminar') }}
                </SettingsMoreMenuItem>
              </SettingsMoreMenu>
            </template>
          </SettingsDetailHeader>

          <p v-if="isSystem" class="-mt-2 text-[14px] leading-snug text-ink-700" data-cy="role-owner-note">
            {{ t("This is the account owner's role and it cannot be edited. An owner can do everything whatever role they hold — what decides it is being an owner, not the role — so nobody, the owner included, can be locked out by mistake here. Owners are made from their page in Team.", 'Este es el rol del propietario de la cuenta y no se puede editar. Un propietario lo puede todo tenga el rol que tenga — lo que lo decide es ser propietario, no el rol --, así que nadie, ni el propio propietario, puede quedarse sin acceso por error desde aquí. Los propietarios se nombran desde su ficha en Equipo.') }}
          </p>
          <p v-if="isMine && !store.isOwner" class="-mt-2 text-[14px] leading-snug text-warning-text" data-cy="role-is-mine">
            {{ t('This is your own role: what you change here applies to you as soon as it is saved.', 'Es tu propio rol: lo que cambies aquí se te aplica en cuanto guardes.') }}
          </p>

          <section id="rol" :aria-label="t('The role', 'El rol')" class="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
            <label class="flex flex-col gap-1.5 text-[14px] text-ink-900">
              {{ t('Name', 'Nombre') }}
              <input
                v-model="nameDraft"
                data-cy="role-name"
                type="text"
                maxlength="60"
                autocomplete="off"
                :disabled="isSystem"
                :aria-invalid="nameEmpty || nameTaken ? 'true' : undefined"
                :class="[inputClass, nameEmpty || nameTaken ? 'border-danger-text' : 'border-line-control']"
                @change="saveName"
              />
              <span v-if="nameEmpty" class="text-[13px] text-danger-text" data-cy="role-name-error">{{ t('A role needs a name.', 'El rol necesita un nombre.') }}</span>
              <span v-else-if="nameTaken" class="text-[13px] text-danger-text" data-cy="role-name-error">
                {{ t(`"${displayRoleName(nameTaken.name, t)}" already exists. Choose another name.`, `«${displayRoleName(nameTaken.name, t)}» ya existe. Elige otro nombre.`) }}
              </span>
            </label>
            <label class="flex flex-col gap-1.5 text-[14px] text-ink-900">
              <span class="inline-flex items-center gap-1">{{ t('Description', 'Descripción') }}<SettingsInfoTip :text="t('Shown on the roles list and when choosing someone\'s role.', 'Se ve en la lista de roles y al elegir el rol de alguien.')" /></span>
              <input v-model="description" data-cy="role-description" type="text" maxlength="300" :placeholder="descriptionPlaceholder" :disabled="isSystem" :class="[inputClass, 'border-line-control']" @change="saveDescription" />
            </label>
          </section>

          <div>
            <nav :aria-label="t('Permissions', 'Permisos')" class="flex gap-6 overflow-x-auto border-b border-line-row">
              <button
                v-for="g in TABS"
                :key="g.id"
                type="button"
                :data-cy="`role-tab-${g.id}`"
                :aria-current="tab === g.id ? 'page' : undefined"
                class="relative -mb-px whitespace-nowrap border-b-2 pb-2.5 pt-1 text-[14.5px] touch:pb-3.5"
                :class="tab === g.id ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent text-ink-500 hover:text-ink-900'"
                @click="openTab(g.id)"
              >
                {{ g.title }}
              </button>
            </nav>
            <section v-if="current" :id="current.id" :aria-label="current.title" class="pt-4" data-cy="role-group">
              <p v-if="current.subtitle" class="pb-3 text-[13.5px] leading-snug text-ink-500">{{ current.subtitle }}</p>
              <SettingsRolePermissionRow v-for="row in current.rows" :key="row.key" :row="row" :model-value="permValue(row)" :disabled="isSystem || includedBy(row)" @update:model-value="setValue(row, $event)" />
              <template v-if="current.extra">
                <h3 class="border-t border-line-row pb-1 pt-6 text-[14.5px] font-medium text-ink-900">{{ current.extra.title }}</h3>
                <SettingsRolePermissionRow v-for="row in current.extra.rows" :key="row.key" :row="row" :model-value="permValue(row)" :disabled="isSystem || includedBy(row)" @update:model-value="setValue(row, $event)" />
              </template>
              <div class="border-t border-line-row" />
            </section>
          </div>
        </main>
      </div>
    </div>
    <SettingsSaveState :state="saveState" />

    <UiConfirmDialog
      v-if="pendingPerms"
      :title="!pendingPerms.settings_access ? t('Take away your own access to Settings?', '¿Quitarte a ti mismo el acceso a Ajustes?') : t('Take away your own \'Roles and permissions\'?', '¿Quitarte a ti mismo «Roles y permisos»?')"
      :confirm-label="t('Save anyway', 'Guardar igualmente')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="saveState === 'saving'"
      @confirm="savePermissions(pendingPerms)"
      @cancel="pendingPerms = null"
    >
      <p class="text-[14px] leading-relaxed text-ink-500" data-cy="role-self-warning">
        {{ t('This is your own role. Once saved you will no longer be able to open this page, and only an owner or someone else with this permission can give it back to you.', 'Es tu propio rol. Al guardar dejarás de poder entrar en esta página, y solo un propietario u otra persona con este permiso podrá devolvértelo.') }}
      </p>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="deleteOpen"
      tone="danger"
      :title="t(`Delete the ${shownTitle} role?`, `¿Eliminar el rol ${shownTitle}?`)"
      :confirm-label="hasHolders ? t('Move and delete', 'Pasar y eliminar') : t('Delete role', 'Eliminar rol')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="deleting"
      :disabled="!!deleteBlocked || (hasHolders && !moveTo)"
      @confirm="remove"
      @cancel="deleteOpen = false"
    >
      <template v-if="hasHolders">
        <p class="text-[14px] leading-relaxed text-ink-500">
          {{ t(`It has ${holdersSentence}. Move them to another role so they are not left without permissions.`, `Tiene ${holdersSentence}. Pásalas a otro rol para que no se queden sin permisos.`) }}
        </p>
        <p v-if="deleteBlocked" class="rounded-ctl border border-warning-border bg-warning-bg px-3.5 py-3 text-[13.5px] leading-snug text-warning-text" data-cy="role-delete-blocked">{{ deleteBlocked }}</p>
        <label v-else class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
          {{ t('Move them to the role', 'Pasar a sus personas al rol') }}
          <select v-model="moveTo" data-cy="role-delete-target" :class="[inputClass, 'border-line-control']">
            <option v-for="r in moveTargets" :key="r.id" :value="r.id">{{ displayRoleName(r.name, t) }}</option>
          </select>
        </label>
      </template>
      <p v-else class="text-[14px] leading-relaxed text-ink-500">{{ t('Nobody has this role. This cannot be undone.', 'Nadie tiene este rol. Esto no se puede deshacer.') }}</p>
    </UiConfirmDialog>
  </div>
</template>

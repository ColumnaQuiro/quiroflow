<script setup lang="ts">
// One family link: who manages whose app, giving that or taking it away, and
// removing the link. The web's FamilyAppAccess, on the same rules
// (utils/familyAppAccess.ts) and the same writes (useFamilyAppAccess): a
// parent or guardian for a child under 16, and for anybody else only with
// their consent, written down here.
import { familyAccessDirections, isGuardianAge, type FamilyAccessDirection } from '../../utils/familyAppAccess'
import { relationLabel, type FamilyRelation } from '../../utils/familyRelations'
import type { FamilyManagerLink, RelatedPatient } from '../../composables/usePatientFamily'

const props = defineProps<{ accountId: string; self: RelatedPatient; related: RelatedPatient; relation: FamilyRelation; links: FamilyManagerLink[] }>()
const emit = defineEmits<{ changed: []; remove: []; close: [] }>()

const t = useT()
const { showToast } = useToast()
const { ask } = useAppConfirm()
const { grant, revoke } = useFamilyAppAccess()

const pair = (d: FamilyAccessDirection) => (d === 'in' ? { manager: props.related, managed: props.self } : { manager: props.self, managed: props.related })
const dirs = computed(() => familyAccessDirections(props.relation, props.self, props.related))
const existing = computed(() =>
  dirs.value.flatMap((d) => {
    const { manager, managed } = pair(d)
    const link = props.links.find((l) => l.manager_patient_id === manager.id && l.patient_id === managed.id)
    return link ? [{ dir: d, link, manager, managed }] : []
  }),
)
const free = computed(() => dirs.value.filter((d) => !existing.value.some((e) => e.dir === d)))

const giving = ref(false)
const dir = ref<FamilyAccessDirection>('out')
const basis = ref<'guardian' | 'consent'>('consent')
const access = ref<'full' | 'admin'>('admin')
const note = ref('')
const busy = ref(false)
const canGuardian = computed(() => isGuardianAge(pair(dir.value).managed))
function resetFor() {
  basis.value = canGuardian.value ? 'guardian' : 'consent'
  access.value = basis.value === 'guardian' ? 'full' : 'admin'
  note.value = ''
}
watch(dir, resetFor)
function start() {
  dir.value = free.value[0] ?? 'out'
  resetFor()
  giving.value = true
}
const canSave = computed(() => !busy.value && (basis.value === 'guardian' || note.value.trim().length > 2))

async function save() {
  if (!canSave.value) return
  busy.value = true
  const { manager, managed } = pair(dir.value)
  const saved = await grant({ accountId: props.accountId, managerId: manager.id, managedId: managed.id, basis: basis.value, access: access.value, note: note.value })
  busy.value = false
  if (!saved.ok) {
    showToast(saved.reason ?? t('App access could not be saved.', 'No se ha podido guardar el acceso en la app.'), 'error')
    return
  }
  giving.value = false
  emit('changed')
}
async function takeAway(id: string) {
  if (busy.value) return
  busy.value = true
  const removed = await revoke(id)
  busy.value = false
  if (!removed) showToast(t('App access could not be removed.', 'No se ha podido quitar el acceso en la app.'), 'error')
  else emit('changed')
}
async function removeLink() {
  const ok = await ask({
    title: t(`Remove ${fullNameOf(props.related)} from the family?`, `¿Quitar a ${fullNameOf(props.related)} de la familia?`),
    body: t('Any app access between the two is removed with it. Their records stay as they are.', 'También se quita el acceso en la app que haya entre los dos. Sus fichas no cambian.'),
    confirmLabel: t('Remove', 'Quitar'),
    cancelLabel: t('Cancel', 'Cancelar'),
    danger: true,
  })
  if (ok) emit('remove')
}

const accessWord = (a: string) => (a === 'admin' ? t('visits and payments', 'citas y pagos') : t('everything', 'todo'))
const basisWord = (b: string) => (b === 'guardian' ? t('guardian', 'tutor/a') : t('with consent', 'con consentimiento'))
const dirOptions = computed(() => free.value.map((d) => ({ value: d, label: t(`${pair(d).manager.first_name} manages ${pair(d).managed.first_name}`, `${pair(d).manager.first_name} gestiona a ${pair(d).managed.first_name}`) })))
const basisOptions = computed(() => [
  ...(canGuardian.value ? [{ value: 'guardian', label: t('Parent or legal guardian (under 16)', 'Padre, madre o tutor legal (menor de 16)'), cy: 'family-app-basis-guardian' }] : []),
  { value: 'consent', label: t(`${pair(dir.value).managed.first_name} has agreed`, `${pair(dir.value).managed.first_name} ha dado su consentimiento`), cy: 'family-app-basis-consent' },
])
const accessOptions = computed(() => [
  { value: 'admin', label: t('Visits, bookings and payments', 'Citas, reservas y pagos'), cy: 'family-app-access-admin' },
  { value: 'full', label: t('Everything, including documents, exercises and messages', 'Todo, también documentos, ejercicios y mensajes'), cy: 'family-app-access-full' },
])
</script>

<template>
  <RecordSheet :title="fullNameOf(related)" :sub="relationLabel(relation, related.gender, t)" cy="family-link-sheet" @close="emit('close')">
    <template v-if="!giving">
      <div>
        <h3 class="pb-1 text-[13px] font-normal text-ink-muted">{{ t('App access', 'Acceso en la app') }}</h3>
        <div v-for="e in existing" :key="e.link.id" class="flex items-center gap-3 border-t border-line-divider py-2" data-cy="family-app-access-link">
          <p class="min-w-0 flex-1 text-[15px] leading-snug text-ink-900">
            {{ t(`${e.manager.first_name} manages ${e.managed.first_name}'s app`, `${e.manager.first_name} gestiona la app de ${e.managed.first_name}`) }}
            <span class="block text-[13px] text-ink-muted">{{ basisWord(e.link.basis) }} · {{ accessWord(e.link.access) }}<template v-if="!e.manager.user_id"> · {{ t('no app yet', 'aún sin app') }}</template></span>
          </p>
          <button type="button" class="flex h-11 shrink-0 items-center px-1 text-[14px] text-ink-900 underline decoration-line-control underline-offset-4 disabled:opacity-50" :disabled="busy" data-cy="family-app-access-remove" @click="takeAway(e.link.id)">{{ t('Remove', 'Quitar') }}</button>
        </div>
        <p v-if="!existing.length" class="border-t border-line-divider py-3 text-[14px] leading-snug text-ink-muted">
          {{ free.length ? t('Neither manages the other’s app.', 'Ninguno gestiona la app del otro.') : t('Only an adult can manage somebody else’s app.', 'Solo una persona adulta puede gestionar la app de otra.') }}
        </p>
        <button v-if="free.length" type="button" class="flex min-h-11 w-full items-center border-t border-line-divider text-left text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="family-app-access-add" @click="start">{{ t('Give app access…', 'Dar acceso en la app…') }}</button>
      </div>
      <button type="button" class="flex min-h-11 w-full items-center border-t border-line-divider text-left text-[15px] text-danger-text active:bg-surface-subtle" data-cy="family-remove" @click="removeLink">{{ t('Remove from the family', 'Quitar de la familia') }}</button>
    </template>

    <template v-else>
      <RecordChoice v-if="free.length > 1" v-model="dir" :label="t('Who manages whom', 'Quién gestiona a quién')" :options="dirOptions" />
      <p v-else class="text-[15px] leading-snug text-ink-900">
        {{ t(`${pair(dir).manager.first_name} will manage ${fullNameOf(pair(dir).managed)}'s account from their own app or portal.`, `${pair(dir).manager.first_name} gestionará la cuenta de ${fullNameOf(pair(dir).managed)} desde su propia app o portal.`) }}
      </p>
      <RecordChoice v-model="basis" :label="t('On what basis', 'Con qué base')" :options="basisOptions" />
      <label v-if="basis === 'consent'" class="flex flex-col gap-1 text-[13px] text-ink-muted">
        {{ t('How and when they agreed', 'Cómo y cuándo lo autorizó') }}
        <input v-model="note" type="text" maxlength="300" :placeholder="t('Signed at the desk, 6 Nov', 'Firmado en recepción el 6/11')" class="h-11 rounded-ctl border border-line-control bg-surface px-3 text-ink-900 placeholder:text-ink-faint2 focus:border-ink-500 focus:outline-none" data-cy="family-app-note" />
      </label>
      <RecordChoice v-model="access" :label="t('What they can see', 'Qué puede ver')" :options="accessOptions" />
    </template>

    <template v-if="giving" #footer>
      <AppButton variant="primary" :disabled="!canSave" data-cy="family-app-access-save" @click="save">{{ busy ? t('Saving…', 'Guardando…') : t('Give access', 'Dar acceso') }}</AppButton>
      <AppButton variant="quiet" @click="giving = false">{{ t('Back', 'Atrás') }}</AppButton>
    </template>
  </RecordSheet>
</template>

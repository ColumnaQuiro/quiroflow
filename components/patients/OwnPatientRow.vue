<script setup lang="ts">
import type { OwnClaim } from '../../composables/useOwnPatient'

// «Paciente propio» on the record, web and app: the switch, whose they are,
// and whether an owner has approved it. An owner turns it on and it stands;
// anyone else asks, with a note for the owner if they want.
const props = defineProps<{ patientId: string; practitionerId: string | null; canEdit: boolean }>()
const t = useT()
const store = useAccountStore()
const { showToast } = useToast()
const { practitioners, all, ensureLoaded } = useTeamDirectory()
const { read, set } = useOwnPatient()
const uid = useId()

const claim = ref<OwnClaim | null>(null)
const loaded = ref(false)
const saving = ref(false)
// Turned on and not sent yet: who and the note are asked for first.
const asking = ref(false)
const who = ref<string | null>(null)
const note = ref('')

async function load() {
  if (!store.collaborators.enabled) return
  loaded.value = false
  asking.value = false
  try {
    const [row] = await Promise.all([read(props.patientId), ensureLoaded()])
    claim.value = row
    loaded.value = true
  } catch {
    // Without it the line is not shown: nothing here is needed to treat them.
  }
}
watch(() => [props.patientId, store.collaborators.enabled], load, { immediate: true })

const on = computed(() => asking.value || (!!claim.value && claim.value.status !== 'rejected'))
const memberName = (id: string) => all.value.find((m) => m.id === id)?.full_name ?? ''
const state = computed(() => {
  if (asking.value || !claim.value) return ''
  const name = memberName(claim.value.team_member_id)
  if (claim.value.status === 'pending') return `${name} · ${t('waiting for approval', 'por aprobar')}`
  return claim.value.status === 'approved' ? name : ''
})
// Whoever may not change it still sees it: a practitioner only for themselves,
// and an approved one only an owner undoes.
const locked = computed(() => saving.value || (!props.canEdit && props.practitionerId !== store.teamMember?.id) || (claim.value?.status === 'approved' && !store.isOwner))

async function save(teamMemberId: string | null, text?: string) {
  if (saving.value) return
  saving.value = true
  const error = await set(props.patientId, teamMemberId, text)
  saving.value = false
  if (error) {
    showToast(t('Could not save. Try again.', 'No se ha podido guardar. Inténtalo de nuevo.'), 'error')
    return
  }
  note.value = ''
  await load()
}
function toggle(next: boolean) {
  if (!next) {
    if (asking.value) asking.value = false
    else save(null)
    return
  }
  const mine = [props.practitionerId, store.teamMember?.id].find((x) => x && practitioners.value.some((p) => p.id === x))
  who.value = mine ?? practitioners.value[0]?.id ?? null
  asking.value = true
}
</script>

<template>
  <div v-if="store.collaborators.enabled && loaded" class="flex flex-col gap-2" data-cy="own-patient-row">
    <div class="flex min-h-[32px] items-center justify-between gap-3 touch:min-h-[44px]">
      <div class="min-w-0">
        <span :id="`${uid}-label`" class="flex items-center gap-1 text-[13px] text-ink-muted2">{{ t('Own patient', 'Paciente propio') }}<UiInfoTip :text="t('Brought by the practitioner, not the clinic. An owner has to approve it; until then they count as the clinic’s.', 'Lo trae el profesional, no el centro. El titular tiene que aprobarlo; hasta entonces cuenta como del centro.')" /></span>
        <span v-if="state" class="block text-[13px] text-ink-900" data-cy="own-patient-state">{{ state }}</span>
      </div>
      <UiSwitch :model-value="on" tone="ink" :disabled="locked" :aria-labelledby="`${uid}-label`" data-cy="own-patient-switch" @update:model-value="toggle" />
    </div>
    <form v-if="asking" class="flex flex-col gap-2" @submit.prevent="save(who, note)">
      <UiSelect v-model="who" class="w-full" :aria-label="t('Whose patient', 'De quién es')" data-cy="own-patient-who">
        <option v-for="p in practitioners" :key="p.id" :value="p.id">{{ p.full_name }}</option>
      </UiSelect>
      <UiInput v-if="!store.isOwner" v-model="note" maxlength="500" class="w-full" :placeholder="t('Note for the owner, if you like', 'Nota para el titular, si quieres')" :aria-label="t('Note for the owner, if you like', 'Nota para el titular, si quieres')" data-cy="own-patient-note" />
      <UiBtn type="submit" variant="primary" :loading="saving" :disabled="!who" data-cy="own-patient-save">{{ store.isOwner ? t('Save', 'Guardar') : t('Ask for approval', 'Pedir aprobación') }}</UiBtn>
    </form>
  </div>
</template>

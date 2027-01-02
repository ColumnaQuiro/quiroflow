<script setup lang="ts">
import { CHECK, CHECK_ROW, HINT, LABEL, SECTION } from '~/utils/automationUi'

// Tell someone on the team: a whole role, one person, or the practitioner of
// the appointment the run is about -- a notification on their devices and,
// unless switched off, a task behind their bell with the patient linked. A role
// gets ONE shared task anyone in it can tick; a person gets their own.
//
// config: { to: { team_member_id? | role_id? | practitioner_of_appointment? | patients_practitioner? },
//           title, create_task (anything but false is on), due_in_minutes? }

const props = defineProps<{ stepId: string }>()
const b = useBuilder()
const t = useT()
const config = computed(() => b.stepsById.value.get(props.stepId)!.config)
const set = (patch: Record<string, any>) => b.updateStepConfig(props.stepId, patch)

const to = computed(() => (config.value.to ?? {}) as { team_member_id?: string; role_id?: string; practitioner_of_appointment?: boolean; patients_practitioner?: boolean })
const who = computed(() => (to.value.role_id ? `role:${to.value.role_id}` : to.value.team_member_id ? `member:${to.value.team_member_id}` : to.value.practitioner_of_appointment ? 'practitioner' : to.value.patients_practitioner ? 'patients_practitioner' : ''))
function setWho(value: string) {
  if (value === 'practitioner') set({ to: { practitioner_of_appointment: true } })
  else if (value === 'patients_practitioner') set({ to: { patients_practitioner: true } })
  else if (value.startsWith('role:')) set({ to: { role_id: value.slice(5) } })
  else if (value.startsWith('member:')) set({ to: { team_member_id: value.slice(7) } })
  else set({ to: {} })
}
// Whom the step names but does not reach: the engine tells the owners instead
// (notifyRecipients), and that is said here. Not until the team is loaded.
const nobody = computed(() => {
  const { members, roles } = b.lookup.value
  if (!members.length) return ''
  if (to.value.role_id && roles.length && !members.some((m) => m.role_id === to.value.role_id)) return t('Nobody on the team has this role, so the owner will be told instead.', 'Nadie del equipo tiene este rol, así que se avisará al propietario.')
  if (to.value.team_member_id && !members.some((m) => m.id === to.value.team_member_id)) return t('This person is no longer on the team, so the owner will be told instead.', 'Esta persona ya no está en el equipo, así que se avisará al propietario.')
  return ''
})
// The name of the patient, as the fields the sender fills in.
const fields = computed(() => [
  { key: 'first_name', label: t("The patient's first name", 'Nombre del paciente'), group: 'patient' as const },
  { key: 'last_name', label: t("The patient's last name", 'Apellidos del paciente'), group: 'patient' as const },
])
const createsTask = computed(() => config.value.create_task !== false)
const hasDue = computed(() => Number(config.value.due_in_minutes) > 0)
function setDue(on: boolean) {
  set({ due_in_minutes: on ? 1440 : undefined })
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <div class="flex flex-col gap-2">
      <label :class="LABEL">
        {{ t('Who', 'A quién') }}
        <UiSelect class="w-full min-w-0" :model-value="who" data-test="notify-who" @update:model-value="setWho(String($event))">
          <option value="" disabled>{{ t('Choose…', 'Elige…') }}</option>
          <option value="practitioner">{{ t("The appointment's practitioner", 'El profesional de la cita') }}</option>
          <option value="patients_practitioner">{{ t("The patient's own practitioner", 'El profesional habitual del paciente') }}</option>
          <optgroup :label="t('A whole role', 'Todo un rol')">
            <option v-for="r in b.lookup.value.roles" :key="r.id" :value="`role:${r.id}`">{{ t(`${r.name} · the whole role`, `${r.name} · todo el rol`) }}</option>
          </optgroup>
          <optgroup :label="t('One person', 'Una persona')">
            <option v-for="m in b.lookup.value.members" :key="m.id" :value="`member:${m.id}`">{{ m.full_name }}</option>
          </optgroup>
        </UiSelect>
      </label>
      <p v-if="nobody" class="text-[13px] leading-snug text-warning-text" data-test="notify-nobody">{{ nobody }}</p>
      <p v-else :class="HINT">{{ t('A role gets a single task that anyone in it can tick. A person gets their own.', 'Un rol recibe una sola tarea que cualquiera puede marcar. Una persona recibe la suya.') }}</p>
    </div>

    <div class="flex flex-col gap-2">
      <span :class="SECTION">{{ t('Task', 'Tarea') }}</span>
      <AutomationsMergeFieldInput :model-value="config.title ?? ''" :variables="fields" :label="t('Task', 'Tarea')" :placeholder="t('Call {{first_name}} about their check-up', 'Llamar a {{first_name}} para su revisión')" test-id="notify-title" @update:model-value="set({ title: $event })" />
    </div>

    <div class="flex flex-col gap-3">
      <div class="flex items-center gap-1">
        <label :class="CHECK_ROW">
          <input type="checkbox" :class="CHECK" :checked="createsTask" data-test="notify-task" @change="set({ create_task: ($event.target as HTMLInputElement).checked })" />
          {{ t('Also create a task', 'Crear también una tarea') }}
        </label>
        <UiInfoTip :text="t('It shows at the top right, in the bell, until someone ticks it as done. Unticked, they only get the notice on their phone and browser.', 'Les sale arriba a la derecha, en la campana, hasta que alguien la marca como hecha. Si la desmarcas, solo les llega el aviso al móvil y al navegador.')" />
      </div>
      <template v-if="createsTask">
        <label :class="CHECK_ROW">
          <input type="checkbox" :class="CHECK" :checked="hasDue" data-test="notify-due-toggle" @change="setDue(($event.target as HTMLInputElement).checked)" />
          {{ t('Due in', 'Vence en') }}
        </label>
        <AutomationsDurationInput v-if="hasDue" class="pl-7" :model-value="Number(config.due_in_minutes)" :label="t('Due in', 'Vence en')" test-id="notify-due" @update:model-value="set({ due_in_minutes: $event })" />
      </template>
    </div>
  </div>
</template>

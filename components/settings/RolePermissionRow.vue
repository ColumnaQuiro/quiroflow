<script setup lang="ts">
import type { PermissionRow } from '~/utils/rolePermissions'

// One permission in the roles editor. A real, labelled control either way:
// the switch is named by its label (a <label for> pointing at the button, so
// clicking the words toggles it, as with a checkbox), and the three- and
// two-way choices are a radiogroup named by theirs. The old rows were an
// unnamed role="switch" beside a <span>, which a screen reader announced as
// "switch, off" with nothing to say what it switched.
//
// «Lujo y simplicidad» (canvas Ajustes 4): the name on the left, what it
// means in the «i» beside it, and the control on the right -- a black switch,
// or the choices side by side.

const props = defineProps<{ row: PermissionRow; modelValue: string | boolean; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [string | boolean] }>()

// useId, not Math.random: stable between the server render and hydration.
const uid = `perm-${props.row.key}-${useId()}`

function pick(value: string) {
  if (!props.disabled) emit('update:modelValue', value)
}

// Arrow keys move the choice, as a native radio group does; Tab reaches the
// group once, at the checked option.
function onKey(e: KeyboardEvent, index: number) {
  if (props.row.kind !== 'scope') return
  const options = props.row.options
  let next = -1
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (index + 1) % options.length
  if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (index - 1 + options.length) % options.length
  if (next < 0) return
  e.preventDefault()
  pick(options[next].value)
  const group = (e.currentTarget as HTMLElement).parentElement
  ;(group?.children[next] as HTMLElement | undefined)?.focus()
}
</script>

<template>
  <div v-if="row.kind === 'toggle'" class="flex min-h-[56px] items-center gap-4 border-t border-line-row py-2" data-cy="role-perm" :data-key="row.key">
    <span class="flex min-w-0 flex-1 items-center gap-1">
      <label :for="uid" class="cursor-pointer text-[14.5px] text-ink-900" :class="disabled ? 'cursor-default' : ''">{{ row.label }}</label>
      <SettingsInfoTip v-if="row.description" :text="row.description" />
    </span>
    <button
      :id="uid"
      type="button"
      role="switch"
      :aria-checked="modelValue === true"
      :aria-description="row.description || undefined"
      :disabled="disabled"
      data-cy="role-perm-switch"
      class="relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ink-900 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
      :class="modelValue === true ? 'bg-ink-900' : 'bg-toggle-off'"
      @click="emit('update:modelValue', !(modelValue === true))"
    >
      <span class="absolute left-[3px] top-[3px] h-4 w-4 rounded-full bg-surface shadow-card transition-transform" :class="modelValue === true ? 'translate-x-4' : 'translate-x-0'" />
    </button>
  </div>

  <div v-else class="flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-2" data-cy="role-perm" :data-key="row.key">
    <span class="flex min-w-0 flex-1 items-center gap-1">
      <span :id="`${uid}-l`" class="text-[14.5px] text-ink-900">{{ row.label }}</span>
      <SettingsInfoTip v-if="row.description" :text="row.description" />
    </span>
    <div
      role="radiogroup"
      :aria-labelledby="`${uid}-l`"
      :aria-description="row.description || undefined"
      class="inline-flex flex-wrap rounded-[9px] bg-chip-bg p-[3px]"
    >
      <button
        v-for="(o, i) in row.options"
        :key="o.value"
        type="button"
        role="radio"
        :aria-checked="modelValue === o.value"
        :tabindex="modelValue === o.value ? 0 : -1"
        :disabled="disabled"
        data-cy="role-perm-option"
        :data-value="o.value"
        class="h-[30px] rounded-[7px] px-3 text-[13.5px] focus:outline-none focus-visible:ring-2 focus-visible:ring-ink-900 disabled:cursor-not-allowed touch:h-11"
        :class="modelValue === o.value ? 'bg-surface font-medium text-ink-900 shadow-card' : 'text-ink-500 hover:text-ink-700'"
        @click="pick(o.value)"
        @keydown="onKey($event, i)"
      >
        {{ o.label }}
      </button>
    </div>
  </div>
</template>

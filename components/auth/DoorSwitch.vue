<script setup lang="ts">
import { NuxtLink } from '#components'

// "Soy paciente | Equipo de la clínica" at the top of the app's sign-in: two
// text tabs, the side you are on underlined in the brand colour.
//
// The web no longer shows it: there each side is its own page, and they link
// to each other in text ("¿Eres paciente? Entra aquí"). In `links` mode it
// still renders RouterLinks (which mark the one you are on with
// aria-current), should a page want the tabs back.
// `buttons` is the mobile app, where changing side is not a page of its own:
// it clears or sets the stored clinic code (mobile/pages/login.vue), so the
// page decides what a tap does.
//
// The app is mostly patients' phones, so there the patient side comes first
// and the team second; the web keeps the team first, being their address.
const props = defineProps<{ current: 'staff' | 'patient'; buttons?: boolean }>()
const emit = defineEmits<{ select: [side: 'staff' | 'patient'] }>()
const t = useT()

const sides = computed(() => {
  const staff = { key: 'staff' as const, to: '/login', label: t('Clinic team', 'Equipo de la clínica') }
  const patient = { key: 'patient' as const, to: '/portal/login', label: t("I'm a patient", 'Soy paciente') }
  return props.buttons ? [patient, staff] : [staff, patient]
})
</script>

<template>
  <nav :aria-label="t('Who is signing in', 'Quién inicia sesión')" class="flex gap-7 border-b border-line-divider">
    <component
      :is="props.buttons ? 'button' : NuxtLink"
      v-for="side in sides"
      :key="side.key"
      v-bind="props.buttons ? { type: 'button', 'aria-pressed': side.key === current } : { to: side.to }"
      class="-mb-px flex min-h-11 items-center border-b-2 text-[14.5px] outline-none focus-visible:shadow-focus"
      :class="side.key === current ? 'border-brand font-semibold text-ink-900' : 'border-transparent font-normal text-ink-muted hover:text-ink-700'"
      @click="props.buttons && side.key !== current && emit('select', side.key)"
    >
      {{ side.label }}
    </component>
  </nav>
</template>

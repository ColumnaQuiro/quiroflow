<script setup lang="ts">
// Where the person is in the sign-up, at the top of the onboarding shell's
// left column: one line ("Step 2 of 5 · Your clinic") over a hairline that
// fills in ink. It replaced a segmented bar with every step's label under it,
// which stood taller than some of the forms it introduced; the line says the
// same thing, and the shape of the flow is told by the count.
//
// Six steps: the account, the clinic, what kind of clinic, its hours, the
// team and the end. The Preferences step went (language is picked at sign-in
// and follows the browser; appearance stays on System; both live in Account),
// and "Coming from other software?" moved into the last screen, where its
// answer opens the importer straight away.
const props = withDefaults(defineProps<{ current: number; nameOverride?: string }>(), {
  nameOverride: undefined,
})

const t = useT()

const TOTAL = 6

const stepNames = computed(() => [
  t('Create account', 'Crear cuenta'),
  t('Your clinic', 'Tu clínica'),
  t('Kind of clinic', 'Tipo de clínica'),
  t('Opening hours', 'Horario'),
  t('Your team', 'Tu equipo'),
  t('Ready', 'Listo'),
])

const currentName = computed(() => props.nameOverride ?? stepNames.value[props.current - 1] ?? '')
const filled = computed(() => `${Math.round((Math.min(props.current, TOTAL) / TOTAL) * 100)}%`)
</script>

<template>
  <div class="flex flex-col gap-2.5">
    <p class="text-[13px] text-ink-muted" data-cy="onboarding-step">
      {{ t(`Step ${current} of ${TOTAL}`, `Paso ${current} de ${TOTAL}`) }}
      <span aria-hidden="true" class="px-1">·</span>
      <span class="text-ink-900">{{ currentName }}</span>
    </p>
    <!-- Decorative: the line above already states the position. -->
    <div aria-hidden="true" class="h-[2px] rounded-full bg-line-divider">
      <div class="h-[2px] rounded-full bg-ink-900 transition-[width] duration-300" :style="{ width: filled }" />
    </div>
  </div>
</template>

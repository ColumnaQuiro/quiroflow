<script setup lang="ts">
import { PREVIEW_PLACEHOLDERS, previewSlug } from './previewFixtures'

// "Your clinic"'s panel, bound to the clinic name as it is typed: the name as
// patients see it, and the booking address it builds.
//
// Debounced, because rebuilding the card on every keystroke is visible jitter
// right next to the field being typed in.
const props = defineProps<{ practice: string }>()

const t = useT()

const practice = ref(props.practice)
let timer: ReturnType<typeof setTimeout> | undefined
watch(
  () => props.practice,
  () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      practice.value = props.practice
    }, 150)
  },
)
onBeforeUnmount(() => clearTimeout(timer))

const practiceLabel = computed(
  () => practice.value.trim() || t(PREVIEW_PLACEHOLDERS.practice.en, PREVIEW_PLACEHOLDERS.practice.es),
)
const initials = computed(() =>
  practiceLabel.value
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase(),
)
</script>

<template>
  <OnboardingPreview
    :eyebrow="t('Updating as you type', 'Se actualiza mientras escribes')"
    :title="t('How your patients will find you', 'Así te encontrarán tus pacientes')"
  >
    <OnboardingPreviewFragment>
      <div class="flex items-center gap-3 border-b border-line-divider px-4 py-4">
        <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-subtle text-[12.5px] font-semibold text-ink-900">{{ initials }}</span>
        <span class="min-w-0 truncate text-[16px] font-semibold text-ink-900">{{ practiceLabel }}</span>
      </div>
      <!-- The booking address the name builds: <account slug>.app.quiroflow.com,
           the subdomain register-clinic-subdomain adds. -->
      <div class="flex items-baseline gap-4 border-b border-line-divider px-4 py-3">
        <span class="w-[128px] shrink-0 text-[13px] text-ink-muted">{{ t('Booking page', 'Página de reservas') }}</span>
        <span class="min-w-0 truncate text-[13.5px] text-ink-900">{{ previewSlug(practiceLabel) }}.app.quiroflow.com</span>
      </div>
      <div class="flex items-baseline gap-4 px-4 py-3">
        <span class="w-[128px] shrink-0 text-[13px] text-ink-muted">{{ t('Rooms', 'Salas') }}</span>
        <span class="min-w-0 truncate text-[13.5px] text-ink-900">Sala 1, Sala 2</span>
      </div>
    </OnboardingPreviewFragment>
  </OnboardingPreview>
</template>

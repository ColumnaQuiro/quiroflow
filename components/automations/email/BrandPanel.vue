<script setup lang="ts">
import { DEFAULT_FOOTER_TEXT, EMAIL_FONTS, resolveEmailTheme, type EmailBranding, type EmailTheme } from '~/utils/emailDesign'
import { CHECK, HINT, LABEL, SECTION } from '~/utils/automationUi'

// The email editor's Marca tab: the look and the footer of every email the
// clinic sends from blocks (accounts.email_branding), saved as it is changed.
// An email from before this could carry colours of its own; it says so, and
// gives them up with one press.

const props = defineProps<{
  branding: EmailBranding | null
  /** This email's own departures from it. */
  own: Partial<EmailTheme> | undefined
  logoUrl: string | null
  canManage: boolean
  /** A marketing email always carries the line. */
  marketing: boolean
  unsubscribe: boolean
}>()
const emit = defineEmits<{ branding: [next: EmailBranding]; clearOwn: [key?: keyof EmailTheme]; unsubscribe: [value: boolean] }>()
const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { fillText } = useMergeSamples()

const theme = computed(() => resolveEmailTheme(props.branding, props.own))
const hasOwn = computed(() => Object.keys(props.own ?? {}).length > 0)
const footer = computed(() => fillText(props.branding?.footer ?? DEFAULT_FOOTER_TEXT))

// Saved a moment after the last change: a colour picker reports every shade
// it is dragged through. Whatever is waiting is saved on leaving.
const error = ref('')
const saved = ref(false)
let waiting: EmailBranding | null = null
let timer: ReturnType<typeof setTimeout> | undefined
async function save() {
  clearTimeout(timer)
  if (!waiting) return
  const next = waiting
  waiting = null
  const { error: err } = await supabase.from('accounts').update({ email_branding: next }).eq('id', store.accountId!)
  error.value = err ? t(`Not saved: ${err.message}`, `Sin guardar: ${err.message}`) : ''
  saved.value = !err
}
function change(patch: EmailBranding) {
  waiting = { ...(props.branding ?? {}), ...patch }
  saved.value = false
  emit('branding', waiting)
  for (const key of Object.keys(patch)) if (props.own && key in props.own) emit('clearOwn', key as keyof EmailTheme)
  clearTimeout(timer)
  timer = setTimeout(save, 700)
}
onBeforeUnmount(save)

function setFooter(value: string) {
  // Emptied, or back to the standard words: the standard footer.
  const text = value.trim()
  change({ footer: text && text !== fillText(DEFAULT_FOOTER_TEXT).trim() ? text : undefined })
}
const HEX = /^#[0-9a-f]{6}$/i
function typeColor(value: string) {
  const hex = value.trim().startsWith('#') ? value.trim() : `#${value.trim()}`
  if (HEX.test(hex)) change({ brandColor: hex })
}
const colorOf = (e: Event) => (e.target as HTMLInputElement).value
const MORE: { key: Exclude<keyof EmailTheme, 'font'>; label: readonly [string, string] }[] = [
  { key: 'buttonTextColor', label: ['Button text', 'Texto del botón'] },
  { key: 'headingColor', label: ['Headings', 'Títulos'] },
  { key: 'textColor', label: ['Text', 'Texto'] },
  { key: 'backgroundColor', label: ['Background', 'Fondo'] },
  { key: 'contentColor', label: ['Card', 'Tarjeta'] },
]
const SWATCH = 'h-5 w-5 shrink-0 cursor-pointer appearance-none rounded-[5px] border border-line-control bg-transparent p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-[4px] [&::-webkit-color-swatch]:border-0'
</script>

<template>
  <div class="flex flex-col gap-6" data-test="email-branding">
    <div class="flex flex-col gap-2">
      <span :class="SECTION">{{ t('Logo', 'Logo') }}</span>
      <div class="flex items-center gap-3">
        <span class="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-ctl bg-surface-subtle text-[13px] font-semibold text-ink-900">
          <img v-if="logoUrl" :src="logoUrl" alt="" class="h-full w-full object-contain p-1" />
          <template v-else>{{ nameInitials(store.currentClinic?.name ?? '') }}</template>
        </span>
        <span class="min-w-0 flex-1 truncate text-[14px] text-ink-900">{{ logoUrl ? store.currentClinic?.name : t('No logo', 'Sin logo') }}</span>
        <!-- In a new tab, so the email stays open. -->
        <NuxtLink v-if="store.currentClinicId" :to="`/settings/clinics/${store.currentClinicId}`" target="_blank" class="text-[13px] text-ink-900 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900">{{ logoUrl ? t('Change', 'Cambiar') : t('Upload', 'Subir') }}</NuxtLink>
      </div>
    </div>

    <div class="flex flex-col gap-2">
      <span :class="SECTION">{{ t('Colour of the buttons', 'Color de los botones') }}</span>
      <!-- ui-primitives-ok: a swatch and its code, in one field -->
      <span class="flex h-9 items-center gap-2.5 rounded-ctl border border-line-control bg-surface px-3 focus-within:border-ink-900 touch:h-11">
        <input type="color" :class="SWATCH" :disabled="!canManage" :value="theme.brandColor" :aria-label="t('Colour of the buttons', 'Color de los botones')" data-test="email-color-brandColor" @input="change({ brandColor: colorOf($event) })" />
        <!-- ui-primitives-ok: as above -->
        <input class="min-w-0 flex-1 border-0 bg-transparent text-[14px] tabular-nums text-ink-900 outline-none" maxlength="7" spellcheck="false" :disabled="!canManage" :value="theme.brandColor.toUpperCase()" :aria-label="t('Colour code', 'Código del color')" @change="typeColor(colorOf($event))" />
      </span>
    </div>

    <label :class="LABEL">
      {{ t('Typeface', 'Letra') }}
      <UiSelect class="w-full min-w-0" :disabled="!canManage" :model-value="theme.font" data-test="email-font" @update:model-value="change({ font: $event as EmailTheme['font'] })">
        <option v-for="f in EMAIL_FONTS" :key="f.value" :value="f.value">{{ f.value === 'system' ? t("Like QuiroFlow's", 'Como la de QuiroFlow') : f.label }}</option>
      </UiSelect>
    </label>

    <label :class="LABEL">
      {{ t('Footer', 'Pie') }}
      <UiTextarea class="w-full min-w-0" rows="3" maxlength="400" :disabled="!canManage" :model-value="footer" data-test="email-footer" @change="setFooter(($event.target as HTMLTextAreaElement).value)" />
    </label>

    <label class="flex items-start gap-3" :class="marketing ? '' : 'cursor-pointer'">
      <input type="checkbox" :class="CHECK" :checked="marketing || unsubscribe" :disabled="marketing" data-test="email-unsubscribe" @change="emit('unsubscribe', ($event.target as HTMLInputElement).checked)" />
      <span class="flex flex-col gap-0.5">
        <span class="text-[14.5px] leading-snug text-ink-900">{{ t('Unsubscribe link', 'Enlace para darse de baja') }}</span>
        <span :class="HINT">{{ t('Required in marketing emails. In service notices it can be taken off.', 'Obligatorio en los emails comerciales. En los avisos de servicio se puede quitar.') }}</span>
      </span>
    </label>

    <details class="group">
      <summary class="flex cursor-pointer list-none items-center gap-2 text-[14.5px] text-ink-900 touch:min-h-11 [&::-webkit-details-marker]:hidden">
        <UiChevron dir="right" class="transition-transform group-open:rotate-90" />{{ t('More colours', 'Más colores') }}
      </summary>
      <div class="mt-3 flex flex-col">
        <label v-for="f in MORE" :key="f.key" class="flex items-center justify-between gap-3 border-b border-line-divider py-2.5 text-[14px] text-ink-900 last:border-0">
          {{ t(f.label[0], f.label[1]) }}
          <input type="color" :class="SWATCH" :disabled="!canManage" :value="theme[f.key]" :data-test="`email-color-${f.key}`" @input="change({ [f.key]: colorOf($event) })" />
        </label>
      </div>
    </details>

    <p v-if="hasOwn" :class="HINT">
      {{ t('This email has colours of its own.', 'Este email tiene colores propios.') }}
      <UiBtn variant="link" tone="ink" inline data-test="email-theme-clear" @click="emit('clearOwn')">{{ t("Use the clinic's", 'Usar los de la clínica') }}</UiBtn>
    </p>
    <p v-if="error" class="text-[13px] text-danger-text" role="alert">{{ error }}</p>
    <p :class="HINT">{{ t("It is the look of all the clinic's emails, not only this one.", 'Es la marca de todos los emails de la clínica, no solo de este.') }}<span v-if="saved" role="status"> {{ t('Saved.', 'Guardada.') }}</span></p>
  </div>
</template>

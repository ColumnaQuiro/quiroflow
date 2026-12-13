<script setup lang="ts">
import { uiLocaleTag } from '~/utils/uiLanguage'

// What the app says when the end of the trial gets in the way, as a dialog
// rather than a bar: once a day to the owner of an account whose trial has
// ended ('grace') or that has turned read-only ('read_only'), and to anyone
// whose change was just refused because it is read-only ('refused').
//
// The owner is sent to Subscription, where adding the card is one button;
// anyone else is told who can do it.
//
// Its own panel rather than UiConfirmDialog, for the approved look (12 Dec
// 2026, «Alta y onboarding» canvas): "Not now" as plain text and the brand
// colour on the one button that adds the card. Same data-cy names as
// UiConfirmDialog's, which the specs and the read-only flow click.
const props = defineProps<{ mode: 'grace' | 'read_only' | 'refused' }>()
const emit = defineEmits<{ close: [] }>()

const store = useAccountStore()
const t = useT()
const { preference } = useLang()

// "17 de diciembre" / "17 December": a week away at most.
function dayMonth(iso: string | Date) {
  return new Date(iso).toLocaleDateString(uiLocaleTag(preference.value), { day: 'numeric', month: 'long' })
}
const endedOn = computed(() => (store.trialEndsAt ? dayMonth(store.trialEndsAt) : null))
const graceEndsOn = computed(() => (store.graceEndsAt ? dayMonth(store.graceEndsAt) : null))

const title = computed(() =>
  props.mode === 'grace' ? t('Your trial has ended', 'Tu prueba ha terminado') : t('Your account is read-only', 'Tu cuenta está en modo solo lectura'),
)

const panel = ref<HTMLElement | null>(null)
const cancelBtn = ref<HTMLButtonElement | null>(null)
useFocusTrap(panel, () => emit('close'))
// The safe button first, so Enter on arrival does nothing it should not.
onMounted(() => cancelBtn.value?.focus())
const titleId = `add-card-${Math.random().toString(36).slice(2, 9)}`

function confirm() {
  emit('close')
  if (store.isOwner) navigateTo('/subscription')
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-end justify-center bg-scrim/40 p-4 sm:items-center" data-cy="add-card-dialog" v-backdrop-close="() => emit('close')">
    <div
      ref="panel"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      data-cy="confirm-dialog"
      class="max-h-full w-full max-w-[440px] overflow-y-auto rounded-card border border-line bg-surface px-7 pb-[22px] pt-[26px] shadow-popover"
    >
      <h2 :id="titleId" class="break-words text-[18px] font-semibold tracking-[-0.01em] text-ink-900">{{ title }}</h2>
      <div class="mt-2.5 flex flex-col gap-2.5" data-cy="add-card-dialog-body">
        <template v-if="mode === 'grace'">
          <p class="text-[14.5px] leading-[1.55] text-ink-700">
            <template v-if="graceEndsOn">
              {{ t('Everything keeps working until', 'Todo sigue funcionando hasta el') }}
              <span class="text-ink-900">{{ graceEndsOn }}</span>.
            </template>
            {{
              t(
                "After that the account becomes read-only: you will see and export everything, but you won't be able to create or change anything.",
                'Después la cuenta pasa a solo lectura: verás y exportarás todo, pero no podrás crear ni cambiar nada.',
              )
            }}
          </p>
          <p v-if="store.isOwner && endedOn" class="text-[13px] leading-[1.5] text-ink-muted">
            {{ t(`Billing counts from ${endedOn}, the day the trial ended.`, `El pago cuenta desde el ${endedOn}, el día que terminó la prueba.`) }}
          </p>
        </template>
        <template v-else>
          <p class="text-[14.5px] leading-[1.55] text-ink-700">
            <template v-if="mode === 'refused'">{{ t('That change was not saved.', 'Ese cambio no se ha guardado.') + ' ' }}</template>
            {{
              t(
                'The account can no longer create or change appointments, patients, notes or invoices, and online booking is paused. Your data is all still there: you can see it and export it.',
                'La cuenta ya no permite crear ni modificar citas, pacientes, notas ni facturas, y las reservas online están en pausa. Tus datos siguen ahí: puedes consultarlos y exportarlos.',
              )
            }}
          </p>
          <p class="text-[13px] leading-[1.5] text-ink-muted">
            {{
              store.isOwner
                ? t('Add a card and everything works again straight away.', 'Añade una tarjeta y todo vuelve a funcionar al momento.')
                : t('The account owner can reactivate it by adding a card in Subscription.', 'La persona titular de la cuenta puede reactivarla añadiendo una tarjeta en Suscripción.')
            }}
          </p>
        </template>
      </div>
      <div class="mt-6 flex flex-wrap items-center justify-end gap-5">
        <button
          ref="cancelBtn"
          type="button"
          data-cy="confirm-dialog-cancel"
          class="h-10 rounded-ctl text-[14.5px] text-ink-muted outline-none hover:text-ink-900 focus-visible:shadow-focus touch:h-11"
          @click="emit('close')"
        >
          {{ store.isOwner ? t('Not now', 'Ahora no') : t('Close', 'Cerrar') }}
        </button>
        <button
          type="button"
          data-cy="confirm-dialog-confirm"
          class="h-10 rounded-ctl bg-brand px-[18px] text-[14.5px] text-brand-on outline-none hover:bg-brand-hover focus-visible:shadow-focus touch:h-11"
          @click="confirm"
        >
          {{ store.isOwner ? t('Add a card', 'Añadir tarjeta') : t('Understood', 'Entendido') }}
        </button>
      </div>
    </div>
  </div>
</template>

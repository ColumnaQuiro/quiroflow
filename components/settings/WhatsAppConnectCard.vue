<script setup lang="ts">
// Connecting WhatsApp with Meta's Embedded Signup, inside the panel that
// Settings › Integraciones opens from WhatsApp's «Conectar» (and ⋯ › Volver a
// conectar). The manual route -- four values copied out of a Meta app the
// clinic created themselves -- is «Configurar a mano», beside it; this exists
// to make that the exception rather than the only way in.
//
// Two ways through Meta's dialog, and the clinic picks before opening it,
// because Meta will not switch a number from one to the other afterwards
// without disconnecting it:
//
// - 'app': the number the clinic ALREADY uses in the WhatsApp Business app.
//   Meta's Coexistence: the phone keeps working as before, and QuiroFlow
//   sends and receives on the same number alongside it. What the clinic
//   writes from the phone reaches the Bandeja too (smb_message_echoes).
// - 'api': a number for QuiroFlow only. It leaves the app, if it was ever on
//   it. The only option there was until Coexistence.
//
// 'app' is the default because it is what almost every clinic has: one
// number, on the receptionist's phone, which they are not about to give up.
//
// The choice is only asked before connecting (canvas 3). Reconnecting keeps
// the way the number is connected now: on the app if it is still there.

const props = defineProps<{ connectedWabaId: string | null; businessAppSince?: string | null }>()
const emit = defineEmits<{ connected: [] }>()

const t = useT()
const { showToast } = useToast()
const { available, launch } = useEmbeddedSignup()

const busy = ref(false)
const mode = ref<'app' | 'api'>('app')
// The choice is server-rendered before Vue owns it. Picked in that gap, the
// browser moves the radio and hydration then moves it back to 'app' -- so the
// clinic would see "a number for QuiroFlow only" ticked and connect the other
// way. Disabled until mounted, which is also what lets Cypress wait for it.
const hydrated = ref(false)
onMounted(() => (hydrated.value = true))

const options = computed(() => [
  {
    value: 'app' as const,
    title: t('I use this number in the WhatsApp Business app', 'Uso este número en la app WhatsApp Business'),
    text: t(
      'Keep using the app on your phone. QuiroFlow sends reminders and answers on the same number, and what you write from the phone shows up in the Inbox.',
      'Sigue usando la app en el móvil. QuiroFlow envía recordatorios y responde con el mismo número, y lo que escribas desde el móvil aparece en la Bandeja.',
    ),
  },
  {
    value: 'api' as const,
    title: t('A number for QuiroFlow only', 'Un número solo para QuiroFlow'),
    text: t(
      'A new number, or one you will stop using in the app. It will no longer work in the WhatsApp app.',
      'Un número nuevo, o uno que dejarás de usar en la app. Dejará de funcionar en la app de WhatsApp.',
    ),
  },
])

async function connect() {
  busy.value = true
  try {
    const businessApp = props.connectedWabaId ? Boolean(props.businessAppSince) : mode.value === 'app'
    const code = await launch({ businessApp })
    const result = await useStaffFetch<{ displayPhoneNumber: string | null; businessApp: boolean }>('/api/meta/connect/callback', {
      method: 'POST',
      body: { code, businessApp },
    })
    showToast(
      result.displayPhoneNumber
        ? t(`WhatsApp connected on ${result.displayPhoneNumber}.`, `WhatsApp conectado en ${result.displayPhoneNumber}.`)
        : t('WhatsApp connected.', 'WhatsApp conectado.'),
      'success',
    )
    emit('connected')
  } catch (err: any) {
    // Closing the dialog is not a failure and must not be shouted about --
    // people open it to look, decide they need their Meta login first, and
    // close it. A red toast there reads as "something went wrong".
    if (err?.message === 'CANCELLED') return
    showToast(err?.data?.statusMessage ?? err?.message ?? t('Could not connect WhatsApp.', 'No se pudo conectar WhatsApp.'), 'error')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div v-if="available" class="flex flex-col gap-5" data-test="whatsapp-connect-card">
    <template v-if="props.connectedWabaId">
      <p class="text-[14px] leading-relaxed text-ink-700" data-test="whatsapp-connected-state">
        {{ t('Sign in with Meta again and pick the same number. Nothing is lost: conversations, templates and settings stay.', 'Vuelve a iniciar sesión con Meta y elige el mismo número. No se pierde nada: las conversaciones, las plantillas y los ajustes se quedan.') }}
      </p>
      <!-- Said because Meta disconnects a shared number when the phone
      goes unused, and nothing in QuiroFlow could warn them beforehand. -->
      <p v-if="props.businessAppSince" class="text-[13px] leading-relaxed text-ink-500" data-test="whatsapp-business-app-state">
        {{
          t(
            'Also in use in the WhatsApp Business app on your phone. Open the app at least every two weeks, or Meta disconnects the number.',
            'También en uso en la app WhatsApp Business del móvil. Abre la app al menos cada dos semanas, o Meta desconecta el número.',
          )
        }}
      </p>
    </template>
    <template v-else>
      <p class="text-[14px] leading-relaxed text-ink-700">
        {{ t('Sign in with Meta and pick your WhatsApp number. Nothing to copy across — no Meta app, no tokens.', 'Inicia sesión con Meta y elige tu número de WhatsApp. Nada que copiar — sin app de Meta, sin tokens.') }}
      </p>
      <fieldset class="flex flex-col" data-test="whatsapp-connect-mode">
        <legend class="pb-2 text-[13px] text-ink-500">{{ t('Which number are you connecting?', '¿Qué número vas a conectar?') }}</legend>
        <label v-for="opt in options" :key="opt.value" class="flex cursor-pointer items-start gap-3 border-t border-line-row py-3.5 last:border-b">
          <input v-model="mode" type="radio" name="whatsapp-connect-mode" :value="opt.value" :data-test="`whatsapp-connect-mode-${opt.value}`" :disabled="busy || !hydrated" class="mt-0.5 h-4 w-4 accent-ink-900" />
          <span class="flex min-w-0 flex-1 flex-col gap-1">
            <span class="text-[14.5px] text-ink-900">{{ opt.title }}</span>
            <span class="text-[13px] leading-snug text-ink-500">{{ opt.text }}</span>
          </span>
        </label>
      </fieldset>
    </template>
    <div>
      <UiBtn variant="primary" :disabled="busy || !hydrated" data-test="whatsapp-connect-button" @click="connect">
        {{ busy ? t('Connecting…', 'Conectando…') : props.connectedWabaId ? t('Reconnect', 'Volver a conectar') : t('Connect with Meta', 'Conectar con Meta') }}
      </UiBtn>
    </div>
  </div>
  <p v-else class="text-[14px] leading-relaxed text-ink-500" data-test="whatsapp-connect-unavailable">
    {{ t('Connecting with Meta is not available on this deployment yet. Set it up by hand instead.', 'Conectar con Meta aún no está disponible en esta instalación. Configúralo a mano.') }}
  </p>
</template>

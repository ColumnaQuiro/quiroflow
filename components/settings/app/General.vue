<script setup lang="ts">
import QRCode from 'qrcode'
import { appStoreUrl, playStoreUrl } from '~/utils/appLinks'

// Settings › App de pacientes › General: how a patient gets into the app.
// The clinic code (with its QR), the store links to send, and the two signs
// for the desk. Nothing here is a setting, so nothing waits on the account.
// The usage numbers that used to sit on top of this page are in Informes.
const store = useAccountStore()
const t = useT()
const { row, labelCol, h1, h2, iconBtn } = useSettingsAppStyles()

const iosUrl = appStoreUrl()
const androidUrl = playStoreUrl()
const shortUrl = (u: string) => u.replace(/^https?:\/\//, '')

const copiedKey = ref<string | null>(null)
async function copy(key: string, text: string) {
  await navigator.clipboard.writeText(text)
  copiedKey.value = key
  setTimeout(() => (copiedKey.value = null), 2000)
}

// The QR the app's «Unirse a tu clínica» scans: shown in a dialog, and as a
// PNG big enough to print for a clinic laying out its own sign.
const qrOpen = ref(false)
const qrDataUrl = ref('')
async function openQr() {
  if (!store.accountSlug) return
  qrDataUrl.value = await QRCode.toDataURL(store.accountSlug, { width: 440, margin: 1 })
  qrOpen.value = true
}
async function downloadQr() {
  if (!store.accountSlug) return
  const url = await QRCode.toDataURL(store.accountSlug, { width: 1024, margin: 2 })
  const a = document.createElement('a')
  a.href = url
  a.download = `quiroflow-${store.accountSlug}-qr.png`
  a.click()
}
</script>

<template>
  <div class="flex max-w-[820px] flex-col gap-8" data-cy="app-general">
    <h2 :class="h1">
      {{ t('Patient app', 'App de pacientes') }}
      <SettingsInfoTip :text="t('How your patients get into the QuiroFlow app. Someone booking from your website without an account is set up in Online Booking. The usage numbers are in Reports › App.', 'Cómo entran tus pacientes en la app de QuiroFlow. Quien reserva desde tu web, sin cuenta, se configura en Reserva online. Los números de uso están en Informes › App.')" />
    </h2>

    <section aria-labelledby="h-app-enter">
      <h3 id="h-app-enter" :class="h2">
        {{ t('Getting in', 'Para entrar') }}
        <SettingsInfoTip :text="t('Patients install QuiroFlow, tap «Join your clinic» and type this code once. Signing in from the web asks for the same code.', 'Los pacientes instalan QuiroFlow, tocan «Unirse a tu clínica» y escriben este código una vez. El acceso desde la web pide el mismo código.')" />
      </h3>

      <div :class="row">
        <div :class="labelCol">{{ t('Clinic code', 'Código de la clínica') }}</div>
        <code class="min-w-0 flex-[2_1_260px] truncate font-mono text-[18px] tracking-[.04em] text-ink-900" data-cy="app-join-code">{{ store.accountSlug }}</code>
        <div class="flex shrink-0 items-center gap-1">
          <button type="button" :class="iconBtn" :aria-label="t('Copy the code', 'Copiar el código')" :title="copiedKey === 'code' ? t('Copied', 'Copiado') : t('Copy the code', 'Copiar el código')" data-cy="app-join-code-copy" @click="copy('code', store.accountSlug)">
            <svg v-if="copiedKey === 'code'" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
            <svg v-else width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 5.5V3.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" /></svg>
          </button>
          <button type="button" :class="iconBtn" :aria-label="t('Show the QR code', 'Ver el código QR')" :title="t('Show the QR code', 'Ver el código QR')" data-cy="app-qr" @click="openQr">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="4" height="4" rx=".5" /><rect x="9.5" y="2.5" width="4" height="4" rx=".5" /><rect x="2.5" y="9.5" width="4" height="4" rx=".5" /><path d="M9.5 9.5h2v2M13.5 9.5v4h-4" /></svg>
          </button>
        </div>
      </div>

      <div v-for="link in [{ key: 'ios', label: 'App Store', url: iosUrl }, { key: 'android', label: 'Google Play', url: androidUrl }]" :key="link.key" :class="row" :data-cy="`app-store-${link.key}`">
        <div :class="labelCol">
          <span class="flex items-center gap-1">{{ link.label }} <SettingsInfoTip :text="t('To send to a patient.', 'Para enviárselo a un paciente.')" /></span>
        </div>
        <template v-if="link.url">
          <code class="min-w-0 flex-[2_1_260px] truncate font-mono text-[13px] text-ink-700">{{ shortUrl(link.url) }}</code>
          <button type="button" :class="iconBtn" :aria-label="t(`Copy the ${link.label} link`, `Copiar el enlace de ${link.label}`)" :title="copiedKey === link.key ? t('Copied', 'Copiado') : t(`Copy the ${link.label} link`, `Copiar el enlace de ${link.label}`)" :data-cy="`app-store-${link.key}-copy`" @click="copy(link.key, link.url)">
            <svg v-if="copiedKey === link.key" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
            <svg v-else width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 5.5V3.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" /></svg>
          </button>
        </template>
        <span v-else class="flex-[2_1_260px] text-[13px] text-ink-500">{{ t('Link not set up yet.', 'Enlace aún no configurado.') }}</span>
      </div>

      <div :class="row">
        <div :class="labelCol">
          <span class="flex items-center gap-1">{{ t('Signs for the desk', 'Carteles para recepción') }} <SettingsInfoTip :text="t('The check-in one is scanned on arrival: the patient says they are here.', 'El de llegada se escanea al entrar: el paciente avisa de que ya está aquí.')" /></span>
        </div>
        <div class="flex flex-[2_1_260px] flex-wrap gap-x-6 gap-y-2">
          <NuxtLink to="/print/desk-sign" target="_blank" class="inline-flex items-center gap-1.5 text-[14px] text-ink-500 hover:text-ink-900" data-cy="app-desk-sign">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M7 14h10v7H7z" /></svg>
            {{ t('Sign with the code', 'Cartel con el código') }}
          </NuxtLink>
          <NuxtLink to="/print/check-in-sign" target="_blank" class="inline-flex items-center gap-1.5 text-[14px] text-ink-500 hover:text-ink-900" data-cy="app-check-in-sign">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M7 14h10v7H7z" /></svg>
            {{ t('Check-in sign', 'Cartel de llegada') }}
          </NuxtLink>
        </div>
      </div>
    </section>

    <SettingsAppDialog v-if="qrOpen" :title="t('Clinic QR code', 'Código QR de la clínica')" :width="400" @close="qrOpen = false">
      <div class="flex flex-col items-center gap-3">
        <img :src="qrDataUrl" class="h-[220px] w-[220px] rounded-ctl border border-line bg-white p-2" :alt="t('QR code encoding the clinic join code', 'Código QR que codifica el código de acceso de la clínica')" data-cy="app-qr-image" />
        <p class="text-center text-[13px] text-ink-500">{{ t('Scan it in «Join your clinic».', 'Escanéalo en «Unirse a tu clínica».') }}</p>
      </div>
      <template #footer>
        <UiBtn data-cy="app-qr-download" @click="downloadQr">{{ t('Download for printing', 'Descargar para imprimir') }}</UiBtn>
        <UiBtn variant="primary" @click="qrOpen = false">{{ t('Close', 'Cerrar') }}</UiBtn>
      </template>
    </SettingsAppDialog>
  </div>
</template>

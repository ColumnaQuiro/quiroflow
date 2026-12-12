<script setup lang="ts">
// Settings › App de pacientes › Avisos: what was sent to the patients with the
// app, newest first, and «Enviar un aviso».
//
// Two kinds, one list. A notification (patient_push_broadcasts, sent through
// /api/patient-push/send) reaches the lock screen and cannot be taken back. A
// banner (patient_app_banners) shows inside the app until its date and can
// be removed («Quitar»). A banner published with «Avisar también con una
// notification» also sends one; the list shows it once, as the banner.
const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()
const { h1 } = useSettingsAppStyles()

interface Item {
  id: string
  kind: 'push' | 'banner'
  title: string
  body: string | null
  at: string
  by: string | null
  reach: number | null
  endsOn?: string | null
  removed?: boolean
}
const items = ref<Item[]>([])
const loading = ref(true)

async function load() {
  loading.value = true
  const [{ data: pushes }, { data: banners }] = await Promise.all([
    supabase
      .from('patient_push_broadcasts')
      .select('id, title, body, recipients_count, created_at, team_members(full_name)')
      .eq('account_id', store.accountId!)
      .order('created_at', { ascending: false })
      .limit(30),
    supabase
      .from('patient_app_banners' as never)
      .select('id, title, body, ends_on, reach_count, created_at, removed_at, team_members(full_name)')
      .eq('account_id', store.accountId!)
      .order('created_at', { ascending: false })
      .limit(30),
  ])
  type Push = { id: string; title: string; body: string; recipients_count: number; created_at: string; team_members: { full_name: string } | null }
  type Banner = { id: string; title: string; body: string | null; ends_on: string | null; reach_count: number | null; created_at: string; removed_at: string | null; team_members: { full_name: string } | null }
  const b = ((banners as unknown as Banner[] | null) ?? []).map<Item>((r) => ({
    id: r.id, kind: 'banner', title: r.title, body: r.body, at: r.created_at, by: r.team_members?.full_name ?? null,
    reach: r.reach_count, endsOn: r.ends_on, removed: !!r.removed_at,
  }))
  // The notification a banner sent with it: same title, within two minutes.
  const twin = (p: Push) => b.some((x) => x.title === p.title && Math.abs(new Date(x.at).getTime() - new Date(p.created_at).getTime()) < 120_000)
  const p = ((pushes as unknown as Push[] | null) ?? []).filter((x) => !twin(x)).map<Item>((r) => ({
    id: r.id, kind: 'push', title: r.title, body: r.body, at: r.created_at, by: r.team_members?.full_name ?? null, reach: r.recipients_count,
  }))
  items.value = [...b, ...p].sort((x, y) => y.at.localeCompare(x.at)).slice(0, 30)
  loading.value = false
}
onMounted(load)

const today = new Date().toISOString().slice(0, 10)
const live = (i: Item) => i.kind === 'banner' && !i.removed && (!i.endsOn || i.endsOn >= today)
const day = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(t('en-GB', 'es-ES'), { day: 'numeric', month: 'short' })

function kindLine(i: Item) {
  if (i.kind === 'push') return i.body ?? ''
  if (i.removed) return t('Banner in the app · removed', 'Banner en la app · quitado')
  if (!live(i)) return t(`Banner in the app · ended on ${day(i.endsOn!)}`, `Banner en la app · terminó el ${day(i.endsOn!)}`)
  return i.endsOn ? t(`Banner in the app · until ${day(i.endsOn)}`, `Banner en la app · hasta el ${day(i.endsOn)}`) : t('Banner in the app', 'Banner en la app')
}

const removingId = ref<string | null>(null)
async function remove(i: Item) {
  removingId.value = i.id
  const { data, error } = await supabase
    .from('patient_app_banners' as never)
    .update({ removed_at: new Date().toISOString() } as never)
    .eq('id', i.id)
    .select('id')
  removingId.value = null
  if (error || !(data as unknown[] | null)?.length) {
    showToast(error?.message ?? t('It was not removed.', 'No se ha quitado.'), 'error')
    return
  }
  showToast(t('Removed from the app.', 'Quitado de la app.'))
  await load()
}

const sending = ref(false)
</script>

<template>
  <div class="flex max-w-[820px] flex-col gap-6" data-cy="app-notices">
    <div class="flex flex-wrap items-center gap-3">
      <h2 :class="[h1, 'mr-auto']">
        {{ t('Notices', 'Avisos') }}
        <SettingsInfoTip :text="t('Notifications and banners sent to the patients with the app. A notification cannot be taken back; a banner can.', 'Notificaciones y banners enviados a los pacientes con la app. Una notificación no se puede retirar; un banner, sí.')" />
      </h2>
      <UiBtn variant="primary" data-cy="app-notice-new" @click="sending = true">{{ t('Send a notice', 'Enviar un aviso') }}</UiBtn>
    </div>

    <section>
      <h3 class="pb-2 text-[13.5px] text-ink-500">{{ t('Notice', 'Aviso') }}</h3>
      <UiSkeleton v-if="loading" class="h-24 w-full rounded-card" />
      <p v-else-if="!items.length" class="border-t border-line-row py-4 text-[14px] text-ink-500" data-cy="app-notices-empty">{{ t('Nothing sent yet.', 'Todavía no se ha enviado nada.') }}</p>
      <ul v-else>
        <li v-for="i in items" :key="`${i.kind}-${i.id}`" class="flex flex-wrap items-start gap-x-6 gap-y-1 border-t border-line-row py-3" :data-cy="`app-notice-${i.kind}`">
          <div class="flex min-w-[220px] flex-1 flex-col gap-0.5">
            <span class="text-[14.5px] text-ink-900" :class="i.removed ? 'text-ink-500' : ''">{{ i.title }}</span>
            <span class="text-[13px] leading-snug text-ink-500">
              <span class="line-clamp-1">{{ kindLine(i) }}<template v-if="live(i)"> · <button type="button" class="text-ink-900 underline-offset-[3px] hover:underline disabled:opacity-50" :disabled="removingId === i.id" data-cy="app-notice-remove" @click="remove(i)">{{ t('Remove', 'Quitar') }}</button></template></span>
            </span>
          </div>
          <div class="shrink-0 text-right text-[13px] leading-snug text-ink-500">
            <span class="block">{{ day(i.at) }}<template v-if="i.by"> · {{ i.by }}</template></span>
            <span v-if="i.reach !== null" class="block">{{ t(`${i.reach} patients`, `${i.reach} pacientes`) }}</span>
          </div>
        </li>
      </ul>
    </section>

    <SettingsAppNoticeDialog v-if="sending" @close="sending = false" @sent="sending = false; load()" />
  </div>
</template>

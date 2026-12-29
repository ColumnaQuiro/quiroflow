// The number a US clinic texts from, for the screens that offer SMS: the
// Inbox (web and app) and Settings > Messages. Null for every clinic without
// one, which is all of those in Europe.
//
// Shared by web and the staff app (mobile/ auto-imports this directory), so
// no `~/` imports here.
export interface ClinicSms {
  phone_number: string
  /** 'pending' until the number is verified, 'off' when sending was stopped. */
  status: string
}

export function useClinicSms(accountId: () => string | null | undefined) {
  const supabase = useSupabaseClient()
  const connection = ref<ClinicSms | null>(null)

  watch(
    accountId,
    async (id) => {
      connection.value = null
      if (!id) return
      const { data } = await supabase.from('sms_connections').select('phone_number, status').eq('account_id', id).maybeSingle()
      if (accountId() === id) connection.value = (data as ClinicSms | null) ?? null
    },
    { immediate: true },
  )

  return { connection, sendsSms: computed(() => connection.value?.status === 'active') }
}

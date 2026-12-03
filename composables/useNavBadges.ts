export type NavBadge = 'myday' | 'recalls' | 'automations' | 'inbox' | 'team'

// The sidebar's counters are asked for in one request (get_nav_badges) and
// kept here, so anything else that shows one of them -- the help widget's
// unread dot -- reads it instead of asking the database again on every page.
export function useNavBadges() {
  const request = useState<{ seq: number; only: NavBadge[] | null }>('nav-badges-request', () => ({ seq: 0, only: null }))
  const supportUnread = useState<boolean>('nav-badges-support-unread', () => false)
  // Recalls assigned to the signed-in person (get_nav_badges' recalls_mine):
  // /recalls opens on "Mine" when there are any. null until first counted.
  const recallsMine = useState<number | null>('nav-badges-recalls-mine', () => null)
  // The counts themselves. The sidebar fetches them; the phone's bottom bar
  // (components/AppBottomNav.vue) shows the same ones, so they live here
  // rather than in the sidebar's own refs, or the two would ask twice.
  const myDay = useState<number>('nav-badges-my-day', () => 0)
  const recalls = useState<number>('nav-badges-recalls', () => 0)
  const inboxUnread = useState<number>('nav-badges-inbox-unread', () => 0)
  const automationsActive = useState<boolean>('nav-badges-automations-active', () => false)
  return {
    request,
    supportUnread,
    recallsMine,
    myDay,
    recalls,
    inboxUnread,
    automationsActive,
    refresh: (only?: NavBadge[]) => {
      request.value = { seq: request.value.seq + 1, only: only ?? null }
    },
  }
}

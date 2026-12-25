// Who has an Inbox conversation, in the words of its header and its row in
// the list: the receptionist, one of the team, or nobody yet.

export interface InboxAnswering {
  state: 'none' | 'handling' | 'paused' | 'needs_human'
  /** Who took it off the receptionist, by name. */
  by: string | null
}

export function whoAnswersLabel(a: InboxAnswering, myName: string | null, t: (en: string, es: string) => string, quiet = false): string {
  if (a.state === 'needs_human') return t('Your turn', 'Te toca a ti')
  if (a.state === 'paused') {
    if (!a.by) return t('The team answers', 'Responde el equipo')
    if (a.by === myName) return t('You answer', 'Respondes tú')
    const first = a.by.split(' ')[0]
    return t(`${first} answers`, `Responde ${first}`)
  }
  return quiet ? t('AI stopped', 'IA parada') : t('AI answers', 'Responde la IA')
}

import { syncListingLine } from './spinalListings'

// "Copiar última nota" on Mi Día's SOAP note: today's note takes what the
// previous visit's said in each section -- the same text the grey line under
// each field shows, so what is copied is what was on screen.
//
// The listing line ("Ajustado: …", Action's first line) is not text anyone
// wrote: it is kept in step with the listing beside the note. So it does not
// make today's note "written", the previous visit's is not copied (its
// listing is "Igual que la última"'s to bring), and today's stays where it is.
export type SoapSection = 'Subjective' | 'Objective' | 'Action' | 'Plan'
export type SoapValues = Record<SoapSection, string>

/** Nothing typed yet: every section empty, a listing line aside. */
export function soapNoteIsBlank(note: SoapValues): boolean {
  return !note.Subjective.trim() && !note.Objective.trim() && !syncListingLine(note.Action, '').trim() && !note.Plan.trim()
}

/** Today's note with each section the previous visit wrote, today's listing line kept. */
export function soapNoteFromPrevious(note: SoapValues, previous: Partial<Record<SoapSection, string>>): SoapValues {
  const todaysRest = syncListingLine(note.Action, '')
  const todaysListing = todaysRest === note.Action ? '' : note.Action.split('\n')[0]!
  return {
    Subjective: previous.Subjective ?? '',
    Objective: previous.Objective ?? '',
    Action: syncListingLine(syncListingLine(previous.Action ?? '', ''), todaysListing),
    Plan: previous.Plan ?? '',
  }
}

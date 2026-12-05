// A patient's goals (patients.goals) as the chips the patient screens show.
//
// Goals are one free-text field, not a list, so they are split on the
// separators people actually type rather than pretending the schema has
// structure it does not. PracticeHub's Flags panel, which the import copies
// verbatim, is often written one item per line with a leading "- " or "•";
// the marker is the line's bullet, not part of the goal, so it is dropped
// rather than shown inside the chip.
export function patientGoalItems(goals: string | null | undefined): string[] {
  return (goals ?? '')
    .split(/[\n;,]+/)
    .map((g) => g.trim().replace(/^(?:[-*](?:\s+|$)|[•·]\s*)/, '').trim())
    .filter(Boolean)
}

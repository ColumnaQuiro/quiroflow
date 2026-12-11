// The patient record's left column reads one summary (patient_overview) for
// its notices. A tab that changes something the summary reports -- a form
// sent, returned or deleted -- calls `changed()`, and the column reads it
// again, so a notice never names a form that is no longer there.
export function usePatientRecordRefresh() {
  const tick = useState('patient-record-refresh', () => 0)
  return {
    tick: readonly(tick),
    changed: () => {
      tick.value++
    },
  }
}

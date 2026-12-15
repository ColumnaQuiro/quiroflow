import { describe, it, expect } from 'vitest'
import { isVerifactuHousekeepingTick, verifactuTransmittingAccountIds } from '../../utils/verifactuTick'

// What one minute of the VeriFactu cron works on.
describe('VeriFactu tick', () => {
  it('sends only for clinics with VeriFactu on, in the order they owe', () => {
    const owing = [{ account_id: 'live' }, { account_id: 'off' }, { account_id: 'test' }, { account_id: 'unset' }, { account_id: 'unknown' }]
    const modes = [
      { id: 'live', verifactu_mode: 'live' },
      { id: 'off', verifactu_mode: 'off' },
      { id: 'test', verifactu_mode: 'test' },
      { id: 'unset', verifactu_mode: null },
    ]
    expect(verifactuTransmittingAccountIds(owing, modes)).toEqual(['live', 'test'])
  })

  it('sends for nobody when every clinic owing has it off', () => {
    expect(verifactuTransmittingAccountIds([{ account_id: 'a' }], [{ id: 'a', verifactu_mode: 'off' }])).toEqual([])
  })

  it('does the day-scale housekeeping on the quarter hours only', () => {
    const at = (time: string) => isVerifactuHousekeepingTick(new Date(`2027-01-04T${time}Z`))
    expect([at('10:00:00'), at('10:15:30'), at('10:30:59'), at('10:45:00')]).toEqual([true, true, true, true])
    expect([at('10:01:00'), at('10:14:59'), at('10:16:00'), at('10:59:00')]).toEqual([false, false, false, false])
  })
})

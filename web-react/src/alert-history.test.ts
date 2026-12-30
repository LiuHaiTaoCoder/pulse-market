import { describe, it, expect } from 'vitest'
import { advanceAlerts, toggleMute, type AlertSnapshot } from './alert-history'
import { KEYS, DEFAULTS } from './market'
import type { Stock } from './types'

const DAY = '2026-02-10'
function sample(clock: string, price: number, day = DAY): AlertSnapshot {
  const time = day + ' ' + clock
  const stock: Stock = {
    code: 'SIM',
    name: 'Synthetic',
    sector: 'Test',
    bars: Array.from({ length: 20 }, (_, i) => ({
      date: '2026-01-' + String(i + 1).padStart(2, '0'),
      open: 10,
      close: 10,
      high: 10,
      low: 10,
      volume: 1000,
    })),
    quote: {
      time,
      prevClose: 10,
      open: 10,
      close: price,
      high: Math.max(price, 10.5),
      low: Math.min(10, price),
      volume: 1800,
    },
  }
  return {
    stocks: [stock],
    thresholds: DEFAULTS,
    now: Date.parse(time.replace(' ', 'T') + '+08:00'),
    demo: false,
  }
}
const first = sample('10:15:00', 10.5)
const next = sample('10:15:30', 10.6)
const calm = sample('10:16:00', 10.1)
const trace = (frame: ReturnType<typeof advanceAlerts>) => frame.records.get('SIM')!.conditions

describe('quote-based alert episodes', () => {
  it('records the first and latest matching quote without duplicating retries or moving recovery times', () => {
    const started = advanceAlerts(null, first)
    const duplicate = advanceAlerts(started, { ...first, now: first.now + 14000 })
    expect(trace(duplicate).rise).toMatchObject({
      phase: 'first',
      first: DAY + ' 10:15:00',
      last: DAY + ' 10:15:00',
    })
    const ongoing = advanceAlerts(duplicate, next)
    expect(trace(ongoing).rise).toMatchObject({
      phase: 'ongoing',
      first: DAY + ' 10:15:00',
      last: DAY + ' 10:15:30',
    })
    const ended = advanceAlerts(ongoing, calm)
    const repeated = advanceAlerts(ended, sample('10:16:40', 10.1))
    expect(trace(repeated).rise).toMatchObject({
      phase: 'recovered',
      first: DAY + ' 10:15:00',
      last: DAY + ' 10:15:30',
      recovered: DAY + ' 10:16:00',
    })
    const restarted = advanceAlerts(repeated, sample('10:17:00', 9.7))
    expect(trace(restarted).rise).toMatchObject({
      phase: 'first',
      first: DAY + ' 10:17:00',
      recovered: null,
      previous: { first: DAY + ' 10:15:00', recovered: DAY + ' 10:16:00' },
    })
    expect(trace(started).rise.phase).toBe('first')
  })
  it('never interprets disconnection, missing symbols, expiry, or missing metrics as recovery', () => {
    const started = advanceAlerts(null, first)
    for (const patch of [{ stocks: [] }, { now: Infinity }, { now: first.now + 180001 }]) {
      const paused = advanceAlerts(started, { ...first, ...patch })
      expect(trace(paused).rise).toMatchObject({
        phase: 'unknown',
        first: DAY + ' 10:15:00',
        recovered: null,
      })
      expect(trace(advanceAlerts(paused, sample('10:19:00', 10))).rise.recovered).toBe(DAY + ' 10:19:00')
    }
    const limited = advanceAlerts(started, {
      ...next,
      stocks: next.stocks.map((s) => ({ ...s, bars: s.bars.slice(-1) })),
    })
    expect(trace(limited).ratio).toMatchObject({ phase: 'unknown', recovered: null })
    expect(trace(limited).rise.phase).toBe('ongoing')
    expect(trace(advanceAlerts(limited, calm)).ratio.first).toBe(DAY + ' 10:15:00')
  })
  it('blocks late quotes across the table and journal until current data arrives', () => {
    const started = advanceAlerts(null, next)
    const revised = advanceAlerts(started, sample('10:15:30', 10))
    expect(trace(revised).rise).toMatchObject({ phase: 'unknown', recovered: null })
    const rollback = advanceAlerts(started, { ...sample('10:15:10', 10), now: calm.now })
    expect(rollback.stocks[0]!.quote).toBeUndefined()
    expect(trace(rollback).rise).toMatchObject({ phase: 'unknown', recovered: null })
    expect(trace(advanceAlerts(rollback, calm)).rise.recovered).toBe(DAY + ' 10:16:00')
  })
  it('resets changed rules independently and starts over at the next open', () => {
    const started = advanceAlerts(null, first)
    const changed = advanceAlerts(started, { ...next, thresholds: { ...DEFAULTS, rise: 12 } })
    expect(trace(changed).rise).toMatchObject({ phase: 'quiet', first: null, recovered: null })
    expect(trace(changed).ratio).toMatchObject({ phase: 'ongoing', first: DAY + ' 10:15:00' })
    expect(trace(advanceAlerts(changed, next)).rise.first).toBe(DAY + ' 10:15:30')
    const morning = advanceAlerts(started, sample('09:45:00', 10, '2026-02-11'))
    expect(trace(morning).rise).toMatchObject({ phase: 'quiet', first: null, recovered: null })
    expect(trace(morning).ratio.first).toBe('2026-02-11 09:45:00')
  })
  it('starts a new history on demo replay or a change of market mode', () => {
    const demo = advanceAlerts(null, { ...next, demo: true })
    expect(trace(advanceAlerts(demo, { ...first, demo: true })).rise.first).toBe(DAY + ' 10:15:00')
    expect(trace(advanceAlerts(demo, calm)).rise).toMatchObject({
      phase: 'quiet',
      first: null,
      recovered: null,
    })
  })
  it('scopes mute toggles to their stock and condition without rewriting observation history', () => {
    const one = toggleMute(new Map(), 'SIM', 'rise')
    const two = toggleMute(one, 'OTHER', 'bias')
    expect(one.size).toBe(1)
    expect(two.get('SIM')).toEqual(['rise'])
    const whole = toggleMute(two, 'SIM')
    expect(whole.get('SIM')).toEqual(KEYS)
    expect(toggleMute(whole, 'SIM', 'ratio').get('SIM')).not.toContain('ratio')
    const unmuted = toggleMute(whole, 'SIM')
    expect(unmuted.has('SIM')).toBe(false)
    expect(unmuted.get('OTHER')).toEqual(['bias'])
    expect(toggleMute(unmuted, 'OTHER', 'bias').size).toBe(0)
  })
})

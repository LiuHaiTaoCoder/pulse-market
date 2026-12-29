import { describe, expect, it } from 'vitest'
import { demoDayIndex, makeDemo } from './demo'
import { emptyLedger, summary, trade } from './paper'

describe('simulated weekday replay', () => {
  it('keeps the opening session and clip timing unchanged', () => {
    const start = makeDemo(0)
    expect(start.mode).toBe('demo')
    expect(start.stocks).toHaveLength(16)
    expect(start.stocks[0]!.quote).toEqual({
      time: '2026-12-28 14:32:00',
      open: 84.24,
      prevClose: 83.69,
      close: 86.42,
      high: 87.46,
      low: 83.14,
      volume: 40808785,
    })
    expect(start.stocks[0]!.bars).toHaveLength(320)
    expect(start.news).toHaveLength(13)
    expect(makeDemo(8).news[0]!.time).toBe('2026-12-28 14:32:40')
    const end = makeDemo(336)
    expect(end.stocks[0]!.quote).toMatchObject({
      time: '2026-12-28 15:00:00',
      close: 86.54,
      volume: 46198625,
    })
    expect(end.stocks[0]!.bars).toHaveLength(321)
    expect(end.news).toHaveLength(16)
  })

  it('round-trips weekday offsets in UTC and rejects out-of-range or malformed dates', () => {
    expect(demoDayIndex('2026-12-28')).toBe(0)
    expect(demoDayIndex('2027-01-01 15:00:00')).toBe(4)
    expect(demoDayIndex('2027-01-04 14:32:00')).toBe(5)
    expect(demoDayIndex('2027-12-13')).toBe(250)
    for (const date of ['2026-12-25', '2027-01-02', '2027-02-30', '2027-12-14', '2026-12-28 24:00:00', '']) {
      expect(demoDayIndex(date)).toBe(-1)
    }
    expect(makeDemo(-1, -5).stocks[0]!.quote).toEqual(makeDemo(0).stocks[0]!.quote)
    expect(makeDemo(999, 999).stocks[0]!.quote).toEqual(makeDemo(336, 250).stocks[0]!.quote)
  })

  it('uses the previous final close exactly for all symbols, including across a weekend', () => {
    for (const day of [1, 5, 250]) {
      const previous = makeDemo(336, day - 1)
      const next = makeDemo(0, day)
      for (const [i, s] of next.stocks.entries()) {
        const prior = previous.stocks[i]!
        expect(s.bars).toHaveLength(320)
        expect(s.bars.at(-1)).toEqual(prior.bars.at(-1))
        expect(s.quote!.prevClose).toBe(prior.quote!.close)
        expect(s.bars.at(-1)!.date < s.quote!.time.slice(0, 10)).toBe(true)
        expect(demoDayIndex(s.quote!.time)).toBe(day)
      }
    }
  })

  it('never leaks cached future sessions or unclosed bars when rewinding', () => {
    const before = makeDemo(53, 2)
    expect(makeDemo(54, 2).stocks[0]!.bars).toBe(before.stocks[0]!.bars)
    makeDemo(336, 250)
    const after = makeDemo(53, 2)
    expect(after).toEqual(before)
    const day = after.stocks[0]!.quote!.time.slice(0, 10)
    const penultimate = makeDemo(335, 2)
    const end = makeDemo(336, 2)
    for (const [i, s] of end.stocks.entries()) {
      expect(penultimate.stocks[i]!.bars.at(-1)!.date < day).toBe(true)
      expect(s.bars).toHaveLength(320)
      const { open, high, low, close, volume } = s.quote!
      expect(s.bars.at(-1)).toEqual({ date: day, open, high, low, close, volume })
    }
  })

  it('publishes distinct, explicitly simulated bulletins only at their release ticks', () => {
    const first = makeDemo(0, 1)
    const second = makeDemo(192, 1)
    const end = makeDemo(336, 1)
    expect(first.news).toHaveLength(1)
    expect(makeDemo(191, 1).news).toEqual(first.news)
    expect(second.news).toHaveLength(2)
    expect(end.news).toHaveLength(3)
    expect(end.news.slice(1)).toEqual(second.news)
    const later = makeDemo(336, 2)
    for (const item of end.news) {
      expect(item.title).toContain('模拟')
      expect(item.time.startsWith('2026-12-29')).toBe(true)
      expect(later.news.some((other) => item.title === other.title || item.id === other.id)).toBe(false)
    }
  })

  it('unlocks prior simulated inventory after moving from Friday to Monday', () => {
    const friday = makeDemo(336, 4).stocks[0]!
    const monday = makeDemo(0, 5).stocks[0]!
    const clock = (time: string) => Date.parse(time.replace(' ', 'T') + '+08:00')
    const purchase = trade(emptyLedger(), friday, 'buy', 100, clock(friday.quote!.time), {
      reason: 'Synthetic purchase',
      days: 1,
      invalidation: 'Sample invalidation',
      maxLoss: 1000,
    })
    if (!purchase.ok) throw new Error(purchase.error)
    expect(summary(purchase.book, [friday], clock(friday.quote!.time)).positions[0]!.available).toBe(0)
    expect(summary(purchase.book, [monday], clock(monday.quote!.time)).positions[0]!.available).toBe(100)
    expect(trade(purchase.book, monday, 'sell', 100, clock(monday.quote!.time)).ok).toBe(true)
  })
})

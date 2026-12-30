import { describe, expect, it } from 'vitest'
import {
  updateLedger,
  readLedger,
  availableRecords,
  summarizeDay,
  type CaptureInput,
  type Ledger,
} from './daily-records'
import { makeDemo } from './demo'
import { rankStocks } from './ranking'
import type { Stock } from './types'

const INPUT_DAY = '2026-01-20'
const NEXT = '2026-01-21'
const LATER = '2026-01-22'
const NOW = Date.parse(INPUT_DAY + 'T15:00:00+08:00')
function source(): CaptureInput {
  const stocks = 'ABCDE'.split('').map((code) => ({
    code,
    sector: 'Test',
    name: 'Synthetic ' + code,
    bars: Array.from({ length: 20 }, (_, i) => ({
      date: '2026-01-' + String(i + 1).padStart(2, '0'),
      close: 10,
      high: 11,
      low: 9,
      open: 10,
      volume: 1000,
    })),
  }))
  return { stocks, now: NOW, demo: false, partial: false }
}
function advance(stocks: Stock[], closes: Record<string, number>, date = NEXT): Stock[] {
  return stocks.map((s) => {
    const close = closes[s.code]
    if (!close) return s
    return { ...s, bars: [...s.bars, { date, close, open: close, high: close, low: close, volume: 1000 }] }
  })
}
const INITIAL: Ledger = { version: 1, enabled: true, days: [] }
function afterClose(): CaptureInput {
  return { ...source(), now: NOW + 2 * 86400000 }
}
function saved(): Ledger {
  return updateLedger(INITIAL, source())
}

describe('original selection and next-session matching', () => {
  it('keeps the first observed pool, names and tie order, ignoring same-day replacements', () => {
    const ledger = saved()
    expect(ledger.days).toHaveLength(1)
    const day = ledger.days[0]!
    expect(day.entries.map((e) => [e.code, e.position])).toEqual(['A', 'B', 'C', 'D', 'E'].map((c) => [c, 1]))
    expect(day.model).toBe('fallback')
    const input = source()
    input.stocks.shift()
    input.stocks[0]!.name = 'Edited'
    expect(updateLedger(ledger, input)).toBe(ledger)
    expect(day.entries[1]!.name).toBe('Synthetic B')
    expect(readLedger(JSON.stringify(ledger), false)).toEqual(ledger)
  })
  it('computes partial coverage without substituting lower-ranked stocks or treating missing as down', () => {
    const first = saved()
    const input = afterClose()
    const stocks = advance(
      input.stocks.filter((s) => s.code !== 'B'),
      { A: 11, C: 10, D: 20 },
    )
    const second = updateLedger(first, { ...input, stocks, partial: true })
    expect(second.days).toHaveLength(1)
    const day = second.days[0]!
    const summary = summarizeDay(day)
    expect(day.next).toBe(NEXT)
    expect(summary.top.map((e) => e.code)).toEqual(['A', 'B', 'C'])
    expect(summary).toMatchObject({
      up: 1,
      flat: 1,
      down: 0,
      pending: 1,
      checked: 2,
      average: 5,
      rate: 50,
      poolCount: 3,
      difference: null,
    })
    expect(first.days[0]!.next).toBeNull()
  })
  it('only fills the pinned date and never rewrites finalized outcomes', () => {
    const input = afterClose()
    const first = updateLedger(saved(), {
      ...input,
      stocks: advance(input.stocks, { A: 11, C: 10, D: 8, E: 10 }),
    })
    const later = advance(advance(input.stocks, { A: 13, C: 10, D: 8, E: 10 }), { B: 14 }, LATER)
    const second = updateLedger(first, { ...input, stocks: later })
    expect(second.days[0]!.entries[1]!.result).toBeNull()
    expect(second.days[0]!.entries[0]!.result).toBe(11)
    const completed = updateLedger(second, {
      ...input,
      stocks: advance(input.stocks, { A: 13, B: 9, C: 10, D: 8, E: 10 }),
    })
    expect(summarizeDay(completed.days[0]!)).toMatchObject({
      checked: 3,
      pending: 0,
      up: 1,
      flat: 1,
      down: 1,
      average: 0,
      baseline: -4,
      difference: 4,
    })
    expect(completed.days[0]!.entries[0]!.result).toBe(11)
  })
  it('flags a revised reference close and waits until the price basis agrees', () => {
    const input = afterClose()
    const pool = advance(input.stocks, { A: 9 })
    pool[0]!.bars.at(-2)!.close = 8
    const ledger = updateLedger(saved(), { ...input, stocks: pool })
    expect(ledger.days[0]!.entries[0]).toMatchObject({ close: 10, result: null, revised: true })
    expect(summarizeDay(ledger.days[0]!)).toMatchObject({
      checked: 0,
      rate: null,
      average: null,
      difference: null,
    })
    expect(
      updateLedger(ledger, { ...afterClose(), stocks: advance(source().stocks, { A: 9 }) }).days[0]!
        .entries[0],
    ).toMatchObject({ result: 9, revised: false })
  })
  it('does not record partial, stale, premature or disabled live observations', () => {
    const input = source()
    for (const patch of [
      { partial: true },
      { now: Infinity },
      { now: NOW - 1 },
      { now: NOW + 86400000 },
      { stocks: input.stocks.map((s) => ({ ...s, bars: s.bars.slice(1) })) },
    ]) {
      expect(updateLedger(INITIAL, { ...input, ...patch })).toBe(INITIAL)
    }
    const off = readLedger(null, false)!
    expect(off.enabled).toBe(false)
    expect(updateLedger(off, input)).toBe(off)
    expect(readLedger(null, true)?.enabled).toBe(true)
  })
  it('ignores early daily bars until the session is over', () => {
    const input = source()
    const ledger = saved()
    const stocks = advance(input.stocks, { A: 12 })
    expect(updateLedger(ledger, { ...input, stocks, now: NOW + 86400000 - 1 })).toBe(ledger)
    expect(updateLedger(ledger, { ...input, stocks, now: NOW + 86400000 }).days[0]!.entries[0]!.result).toBe(
      12,
    )
  })
  it('waits when a partial response may have hidden the first following session', () => {
    const input = afterClose()
    const ledger = saved()
    const gap = advance(input.stocks, { A: 12 }, LATER)
    expect(updateLedger(ledger, { ...input, stocks: gap, partial: true })).toBe(ledger)
    const recovered = advance(advance(input.stocks, { A: 11 }), { A: 12 }, LATER)
    const day = updateLedger(ledger, { ...input, stocks: recovered }).days[0]!
    expect(day.next).toBe(NEXT)
    expect(day.entries[0]!.result).toBe(11)
  })
  it('never interprets an indicative quote as a closing result', () => {
    const input = afterClose()
    const quote = {
      time: NEXT + ' 14:58:00',
      prevClose: 10,
      open: 10,
      high: 12,
      low: 10,
      close: 12,
      volume: 1000,
    }
    const ledger = saved()
    expect(updateLedger(ledger, { ...input, stocks: input.stocks.map((s) => ({ ...s, quote })) })).toBe(
      ledger,
    )
  })
  it('stores the same eligible stocks and ranks as the historical report', () => {
    const { stocks } = makeDemo(336, 0)
    const { rows, model, date } = rankStocks(stocks)
    const record = updateLedger(INITIAL, { ...source(), stocks, demo: true }).days[0]!
    expect(record).toMatchObject({ model, date })
    expect(record.entries.map((e) => [e.code, e.position])).toEqual(rows.map((r) => [r.code, r.position]))
  })
  it('deduplicates the close and the next simulated morning and masks results after a rewind', () => {
    const tick = (book: Ledger, n: number, day: number) => {
      const { stocks } = makeDemo(n, day)
      return updateLedger(book, {
        stocks,
        demo: true,
        partial: false,
        now: Date.parse(stocks[0]!.quote!.time.replace(' ', 'T') + '+08:00'),
      })
    }
    let book = tick(INITIAL, 335, 0)
    expect(book.days[0]!.entries.length).toBe(16)
    expect(book.days[0]!.model).toBe('logistic')
    const before = book.days[0]!.date
    book = tick(book, 336, 0)
    expect(book.days).toHaveLength(2)
    expect(tick(book, 0, 1)).toBe(book)
    expect(tick(tick(INITIAL, 335, 0), 0, 1).days[0]).toEqual(book.days[0])
    const shown = availableRecords(book.days, before)
    expect(shown).toHaveLength(1)
    expect(shown[0]!.next).toBeNull()
    expect(shown[0]!.entries.every((e) => e.result === null)).toBe(true)
    expect(summarizeDay(book.days[0]!).checked).toBe(3)
    expect(tick(book, 0, 0)).toBe(book)
  })
  it('does not infer a next session from a rolling window without the starting day', () => {
    const input = afterClose()
    const ledger = saved()
    const pool = advance(input.stocks, { A: 12 }, LATER).map((s) => ({
      ...s,
      bars: s.bars.filter((b) => b.date !== INPUT_DAY),
    }))
    expect(updateLedger(ledger, { ...input, stocks: pool }).days[0]!.next).toBeNull()
  })
  it('rejects malformed records, duplicate days, invalid target dates or repeated symbols', () => {
    const ledger = saved()
    const day = ledger.days[0]!
    expect(readLedger('invalid', true)).toBeNull()
    for (const days of [
      [day, day],
      [{ ...day, next: INPUT_DAY }],
      [{ ...day, entries: [day.entries[0], day.entries[0]] }],
      [{ ...day, entries: [] }],
    ]) {
      expect(readLedger(JSON.stringify({ ...ledger, days }), true)).toBeNull()
    }
  })
})

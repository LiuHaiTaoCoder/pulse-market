import { describe, expect, it } from 'vitest'
import { makeDemo } from './demo'
import { compareFund, fundCalendar, fundHistory, FUNDS } from './funds'

const START = makeDemo(0).stocks
const STOCK = START[0]!
const DATES = fundCalendar(START)
const FRIDAY = '2026-12-25'
const MONDAY = '2026-12-28'
const NEXT = fundCalendar(makeDemo(0, 1).stocks)

describe('synthetic valuation dates', () => {
  it('ignores intraday quotes, including bars dated after the last close', () => {
    const early = makeDemo(335).stocks[0]!
    const close = makeDemo(336).stocks[0]!
    expect(fundCalendar([early]).at(-1)).toBe(FRIDAY)
    expect(fundCalendar([{ ...early, bars: close.bars }])).toEqual(DATES)
    expect(fundCalendar([close])).toEqual(NEXT)
    expect(NEXT.slice(-2)).toEqual([FRIDAY, MONDAY])
  })

  it('uses the last completed bar when all quotes are absent', () => {
    expect(fundCalendar([])).toEqual([])
    expect(fundCalendar([{ ...STOCK, bars: [] }]).at(-1)).toBe(FRIDAY)
    const { bars, code, name, sector } = STOCK
    expect(fundCalendar([{ bars, code, name, sector }])).toEqual(DATES)
  })

  it('keeps every previously published value when the history window advances', () => {
    for (const id of FUNDS) {
      const current = fundHistory(id, DATES)
      const next = fundHistory(id, NEXT)
      for (const row of current.slice(1)) {
        if (row.nav !== null) expect(next.find((n) => n.date === row.date)?.nav).toBe(row.nav)
      }
    }
  })

  it('does not reveal a delayed NAV until the next session closes', () => {
    const today = fundHistory('growth', DATES)
    const later = fundHistory('growth', NEXT)
    expect(today.at(-1)).toMatchObject({ date: FRIDAY, status: 'pending', nav: null, daily: null })
    expect(later.at(-2)).toMatchObject({ date: FRIDAY, status: 'available' })
    expect(later.at(-2)?.nav).toBeGreaterThan(0)
    expect(later.at(-1)).toMatchObject({ date: MONDAY, status: 'pending', nav: null, daily: null })
    expect(fundHistory('growth', DATES)).toEqual(today)
  })

  it('preserves a missing day and never computes a daily change across it', () => {
    const rows = fundHistory('steady', NEXT)
    expect(rows.at(-2)).toMatchObject({ date: FRIDAY, status: 'missing', nav: null, daily: null })
    expect(rows.at(-1)).toMatchObject({ date: MONDAY, status: 'available', daily: null })
    expect(rows[0]?.daily).toBeNull()
  })

  it('produces finite positive four-decimal NAVs at the end of the demo', () => {
    const stocks = makeDemo(336, 250).stocks
    const dates = fundCalendar(stocks)
    expect(dates.at(-1)).toBe(stocks[0]!.bars.at(-1)!.date)
    for (const id of FUNDS) {
      for (const { nav } of fundHistory(id, dates)) {
        if (nav === null) continue
        expect(nav).toBeGreaterThan(0)
        expect(nav).toBe(Number(nav.toFixed(4)))
      }
    }
  })
})

describe('matched close-to-close comparisons', () => {
  const prices = fundHistory('balanced', DATES)
  it.each([5, 20] as const)('counts %i changes from the same baseline date', (span) => {
    const rows = compareFund(prices, STOCK, span, FRIDAY)
    expect(rows).toHaveLength(span + 1)
    const first = rows[0]!
    const last = rows.at(-1)!
    expect(first).toMatchObject({ date: STOCK.bars.at(-1 - span)!.date, stockMove: 0, fundMove: 0 })
    expect(last.close).toBe(STOCK.bars.at(-1)!.close)
    expect(last.stockMove).toBeCloseTo(100 * (last.close! / first.close! - 1))
    expect(last.fundMove).toBeCloseTo(100 * (last.nav! / first.nav! - 1))
    expect(last.daily).toBeCloseTo(100 * (last.nav! / rows.at(-2)!.nav! - 1))
  })

  it('does not substitute an older NAV for a missing or pending endpoint', () => {
    for (const id of ['steady', 'growth'] as const) {
      const history = fundHistory(id, DATES)
      const rows = compareFund(history, STOCK, 20, FRIDAY)
      expect(rows.at(-1)).toMatchObject({ date: FRIDAY, fundMove: null })
      const previous = compareFund(history, STOCK, 20, '2026-12-24')
      expect(previous.at(-1)?.fundMove).toBeTypeOf('number')
      expect(previous.at(-1)?.close).toBe(STOCK.bars.at(-2)?.close)
    }
  })

  it('leaves interior gaps open and requires both endpoints', () => {
    const gaps = prices.map((r, i) => (i === prices.length - 4 ? { ...r, nav: null } : r))
    const withoutMiddle = { ...STOCK, bars: STOCK.bars.filter((bar) => bar.date !== gaps.at(-4)!.date) }
    const rows = compareFund(gaps, withoutMiddle, 5, FRIDAY)
    expect(rows.at(-4)).toMatchObject({ nav: null, close: null, stockMove: null, fundMove: null })
    expect(rows.at(-1)).toEqual(compareFund(prices, STOCK, 5, FRIDAY).at(-1))
    const withoutStart = { ...STOCK, bars: STOCK.bars.slice(-5) }
    expect(compareFund(prices, withoutStart, 5, FRIDAY).every((r) => r.stockMove === null)).toBe(true)
    const withoutEnd = { ...STOCK, bars: STOCK.bars.slice(0, -1) }
    expect(compareFund(prices, withoutEnd, 5, FRIDAY).at(-1)?.stockMove).toBeNull()
    expect(compareFund(prices, undefined, 5, FRIDAY).at(-1)?.stockMove).toBeNull()
    const missingBase = prices.map((r, i) => (i === prices.length - 6 ? { ...r, nav: null } : r))
    expect(compareFund(missingBase, STOCK, 5, FRIDAY).every((r) => r.fundMove === null)).toBe(true)
  })

  it('does not shorten the interval or move an unknown end date', () => {
    expect(compareFund(prices.slice(-5), STOCK, 5, FRIDAY)).toEqual([])
    expect(compareFund(prices, STOCK, 5, MONDAY)).toEqual([])
  })
})

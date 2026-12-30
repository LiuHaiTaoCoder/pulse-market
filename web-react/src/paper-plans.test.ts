import { describe, expect, it } from 'vitest'
import { emptyLedger, loadLedger, saveLedger, summary, trade, type Ledger, type Plan } from './paper'
import type { Stock } from './types'

const FRIDAY = '2026-03-27'
const MONDAY = '2026-03-30'
const PLAN: Plan = { reason: 'Test trend', invalidation: 'Trend ends', days: 3, maxLoss: 5000 }
const TOP_UP: Plan = { reason: 'Test volume', invalidation: 'Volume falls', days: 5, maxLoss: 12000 }

function sample(price: number, date = FRIDAY, code = 'SIM-A'): Stock {
  const candle = { open: price, high: price, low: price, close: price, volume: 1000 }
  return {
    name: 'Sample ' + code,
    code,
    sector: 'Synthetic',
    bars: [{ ...candle, date: '2026-03-26' }],
    quote: { ...candle, time: date + ' 10:00:00', prevClose: 10 },
  }
}

function clock(stock: Stock): number {
  return Date.parse(stock.quote!.time.replace(' ', 'T') + '+08:00')
}

function fill(book: Ledger, stock: Stock, shares: number, plan?: Plan): Ledger {
  const result = trade(book, stock, plan ? 'buy' : 'sell', shares, clock(stock), plan)
  if (!result.ok) throw new Error(result.error)
  return result.book
}

describe('open paper trading plans', () => {
  it('keeps the original plans and remaining cost in fen as sales cross FIFO lots', () => {
    const first = fill(emptyLedger(), sample(10), 300, PLAN)
    const both = fill(first, sample(11), 300, TOP_UP)
    const market = sample(9.8, MONDAY)
    const partial = fill(both, market, 100)
    const result = summary(partial, [market], clock(market))
    expect(result.plans).toHaveLength(2)
    expect(result.plans.find((p) => p.id === 1)).toMatchObject({
      plan: PLAN,
      time: FRIDAY + ' 10:00:00',
      initialShares: 300,
      shares: 200,
      cost: 200333,
      unrealized: -4333,
      atRisk: false,
    })
    expect(result.plans.find((p) => p.id === 2)).toMatchObject({
      plan: TOP_UP,
      shares: 300,
      cost: 330500,
      unrealized: -36500,
      atRisk: true,
    })
    expect(result.unrealized).toBe(-40833)
    const crossed = fill(partial, market, 300)
    expect(summary(crossed, [market], clock(market)).plans).toMatchObject([
      { id: 2, plan: TOP_UP, initialShares: 300, shares: 200, cost: 220333, unrealized: -24333 },
    ])
    const residual = fill(crossed, market, 100)
    const rebound = sample(10, MONDAY)
    expect(summary(residual, [rebound], clock(rebound)).plans).toMatchObject([
      { id: 2, shares: 100, cost: 110166, unrealized: -10166, atRisk: false },
    ])
  })

  it('retires sold plans without affecting other symbols or reusing an earlier plan on reentry', () => {
    const both = fill(fill(emptyLedger(), sample(10), 100, PLAN), sample(12, FRIDAY, 'SIM-B'), 200, PLAN)
    const market = sample(11, MONDAY)
    const sold = fill(both, market, 100)
    expect(summary(sold, [market], clock(market)).plans).toMatchObject([
      { id: 2, code: 'SIM-B', shares: 200, unrealized: null, atRisk: null },
    ])
    const reopened = fill(sold, market, 100, TOP_UP)
    const { plans } = summary(reopened, [market], clock(market))
    expect(plans).toHaveLength(2)
    expect(plans.find((p) => p.code === 'SIM-A')).toMatchObject({
      id: 4,
      plan: TOP_UP,
      heldDays: 0,
      dueDate: '2026-04-04',
      unrealized: -500,
      atRisk: false,
    })
    expect(plans.find((p) => p.code === 'SIM-B')).toMatchObject({ id: 2, heldDays: 3, atRisk: null })
  })

  it.each([
    { price: 11, unrealized: 9500, atRisk: false },
    { price: 10.05, unrealized: 0, atRisk: false },
    { price: 9.56, unrealized: -4900, atRisk: false },
    { price: 9.55, unrealized: -5000, atRisk: true },
    { price: 9.54, unrealized: -5100, atRisk: true },
  ])(
    'compares net open P&L of $unrealized fen against the original allowance',
    ({ price, unrealized, atRisk }) => {
      const book = fill(emptyLedger(), sample(10), 100, PLAN)
      const stock = sample(price, MONDAY)
      expect(summary(book, [stock], clock(stock)).plans).toMatchObject([{ unrealized, atRisk }])
    },
  )

  it('counts Beijing calendar days including weekends even with pricing suspended', () => {
    const stock = sample(10)
    const book = fill(emptyLedger(), stock, 100, PLAN)
    const midnight = Date.parse(MONDAY + 'T00:00:00+08:00')
    const pending = (time: number) => summary(book, [], Infinity, time).plans[0]!
    expect(pending(clock(stock))).toMatchObject({ heldDays: 0, dueDate: MONDAY })
    expect(pending(midnight - 1).heldDays).toBe(2)
    expect(pending(midnight)).toMatchObject({ heldDays: 3, dueDate: MONDAY, unrealized: null, atRisk: null })
    expect(pending(midnight + 86400000).heldDays).toBe(4)
    expect(pending(clock(stock) - 1).heldDays).toBeNull()
    expect(pending(Infinity).heldDays).toBeNull()
  })

  it('keeps valid quotes from other symbols while rejecting stale or rewound valuations', () => {
    const first = fill(emptyLedger(), sample(10), 200, PLAN)
    const a = sample(9, MONDAY)
    const b = sample(11, MONDAY, 'SIM-B')
    b.quote!.time = MONDAY + ' 10:00:01'
    const both = fill(first, b, 100, PLAN)
    const value = summary(both, [a, b], clock(b))
    expect(value.plans.find((p) => p.code === a.code)).toMatchObject({ unrealized: -20500, atRisk: true })
    expect(value.unrealized).toBe(-21000)
    expect(summary(both, [a, b], clock(a)).plans.every((p) => p.atRisk === null)).toBe(true)
    const sell = sample(9, MONDAY)
    sell.quote!.time = MONDAY + ' 10:00:02'
    const partial = fill(both, sell, 100)
    expect(summary(partial, [a, b], clock(sell)).plans.find((p) => p.code === a.code)?.atRisk).toBeNull()
  })
  it('does not carry forward a loss warning after a quote expires or disappears', () => {
    const book = fill(emptyLedger(), sample(10), 100, PLAN)
    const stock = sample(9, MONDAY)
    const expiry = clock(stock) + 180000
    expect(summary(book, [stock], expiry).plans[0]!.atRisk).toBe(true)
    for (const stocks of [[stock], []]) {
      expect(summary(book, stocks, expiry + 1).plans).toMatchObject([
        { heldDays: 3, unrealized: null, atRisk: null },
      ])
    }
  })

  it('restores remaining plans from the original ledger without persisting derived fields', () => {
    const market = sample(9, MONDAY)
    const partial = fill(fill(emptyLedger(), sample(10), 200, PLAN), market, 100)
    const raw = saveLedger(partial)
    expect(raw).toContain('"version":1')
    expect(raw).not.toContain('"heldDays"')
    const restored = loadLedger(raw)!
    expect(summary(restored, [market], clock(market)).plans).toMatchObject([
      { id: 1, plan: PLAN, initialShares: 200, shares: 100, cost: 100250, atRisk: true },
    ])
    expect(saveLedger(restored)).toBe(raw)
    expect(summary(fill(restored, market, 100), [], clock(market)).plans).toEqual([])
  })
})

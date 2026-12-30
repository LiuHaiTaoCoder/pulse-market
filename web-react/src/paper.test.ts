import { describe, expect, it } from 'vitest'
import {
  START_CASH,
  emptyLedger,
  feeFor,
  loadLedger,
  saveLedger,
  summary,
  trade,
  type Ledger,
  type Plan,
  type TradeResult,
} from './paper'
import type { Stock } from './types'

const PLAN: Plan = { reason: 'Synthetic test', days: 5, invalidation: 'Below mock support', maxLoss: 5000 }
const DAY = '2026-03-23'
const NEXT = '2026-03-24'

function ticker(price = 10, day = DAY, code = 'SIM'): Stock {
  const bar = { open: price, high: price, low: price, close: price, volume: 250000 }
  return {
    name: 'Synthetic',
    sector: 'Laboratory',
    code,
    bars: [{ ...bar, date: '2026-03-20' }],
    quote: { ...bar, time: day + ' 14:32:00', prevClose: price },
  }
}
function now(s: Stock): number {
  return Date.parse(s.quote!.time.replace(' ', 'T') + '+08:00')
}
function filled(result: TradeResult): Ledger {
  if (!result.ok) throw new Error(result.error)
  return result.book
}
function buy(s: Stock, shares = 100, book = emptyLedger()): Ledger {
  return filled(trade(book, s, 'buy', shares, now(s), PLAN))
}

describe('simulated fills', () => {
  it('starts with 100,000 yuan and records the exact quote, plan and fees in fen', () => {
    const first = emptyLedger()
    const s = ticker(10.01)
    const book = buy(s, 100, first)
    expect(START_CASH).toBe(10_000_000)
    expect(first.trades).toHaveLength(0)
    expect(book.trades[0]).toEqual({
      id: 1,
      time: DAY + ' 14:32:00',
      side: 'buy',
      code: 'SIM',
      name: s.name,
      shares: 100,
      price: 1001,
      fee: 500,
      cash: 9_899_400,
      realized: 0,
      plan: PLAN,
    })
    expect(Object.isFrozen(book.trades)).toBe(true)
    expect(Object.isFrozen(book.trades[0])).toBe(true)
    expect(Object.isFrozen(book.trades[0]!.plan)).toBe(true)
    expect(summary(book, [s], now(s))).toMatchObject({
      cash: 9_899_400,
      equity: 9_999_500,
      marketValue: 100100,
      unrealized: -500,
      fees: 500,
      realized: 0,
      profit: -500,
      positions: [{ shares: 100, available: 0, price: 1001, cost: 100600, unrealized: -500 }],
    })
  })

  it('rounds each simulated fee independently and includes commissions in buying power', () => {
    expect(feeFor('buy', 101000)).toBe(500)
    expect(feeFor('sell', 101000)).toBe(551)
    expect(feeFor('sell', 10_000_000)).toBe(8000)
    const s = ticker()
    expect(trade(emptyLedger(), s, 'buy', 10000, now(s), PLAN)).toEqual({ ok: false, error: 'cash' })
  })

  it('rejects invalid share quantities without affecting prior executions', () => {
    const s = ticker()
    const book = buy(s)
    for (const shares of [0, -100, 99, 101, 100.1, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
      expect(trade(book, s, 'buy', shares, now(s), PLAN)).toEqual({ ok: false, error: 'shares' })
    }
    expect(book.trades).toHaveLength(1)
  })

  it('requires a complete buy plan and bounds the loss budget by the purchase cost', () => {
    const s = ticker()
    for (const changes of [
      { days: 0 },
      { days: 2.5 },
      { days: 3651 },
      { reason: ' ' },
      { invalidation: '' },
      { maxLoss: 0 },
      { maxLoss: 1.5 },
      { maxLoss: 100501 },
      { maxLoss: Infinity },
    ]) {
      expect(trade(emptyLedger(), s, 'buy', 100, now(s), { ...PLAN, ...changes })).toEqual({
        ok: false,
        error: 'plan',
      })
    }
    expect(trade(emptyLedger(), s, 'buy', 100, now(s))).toEqual({ ok: false, error: 'plan' })
    expect(trade(emptyLedger(), s, 'buy', 100, now(s), { ...PLAN, maxLoss: 100500 }).ok).toBe(true)
  })

  it('blocks expired, missing, future, malformed, out-of-session and sub-fen quotes', () => {
    const s = ticker()
    const t = now(s)
    const execute = (item: Stock, clock: number) => trade(emptyLedger(), item, 'buy', 100, clock, PLAN)
    const blocked = { ok: false, error: 'quote' }
    expect(execute(s, t + 180000).ok).toBe(true)
    expect(execute(s, t + 180001)).toEqual(blocked)
    expect(execute(s, t - 1)).toEqual(blocked)
    expect(execute(ticker(10.011), t)).toEqual(blocked)
    for (const patch of [{ high: 9 }, { close: NaN }, { volume: 0 }, { prevClose: 0 }]) {
      expect(execute({ ...s, quote: { ...s.quote!, ...patch } }, t)).toEqual(blocked)
    }
    s.quote!.time = DAY + ' 12:00:00'
    expect(execute(s, now(s))).toEqual(blocked)
    delete s.quote
    expect(execute(s, t)).toEqual(blocked)
  })
})

describe('inventory and P&L', () => {
  it('only unlocks previous-day shares after a same-day top-up', () => {
    const a = ticker()
    const b = ticker(20, NEXT)
    const first = buy(a)
    expect(trade(first, a, 'sell', 100, now(a))).toEqual({ ok: false, error: 'available' })
    const second = buy(b, 100, first)
    expect(summary(second, [b], now(b)).positions[0]!.available).toBe(100)
    expect(trade(second, b, 'sell', 200, now(b))).toEqual({ ok: false, error: 'available' })
    const third = filled(trade(second, b, 'sell', 100, now(b)))
    expect(summary(third, [b], now(b))).toMatchObject({
      positions: [{ available: 0, shares: 100, cost: 200500 }],
      realized: 98900,
      unrealized: -500,
      profit: 98400,
    })
    expect(trade(third, a, 'buy', 100, now(a), PLAN)).toEqual({ ok: false, error: 'time' })
  })

  it('conserves all cost-basis cents across partial sales and complete liquidation', () => {
    const s = ticker(12, NEXT)
    const first = buy(ticker(), 300)
    const second = filled(trade(first, s, 'sell', 100, now(s)))
    expect(second.trades[1]).toMatchObject({ id: 2, fee: 560, realized: 19273 })
    expect(summary(second, [s], now(s)).positions[0]).toMatchObject({
      cost: 200333,
      shares: 200,
      available: 200,
    })
    const third = filled(trade(second, s, 'sell', 200, now(s)))
    expect(summary(third, [], now(s))).toEqual({
      positions: [],
      plans: [],
      equity: 10_058_320,
      cash: 10_058_320,
      fees: 1680,
      marketValue: 0,
      unrealized: 0,
      profit: 58320,
      realized: 58320,
    })
  })

  it('withholds account totals when any holding cannot be priced', () => {
    const a = ticker()
    const b = ticker(9, DAY, 'SIM2')
    const book = buy(b, 100, buy(a))
    const incomplete = summary(book, [a], now(a))
    expect(incomplete).toMatchObject({
      cash: 9_809_000,
      equity: null,
      marketValue: null,
      profit: null,
      unrealized: null,
    })
    expect(incomplete.positions[0]!.marketValue).toBe(100000)
    expect(incomplete.positions[1]).toMatchObject({ price: null, marketValue: null, unrealized: null })
    expect(summary(book, [a, b], now(a) + 180001).equity).toBeNull()
    expect(summary(book, [a, b], now(a)).profit).toBe(-1000)
  })
})

describe('ledger persistence', () => {
  it('round-trips immutable history and distinguishes no save from a damaged save', () => {
    const s = ticker(9, NEXT)
    const book = filled(trade(buy(ticker(), 200), s, 'sell', 100, now(s)))
    const raw = saveLedger(book)
    expect(loadLedger(null)).toEqual(emptyLedger())
    expect(loadLedger(raw)).toEqual(book)
    expect(summary(loadLedger(raw)!, [s], now(s))).toEqual(summary(book, [s], now(s)))
    for (const invalid of ['', '{}', 'null', raw.slice(0, -1), raw.replace('Synthetic test', 'Changed')]) {
      expect(loadLedger(invalid)).toBeNull()
    }
  })

  it('replays accounting rules even when an inconsistent document has a matching checksum', () => {
    const buyRow = buy(ticker()).trades[0]!
    for (const patch of [{ id: 2 }, { cash: START_CASH }, { fee: 1 }, { realized: 1 }, { plan: undefined }]) {
      expect(loadLedger(saveLedger({ trades: [{ ...buyRow, ...patch }] }))).toBeNull()
    }
    const sameDaySale = { ...buyRow, id: 2, side: 'sell' as const, plan: undefined }
    expect(loadLedger(saveLedger({ trades: [buyRow, sameDaySale] }))).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { PROFILE, analyzeStock, demoProfile, overview, poolCurve, related, strongest } from './insights'
import { classify } from './market'
import { rankStocks } from './ranking'
import type { Stock } from './types'

const TIME = '2026-03-23 14:32:00'
const NOW = Date.parse('2026-03-23T06:32:00Z')

function series(code: string, prices: number[]): Stock {
  const bars = prices.map((close, i) => ({
    date: new Date(Date.UTC(2026, 2, 24 - prices.length + i)).toISOString().slice(0, 10),
    open: close,
    high: close,
    low: close,
    close,
    volume: 1000 + i,
  }))
  return { code, name: 'Synthetic ' + code, sector: 'Mock', bars }
}

function quoted(code: string, close: number): Stock {
  const stock = series(
    code,
    Array.from({ length: 21 }, () => 100),
  )
  stock.quote = {
    time: TIME,
    prevClose: 100,
    open: 100,
    high: Math.max(close, 100),
    low: Math.min(close, 100),
    close,
    volume: 1200,
  }
  return stock
}

describe('market insights', () => {
  it('excludes expired and missing quotes when live coverage is partial', () => {
    const stale = quoted('STALE', 130)
    stale.quote!.time = '2026-03-23 14:28:59'
    const rows = [stale, quoted('DOWN', 98), quoted('UP', 105), quoted('FLAT', 100), series('END', [100, 99])]
    const result = overview(rows, NOW)
    expect(result).toMatchObject({ day: '2026-03-23', fresh: true, up: 1, down: 1, flat: 1, average: 1 })
    expect(result.rows.map((row) => row.stock.code)).toEqual(['UP', 'FLAT', 'DOWN'])
  })

  it('falls back to comparable closes on the most recent date without reusing stale moves', () => {
    const stale = quoted('STALE', 135)
    const older = series('OLD', [10, 20, 40])
    older.bars.pop()
    const result = overview([stale, older, series('SHORT', [25]), series('END', [50, 48])], NOW + 180001)
    expect(result).toMatchObject({ day: '2026-03-23', fresh: false, up: 0, down: 1, flat: 1, average: -2 })
    expect(result.rows[0]!.stock).not.toHaveProperty('quote')
    expect(overview([], NOW).average).toBeNaN()
  })

  it('replaces the same-day close with the snapshot exactly once in rolling metrics', () => {
    const s = quoted('A', 95)
    const result = analyzeStock(s)
    expect(result.price).toBe(95)
    expect(result.move).toBe(-5)
    expect(result.five).toBe(-5)
    expect(result.mean).toBe(99.75)
    expect(result.peak).toBe(100)
    expect(result.drawdown).toBe(-5)
    expect(analyzeStock(series('SHORT', [50, 51])).mean).toBeNaN()
  })

  it('averages normalized cumulative performance for only the complete fixed basket', () => {
    const a = series('A', [1, 100, 120, 110])
    const b = series('B', [20, 18, 24])
    const missing = series('GAP', [5, 6, 7])
    missing.bars.splice(1, 1)
    const curve = poolCurve([a, b, missing], 2)
    expect(curve.count).toBe(2)
    expect(curve.points).toEqual([
      { date: '2026-03-21', value: 0 },
      { date: '2026-03-22', value: 5 },
      { date: '2026-03-23', value: 15 },
    ])
    expect(poolCurve([series('SINGLE', [1])], 20)).toEqual({ points: [], count: 0 })
  })

  it('matches a name, exchange-qualified code or standalone code without matching a longer ID', () => {
    const stock = { ...series('999998.SH', [50]), name: '模拟甲公司' }
    const titles = [
      '模拟甲公司发布公告',
      '999998.SH 召开会议',
      '代码 999998，已披露',
      '无关编号 12999998.SH',
      '模拟乙公司 999998.SZ',
      '合计 9999981 份',
    ]
    const flashes = titles.map((title, i) => classify({ title, id: String(i), time: TIME, source: 'Mock' }))
    expect(related(stock, flashes).map((row) => row.id)).toEqual(['0', '1', '2'])
  })

  it('accepts negative valuation and missing metrics but rejects invalid periods, dates and infinities', () => {
    const profile = demoProfile('SIM005')
    expect(PROFILE.parse({ ...profile, pb: null }).pe).toBeLessThan(0)
    for (const patch of [{ report: '2026-5' }, { asOf: '2026-02-30' }, { roe: Infinity }]) {
      expect(PROFILE.safeParse({ ...profile, ...patch }).success).toBe(false)
    }
  })
})

describe('rank explanations', () => {
  it.each([20, 95])('centers every feature on the eligible pool with %i bars', (length) => {
    const stocks = Array.from({ length: 5 }, (_, i) =>
      series(
        'S' + i,
        Array.from({ length }, (_, t) => 50 + 3 * Math.sin(t / 4 + i)),
      ),
    )
    stocks[0]!.bars.at(-1)!.volume *= 4
    stocks.push(series('INELIGIBLE', [100, 200]))
    const { rows, model } = rankStocks(stocks)
    expect(model).toBe(length === 20 ? 'fallback' : 'logistic')
    expect(rows).toHaveLength(5)
    for (const key of ['momentum', 'volumeRatio', 'trend', 'volatility'] as const) {
      const sum = rows.reduce((value, row) => value + row.effects[key], 0)
      expect(sum / rows.length).toBeCloseTo(0, 12)
    }
    const totals = rows.map((row) => Object.values(row.effects).reduce((a, b) => a + b, 0))
    expect(totals).toEqual([...totals].sort((a, b) => b - a))
  })

  it('keeps the sign of the strongest contribution and distinguishes it from a percentile score', () => {
    const flat = series(
      'FLAT',
      Array.from({ length: 20 }, () => 100),
    )
    const rising = series('UP', [...Array.from({ length: 19 }, () => 100), 106])
    const { rows } = rankStocks([flat, rising])
    const weaker = rows.find((row) => row.code === 'FLAT')!
    expect(weaker.effects.momentum).toBeCloseTo((-0.4 * Math.tanh(1)) / 2)
    expect(strongest(weaker)).toEqual({ effect: 'momentum', delta: weaker.effects.momentum })
    expect(weaker.score).toBe(0)
    const single = rankStocks([flat]).rows[0]!
    expect(single.score).toBe(50)
    expect(Object.values(single.effects).every((value) => value === 0)).toBe(true)
  })

  it('separates overnight gaps from next-session open-to-close validation', () => {
    const stocks = ['A', 'B', 'C', 'D'].map((code) => {
      const stock = series(code, [...Array.from({ length: 20 }, () => 100), 108])
      const last = stock.bars.at(-1)!
      last.open = 120
      last.high = 120
      return stock
    })
    const { validation } = rankStocks(stocks)
    expect(validation).toMatchObject({ days: 1, samples: 3, hits: 3 })
    expect(validation.topReturn).toBeCloseTo(8)
    expect(validation.topIntraday).toBeCloseTo(-10)
    expect(validation.baseIntraday).toBeCloseTo(-10)
  })
})

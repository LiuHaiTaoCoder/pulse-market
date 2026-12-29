import { z } from 'zod'
import { CHANGE, factors, latest, snapshotFresh, type Flash } from './market'
import type { Stock } from './types'
import type { RankingRow } from './ranking'

export function overview(stocks: readonly Stock[], now: number) {
  const fresh = stocks.filter((s) => snapshotFresh(s, now))
  const day =
    (fresh.length ? fresh.map((s) => s.quote!.time.slice(0, 10)) : stocks.map((s) => s.bars.at(-1)!.date))
      .sort()
      .at(-1) ?? ''
  const sample = fresh.length
    ? fresh.filter((s) => s.quote!.time.startsWith(day))
    : stocks
        .filter((s) => s.bars.at(-1)?.date === day && s.bars.length > 1)
        .map(({ name, code, sector, bars }) => ({ name, code, sector, bars }))
  const rows = sample
    .map((stock) => {
      const q = latest(stock)
      return { stock, move: CHANGE(q.close, q.prevClose) }
    })
    .sort((a, b) => b.move - a.move)
  const up = rows.filter((r) => r.move > 0).length,
    down = rows.filter((r) => r.move < 0).length
  return {
    day,
    up,
    down,
    flat: rows.length - up - down,
    rows,
    fresh: fresh.length > 0,
    average: rows.length ? rows.reduce((sum, r) => sum + r.move, 0) / rows.length : NaN,
  }
}

export function poolCurve(stocks: readonly Stock[], period: number) {
  const dates = [...new Set(stocks.flatMap((s) => s.bars.slice(-(period + 1)).map((b) => b.date)))]
    .sort()
    .slice(-(period + 1))
  if (dates.length < 2) return { points: [], count: 0 }
  const valid = stocks.flatMap((s) => {
    const byDate = new Map(s.bars.slice(-(period + 1)).map((b) => [b.date, b.close]))
    if (!dates.every((d) => byDate.has(d))) return []
    return [dates.map((d) => CHANGE(byDate.get(d)!, byDate.get(dates[0]!)!))]
  })
  if (!valid.length) return { points: [], count: 0 }
  return {
    points: dates.map((date, i) => ({
      date,
      value: valid.reduce((n, line) => n + line[i]!, 0) / valid.length,
    })),
    count: valid.length,
  }
}
export function analyzeStock(stock: Stock) {
  const q = latest(stock)
  const history = stock.bars.filter((b) => b.date < q.time.slice(0, 10))
  const price = q.close,
    move = CHANGE(price, q.prevClose)
  const window = history
    .slice(-19)
    .map((b) => b.close)
    .concat(price)
  const mean = window.length === 20 ? window.reduce((a, b) => a + b, 0) / 20 : NaN
  const peak = Math.max(...window)
  return {
    q,
    price,
    move,
    mean,
    peak,
    drawdown: window.length === 20 ? CHANGE(price, peak) : NaN,
    openMove: CHANGE(price, q.open),
    five: history.length >= 5 ? CHANGE(price, history.at(-5)!.close) : NaN,
    values: factors(stock),
  }
}
export function related(stock: Stock, items: Flash[]) {
  return items.filter((item) => {
    if (
      stock.name !== stock.code &&
      stock.name.length >= 2 &&
      !/^\d+$/.test(stock.name) &&
      item.title.includes(stock.name)
    )
      return true
    if (!/^\d{6}\.(?:SH|SZ|BJ)$/.test(stock.code))
      return item.title.match(/[A-Za-z0-9]+/g)?.includes(stock.code)
    return [...item.title.matchAll(/(?:^|[^\dA-Za-z])(\d{6})(?:\.([a-z]{2,}))?(?![\dA-Za-z])/gi)].some(
      ([, code, suffix]) =>
        code === stock.code.slice(0, 6) && (!suffix || suffix.toUpperCase() === stock.code.slice(7)),
    )
  })
}
export function strongest(row: RankingRow) {
  const names = ['momentum', 'trend', 'volatility', 'volumeRatio'] as const
  const effect = [...names].sort((a, b) => Math.abs(row.effects[b]) - Math.abs(row.effects[a]))[0]!
  const delta = row.effects[effect]
  return { effect, delta }
}
const METRIC = z.number().finite().nullable()
export const PROFILE = z.object({
  code: z.string().min(1),
  asOf: z.iso.date().nullable(),
  report: z
    .string()
    .regex(/^\d{4}-[1-4]$/)
    .nullable(),
  pe: METRIC,
  pb: METRIC,
  profit: METRIC,
  sales: METRIC,
  roe: METRIC,
  debt: METRIC,
})
export type Profile = z.infer<typeof PROFILE>
export function demoProfile(code: string): Profile {
  const i = Number(code.slice(3)) || 1
  return {
    code,
    asOf: '2026-12-25',
    report: '2026-3',
    pe: i % 5 === 0 ? -9.5 : 18.3 + i * 1.4,
    pb: 1.32 + i * 0.31,
    profit: 18.2 - i * 2.3,
    sales: 13 - i * 1.08,
    roe: 8.25 + i * 0.72,
    debt: 37.5 + i * 2.54,
  }
}

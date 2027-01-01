import type { Stock, Bar, Quote } from './types'
export { classify, deduplicate, newsKey, type Direction, type Flash } from './news-rules'
export const CHANGE = (value: number, base: number): number => (100 * (value - base)) / base
export const COLOR = (n: number): string => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat')
const NUM = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: false,
})
const SIGNED = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: 'exceptZero',
})
export const fmt = (num: number): string => (Number.isFinite(num) ? NUM.format(num) : '—')
export const signed = (num: number): string => (Number.isFinite(num) ? SIGNED.format(num) : '—')
export const pct = (num: number): string => (Number.isFinite(num) ? signed(num) + '%' : '—')
export function latest(s: Stock): Quote {
  const b = s.bars.at(-1)!
  if (s.quote && s.quote.time.slice(0, 10) >= b.date) return s.quote
  return { ...b, time: b.date, prevClose: s.bars.at(-2)?.close ?? NaN }
}
export function pastBars(s: Stock): Bar[] {
  const day = latest(s).time.slice(0, 10)
  return s.bars.filter((b) => b.date < day)
}
export function elapsed(clock: string): number {
  if (clock.length !== 19) return 1
  const minute =
    Number(clock.slice(11, 13)) * 60 + Number(clock.slice(14, 16)) + Number(clock.slice(17, 19)) / 60
  return (Math.max(0, Math.min(120, minute - 570)) + Math.max(0, Math.min(120, minute - 780))) / 240
}
export interface Thresholds {
  ratio: number
  rise: number
  amplitude: number
  bias: number
}
export const DEFAULTS: Thresholds = { ratio: 1.5, rise: 3, amplitude: 5, bias: 5 }
export const KEYS = Object.keys(DEFAULTS) as (keyof Thresholds)[]
export function factors(s: Stock): Thresholds {
  const q = latest(s)
  const history = pastBars(s)
  const mean = history.slice(-5).reduce((sum, b) => sum + b.volume, 0) / 5
  const fraction = elapsed(q.time)
  const ma = (history.slice(-19).reduce((sum, b) => sum + b.close, 0) + q.close) / 20
  return {
    ratio: history.length >= 5 && fraction > 0 ? q.volume / mean / fraction : NaN,
    rise: CHANGE(q.close, q.prevClose),
    amplitude: (100 * (q.high - q.low)) / q.prevClose,
    bias: history.length >= 19 ? CHANGE(q.close, ma) : NaN,
  }
}
const MAX_AGE_MS = 180_000
const CLOCK_SKEW_MS = 60_000
function quoteTime(quote: Quote): number {
  return Date.parse(quote.time.replace(' ', 'T') + '+08:00')
}
export function snapshotFresh(s: Stock, now: number): boolean {
  if (!s.quote || s.quote.time.slice(0, 10) < s.bars.at(-1)!.date) return false
  const age = now - quoteTime(s.quote)
  return age >= -CLOCK_SKEW_MS && age <= MAX_AGE_MS
}
export function nextSnapshotCheck(stocks: readonly Stock[], now: number): number | undefined {
  let next = Infinity
  for (const s of stocks) {
    if (!s.quote || !snapshotFresh(s, now)) continue
    const time = quoteTime(s.quote)
    // Future quotes inside the skew allowance are not executable before their timestamp.
    next = Math.min(next, time > now ? time : time + MAX_AGE_MS + 1)
  }
  return Number.isFinite(next) ? next : undefined
}

export function visibleStocks(stocks: readonly Stock[], now: number): Stock[] {
  return stocks.map((stock) => {
    if (!stock.quote || snapshotFresh(stock, now)) return stock
    const { name, code, sector, bars } = stock
    return { name, code, sector, bars }
  })
}

interface WatchRow {
  s: Stock
  move: number
}
export function compareWatchRows(a: WatchRow, b: WatchRow, order: number): number {
  if (!!a.s.quote !== !!b.s.quote) return a.s.quote ? -1 : 1
  if (!a.s.quote && !b.s.quote) {
    const byDate = b.s.bars.at(-1)!.date.localeCompare(a.s.bars.at(-1)!.date)
    if (byDate) return byDate
  }
  if (!Number.isFinite(a.move) || !Number.isFinite(b.move)) {
    return Number(Number.isFinite(b.move)) - Number(Number.isFinite(a.move))
  }
  return order * (a.move - b.move)
}
export function signals(s: Stock, thresholds: Thresholds, now: number): (keyof Thresholds)[] {
  if (!snapshotFresh(s, now)) return []
  const values = factors(s)
  return KEYS.filter((k) => Math.abs(values[k]) + 1e-10 >= thresholds[k])
}
export function asOf(stocks: readonly Stock[], date: string): Stock[] {
  return stocks
    .map(({ name, code, sector, bars }) => ({ name, code, sector, bars: bars.filter((b) => b.date <= date) }))
    .filter((s) => s.bars.at(-1)?.date === date)
}

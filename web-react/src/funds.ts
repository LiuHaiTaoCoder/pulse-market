import { CHANGE } from './market'
import type { Stock } from './types'

export const FUNDS = ['balanced', 'growth', 'steady'] as const
export type Fund = (typeof FUNDS)[number]
export type Span = 5 | 20
export interface NavRow {
  date: string
  status: 'available' | 'pending' | 'missing'
  nav: number | null
  daily: number | null
}
export interface ComparisonRow extends NavRow {
  close: number | null
  fundMove: number | null
  stockMove: number | null
}

const DAY = 86400000
const ANCHOR = Date.parse('2026-12-25')
const LOOKBACK = 20 + 1 + 5 + 1 // 20 changes, baseline, five older end dates and one prior NAV.
const SERIES = {
  balanced: [1.24, 0.021, 2],
  growth: [1.83, 0.054, 7],
  steady: [1.07, 0.004, 1],
} as const

// The demo calendar only skips weekends. Missing stock bars must not shift the requested interval.
export function fundCalendar(stocks: readonly Stock[]): string[] {
  const clock = stocks.find((s) => s.quote)?.quote?.time
  const end =
    clock?.slice(0, 10) ??
    stocks
      .map((s) => s.bars.at(-1)?.date ?? '')
      .sort()
      .at(-1)
  if (!end) return []
  let time = Date.parse(end)
  if (clock && clock.slice(11) < '15:00:00') time -= DAY
  const dates: string[] = []
  while (Number.isFinite(time) && dates.length < LOOKBACK) {
    const date = new Date(time)
    if (date.getUTCDay() % 6) dates.unshift(date.toISOString().slice(0, 10))
    time -= DAY
  }
  return dates
}

// Prices depend on the valuation date alone, including after the rolling history window moves.
function syntheticNav(id: Fund, offset: number): number {
  const [base, scale, phase] = SERIES[id]
  const n = offset + phase
  const wave = Math.sin(n / 6) + 0.4 * Math.cos(n / 2) + 0.18 * Math.sin(n * 2)
  return Math.round((base + scale * wave + n * 0.00013) * 10000) / 10000
}

export function fundHistory(id: Fund, dates: readonly string[]): NavRow[] {
  let prior: number | null = null
  return dates.map((date) => {
    const offset = (Date.parse(date) - ANCHOR) / DAY
    const pending = id === 'growth' && date === dates.at(-1)
    const missing = id === 'steady' && offset % 21 === 0
    const nav = pending || missing ? null : syntheticNav(id, offset)
    const daily = nav !== null && prior !== null ? CHANGE(nav, prior) : null
    prior = nav
    return { date, status: pending ? 'pending' : missing ? 'missing' : 'available', nav, daily }
  })
}

function move(value: number | null, start: number | null): number | null {
  return value !== null && start !== null ? CHANGE(value, start) : null
}

export function compareFund(
  history: readonly NavRow[],
  stock: Stock | undefined,
  span: Span,
  end: string,
): ComparisonRow[] {
  const index = history.findIndex((row) => row.date === end)
  if (index < span) return []
  const rows = history.slice(index - span, index + 1)
  const prices = new Map(stock?.bars.map((bar) => [bar.date, bar.close]))
  const closeOn = (date: string): number | null => {
    const value = prices.get(date)
    return value !== undefined && Number.isFinite(value) && value > 0 ? value : null
  }
  const first = rows[0]!
  const initial = closeOn(first.date)
  return rows.map((row) => {
    const close = closeOn(row.date)
    return { ...row, close, fundMove: move(row.nav, first.nav), stockMove: move(close, initial) }
  })
}

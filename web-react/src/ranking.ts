import type { Bar, Stock } from './types'

interface Factors {
  momentum: number
  volumeRatio: number
  volatility: number
  trend: number
}

export interface RankingRow extends Factors {
  code: string
  score: number
  position: number | null
  effects: Factors
}

interface Validation {
  days: number
  skippedDays: number
  samples: number
  hits: number
  baseSamples: number
  baseRate: number
  topReturn: number
  baseReturn: number
  topIntraday: number
  baseIntraday: number
}

export interface RankingResult {
  date: string
  rows: RankingRow[]
  validation: Validation
  trainingSamples: number
  model: 'logistic' | 'fallback'
}

interface Observation {
  code: string
  factors: Factors
  features: [number, number, number, number]
  nextReturn: number | undefined
  intraday: number | undefined
}

const LOOKBACK = 20
const TRAIN_DAYS = 120
const VALIDATION_DAYS = 20
const TOP_COUNT = 3

function tradable(bar: Bar): boolean {
  return Number.isFinite(bar.close) && bar.close > 0 && Number.isFinite(bar.volume) && bar.volume > 0
}

function factorsAt(window: Bar[]): Factors | undefined {
  const current = window.at(-1)
  const previous = window.at(-6)
  if (!current || !previous || !window.every(tradable)) return
  const average = window.reduce((total, bar) => total + bar.close, 0) / LOOKBACK
  const volume = window.slice(-6, -1).reduce((total, bar) => total + bar.volume, 0) / 5
  let sum = 0
  let squares = 0
  for (let i = LOOKBACK - 10; i < LOOKBACK; i++) {
    const change = 100 * (window[i]!.close / window[i - 1]!.close - 1)
    sum += change
    squares += change * change
  }
  const factors = {
    momentum: 100 * (current.close / previous.close - 1),
    volumeRatio: current.volume / volume,
    volatility: Math.sqrt(Math.max(0, squares / 10 - (sum / 10) ** 2)),
    trend: 100 * (current.close / average - 1),
  }
  return Object.values(factors).every(Number.isFinite) ? factors : undefined
}

// Calendar alignment prevents suspended sessions from silently becoming multi-day labels.
function buildPanel(stocks: readonly Stock[]): { dates: string[]; days: Observation[][] } {
  const dates = [...new Set(stocks.flatMap((stock) => stock.bars.map((bar) => bar.date)))]
    .sort()
    .slice(-(LOOKBACK + TRAIN_DAYS + VALIDATION_DAYS))
  const days: Observation[][] = dates.map(() => [])
  for (const { code, bars } of stocks) {
    const byDate = new Map(bars.map((bar) => [bar.date, bar]))
    let window: Bar[] = []
    for (const [i, date] of dates.entries()) {
      const bar = byDate.get(date)
      if (!bar) {
        window = []
        continue
      }
      window.push(bar)
      if (window.length < LOOKBACK) continue
      const factors = factorsAt(window)
      window.shift()
      if (!factors) continue
      const nextDate = dates[i + 1]
      const next = nextDate && byDate.get(nextDate)
      const change = next && tradable(next) ? 100 * (next.close / bar.close - 1) : undefined
      const intraday = next && next.open > 0 ? 100 * (next.close / next.open - 1) : undefined
      days[i]!.push({
        code,
        factors,
        // Fixed scales do not need statistics from the evaluation window.
        features: [
          Math.tanh(factors.momentum / 6),
          Math.tanh(Math.log(factors.volumeRatio)),
          Math.tanh((factors.volatility - 2) / 2),
          Math.tanh(factors.trend / 8),
        ],
        nextReturn: Number.isFinite(change) ? change : undefined,
        intraday: Number.isFinite(intraday) ? intraday : undefined,
      })
    }
  }
  return { dates, days }
}

type Weights = [number, number, number, number]

function dot(a: Weights, b: Weights): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
}

// Only earlier observations enter training. Their labels are known by this close.
function fit(
  days: Observation[][],
  index: number,
): {
  weights: Weights
  model: RankingResult['model']
  trainingSamples: number
} {
  const history = days.slice(Math.max(0, index - TRAIN_DAYS), index)
  const samples = history.flat().filter((row) => row.nextReturn !== undefined)
  const trainingSamples = samples.length
  const positives = samples.filter((row) => row.nextReturn! > 0).length
  if (
    trainingSamples < 80 ||
    history.filter((day) => day.some((row) => row.nextReturn !== undefined)).length < 20 ||
    positives === 0 ||
    positives === trainingSamples
  ) {
    return { weights: [0.4, 0.2, -0.2, 0.2], model: 'fallback', trainingSamples }
  }

  const weights: Weights = [0, 0, 0, 0]
  let bias = 0
  for (let epoch = 0; epoch < 20; epoch++) {
    const gradient: Weights = [0, 0, 0, 0]
    let offset = 0
    for (const { features, nextReturn } of samples) {
      const prediction = 1 / (1 + Math.exp(-bias - dot(weights, features)))
      const error = prediction - Number(nextReturn! > 0)
      offset += error
      gradient[0] += error * features[0]
      gradient[1] += error * features[1]
      gradient[2] += error * features[2]
      gradient[3] += error * features[3]
    }
    bias -= offset / trainingSamples
    for (let i = 0; i < weights.length; i++) {
      weights[i] = weights[i]! - (gradient[i]! / trainingSamples + 0.03 * weights[i]!)
    }
  }
  return { weights, model: 'logistic', trainingSamples }
}

function sortDay(day: Observation[], weights: Weights): Observation[] {
  return [...day].sort(
    (a, b) => dot(weights, b.features) - dot(weights, a.features) || a.code.localeCompare(b.code),
  )
}

// Keep the midpoint score for tied signals, but show their shared first position.
function groupRank(start: number, end: number, count: number): Pick<RankingRow, 'score' | 'position'> {
  if (count === 1) return { score: 50, position: null }
  return { score: 100 * (1 - (start + end) / (2 * (count - 1))), position: start + 1 }
}

function relativeScores(day: Observation[], weights: Weights): RankingRow[] {
  const sorted = sortDay(day, weights)
  const means = weights.map((_, i) => day.reduce((sum, row) => sum + row.features[i]! / day.length, 0))
  const rows: RankingRow[] = []
  let start = 0
  while (start < sorted.length) {
    const value = dot(weights, sorted[start]!.features)
    let end = start
    while (end + 1 < sorted.length && dot(weights, sorted[end + 1]!.features) === value) end++
    const rank = groupRank(start, end, sorted.length)
    for (let i = start; i <= end; i++) {
      const { code, factors, features } = sorted[i]!
      const effect = (j: number) => weights[j]! * (features[j]! - means[j]!)
      rows.push({
        code,
        ...rank,
        ...factors,
        effects: { momentum: effect(0), volumeRatio: effect(1), volatility: effect(2), trend: effect(3) },
      })
    }
    start = end + 1
  }
  return rows
}

function walkForward(days: Observation[][]): Validation {
  const result: Validation = {
    days: 0,
    skippedDays: 0,
    samples: 0,
    hits: 0,
    baseSamples: 0,
    baseRate: 0,
    topReturn: 0,
    baseReturn: 0,
    topIntraday: 0,
    baseIntraday: 0,
  }
  const last = days.length - 1
  for (let index = Math.max(LOOKBACK - 1, last - VALIDATION_DAYS); index < last; index++) {
    const day = days[index]!
    // Never substitute a different pick when tomorrow's price is missing.
    if (
      day.length < TOP_COUNT ||
      day.some((row) => row.nextReturn === undefined || row.intraday === undefined)
    ) {
      result.skippedDays++
      continue
    }
    const { weights } = fit(days, index)
    const ranked = sortDay(day, weights)
    result.days++
    result.samples += TOP_COUNT
    result.baseSamples += ranked.length
    for (const [rank, row] of ranked.entries()) {
      const change = row.nextReturn!
      result.baseRate += change > 0 ? 100 / ranked.length : 0
      result.baseReturn += change / ranked.length
      result.baseIntraday += row.intraday! / ranked.length
      if (rank < TOP_COUNT) {
        result.hits += Number(change > 0)
        result.topReturn += change / TOP_COUNT
        result.topIntraday += row.intraday! / TOP_COUNT
      }
    }
  }
  if (result.days > 0) {
    result.topReturn /= result.days
    result.baseReturn /= result.days
    result.topIntraday /= result.days
    result.baseIntraday /= result.days
    result.baseRate /= result.days
  }
  return result
}

type CurrentRanking = Omit<RankingResult, 'validation'>

function rankPanel({ dates, days }: ReturnType<typeof buildPanel>): CurrentRanking {
  const { weights, model, trainingSamples } = fit(days, Math.max(0, days.length - 1))
  return {
    date: dates.at(-1) ?? '',
    rows: relativeScores(days.at(-1) ?? [], weights),
    trainingSamples,
    model,
  }
}

// Saving a daily snapshot only needs one fit, not the historical evaluation.
export function currentRanking(stocks: readonly Stock[]): CurrentRanking {
  return rankPanel(buildPanel(stocks))
}

export function rankStocks(stocks: readonly Stock[]): RankingResult {
  const panel = buildPanel(stocks)
  return { ...rankPanel(panel), validation: walkForward(panel.days) }
}

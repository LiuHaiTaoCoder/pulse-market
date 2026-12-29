import type { Bar } from './types'

export interface ChanPivot {
  index: number
  price: number
  kind: 'high' | 'low'
  confirmedAt: number
}

export interface ChanZone {
  start: number
  end: number
  low: number
  high: number
}

export interface ChanSignal {
  index: number
  price: number
  kind: 'B1' | 'B2' | 'B3' | 'S1' | 'S2' | 'S3'
  confirmedAt: number
}

export interface ChanResult {
  pivots: ChanPivot[]
  zones: ChanZone[]
  signals: ChanSignal[]
}

interface Range {
  high: number
  low: number
  highIndex: number
  lowIndex: number
}

interface Candidate extends Omit<ChanPivot, 'confirmedAt'> {
  position: number
}

const MIN_PIVOT_GAP = 4

function mergeRanges(last: Range, next: Range, rising: boolean): Range {
  const useHigh = rising ? next.high > last.high : next.high < last.high
  const useLow = rising ? next.low > last.low : next.low < last.low
  return {
    high: useHigh ? next.high : last.high,
    highIndex: useHigh ? next.highIndex : last.highIndex,
    low: useLow ? next.low : last.low,
    lowIndex: useLow ? next.lowIndex : last.lowIndex,
  }
}

function fractal(ranges: readonly Range[]): Candidate | undefined {
  const left = ranges.at(-3)
  const middle = ranges.at(-2)
  const right = ranges.at(-1)
  if (!left || !middle || !right) return

  const position = ranges.length - 2
  // Adjacent ranges are non-inclusive, so their high and low move together.
  if (middle.high > left.high && middle.high > right.high) {
    return { position, kind: 'high', price: middle.high, index: middle.highIndex }
  }
  if (middle.low < left.low && middle.low < right.low) {
    return { position, kind: 'low', price: middle.low, index: middle.lowIndex }
  }
}

function confirmedPivots(bars: readonly Bar[]): ChanPivot[] {
  const ranges: Range[] = []
  const pivots: ChanPivot[] = []
  let pending: Candidate | undefined
  let rising = true
  for (const [index, bar] of bars.entries()) {
    const next = { high: bar.high, low: bar.low, highIndex: index, lowIndex: index }
    const last = ranges.at(-1)
    if (last) {
      const up = next.high > last.high && next.low > last.low
      const down = next.high < last.high && next.low < last.low
      if (!up && !down) {
        if (ranges.length === 1) rising = next.high + next.low >= last.high + last.low
        ranges[ranges.length - 1] = mergeRanges(last, next, rising)
        continue
      }
      rising = up
    }
    ranges.push(next)
    const point = fractal(ranges)
    if (!point) continue
    if (!pending) {
      pending = point
      continue
    }
    const extendsExtreme = point.kind === 'high' ? point.price > pending.price : point.price < pending.price
    if (!extendsExtreme) continue
    if (point.kind === pending.kind) {
      pending = point
      continue
    }
    if (point.position - pending.position < MIN_PIVOT_GAP) continue

    // Commit only the prior endpoint. The new one can still be extended.
    const { index: origin, price, kind } = pending
    pivots.push({ index: origin, price, kind, confirmedAt: index })
    pending = point
  }
  return pivots
}

function overlap(a: ChanPivot, b: ChanPivot, c: ChanPivot, d: ChanPivot): ChanZone | undefined {
  const low = Math.max(Math.min(a.price, b.price), Math.min(b.price, c.price), Math.min(c.price, d.price))
  const high = Math.min(Math.max(a.price, b.price), Math.max(b.price, c.price), Math.max(c.price, d.price))
  if (low < high) return { start: a.index, end: d.index, low, high }
}

function speed(start: ChanPivot, end: ChanPivot): number {
  return Math.abs(end.price - start.price) / (end.index - start.index)
}

function reversal(
  a: ChanPivot,
  b: ChanPivot,
  c: ChanPivot,
  d: ChanPivot,
  zone: ChanZone | undefined,
  prior: ChanSignal['kind'] | undefined,
): ChanSignal['kind'] | undefined {
  if (prior === 'B1' && d.price > b.price) return 'B2'
  if (prior === 'S1' && d.price < b.price) return 'S2'
  if (speed(c, d) >= speed(a, b)) return
  if (d.kind === 'low' && c.price < a.price && d.price < b.price && (!zone || d.price < zone.low)) {
    return 'B1'
  }
  if (d.kind === 'high' && c.price > a.price && d.price > b.price && (!zone || d.price > zone.high)) {
    return 'S1'
  }
}

/** Supply sorted, completed daily bars. All output indices refer to this exact input. */
export function analyzeChan(bars: readonly Bar[]): ChanResult {
  const pivots = confirmedPivots(bars)
  const zones: ChanZone[] = []
  const signals: ChanSignal[] = []
  const byOrigin = new Map<number, ChanSignal['kind']>()
  let zone: ChanZone | undefined
  let earliestStart = 0
  for (let i = 3; i < pivots.length; i++) {
    const a = pivots[i - 3]
    const b = pivots[i - 2]
    const c = pivots[i - 1]
    const d = pivots[i]
    if (!a || !b || !c || !d) continue
    let kind: ChanSignal['kind'] | undefined
    if (zone) {
      // A full return stroke outside the original band ends this zone.
      if (d.kind === 'low' && b.price <= zone.high && d.price > zone.high) kind = 'B3'
      if (d.kind === 'high' && b.price >= zone.low && d.price < zone.low) kind = 'S3'
      if (kind) {
        earliestStart = i - 2
        zone = undefined
      } else {
        zone.end = d.index
      }
    }
    kind ??= reversal(a, b, c, d, zone, byOrigin.get(b.index))
    if (kind) {
      signals.push({ index: d.index, price: d.price, confirmedAt: d.confirmedAt, kind })
      byOrigin.set(d.index, kind)
    }
    if (!zone && i - 3 >= earliestStart) {
      zone = overlap(a, b, c, d)
      if (zone) zones.push(zone)
    }
  }
  return { pivots, zones, signals }
}

import { analyzeChan, type ChanSignal } from './chan'
import { asOf, CHANGE } from './market'
import type { Bar, Stock } from './types'

export interface ReplayEvent {
  kind: ChanSignal['kind']
  origin: string
  confirmed: string
  price: number
  lag: number
}

export interface ReplayFrame {
  stock: Stock
  current: Bar
  change: number | undefined
  volumeRatio: number | undefined
  latestSignal: ReplayEvent | undefined
}

export interface Prediction {
  from: string
  to: string
  up: boolean
}

// Start near the end, leaving up to 20 days to reveal without inspecting prices.
export function startingDate(bars: readonly Bar[]): string {
  const last = bars.length - 1
  return bars[Math.max(0, last - Math.min(20, Math.ceil(last / 3)))]?.date ?? ''
}

export function replayFrame(source: Stock, date: string): ReplayFrame | undefined {
  // Strip even same-date live quotes before computing candles, events or practice results.
  const stock = asOf([source], date)[0]
  if (!stock) return
  const { bars } = stock
  const current = bars.at(-1)
  if (!current) return
  const previous = bars.at(-2)
  const priorVolumes = bars.slice(-6, -1)
  const mean = priorVolumes.reduce((sum, b) => sum + b.volume, 0) / 5
  const signal = analyzeChan(bars).signals.at(-1)
  const origin = signal && bars[signal.index]
  const confirmed = signal && bars[signal.confirmedAt]
  const latestSignal =
    signal && origin && confirmed
      ? {
          kind: signal.kind,
          origin: origin.date,
          confirmed: confirmed.date,
          price: signal.price,
          lag: signal.confirmedAt - signal.index,
        }
      : undefined
  return {
    stock,
    current,
    change: previous && CHANGE(current.close, previous.close),
    volumeRatio: priorVolumes.length === 5 && mean > 0 ? current.volume / mean : undefined,
    latestSignal,
  }
}

export function checkPrediction(frame: ReplayFrame, prediction: Prediction | null): boolean | undefined {
  const previous = frame.stock.bars.at(-2)
  if (!prediction || !previous || previous.date !== prediction.from || frame.current.date !== prediction.to)
    return
  const rose = frame.current.close > previous.close
  return rose === prediction.up
}

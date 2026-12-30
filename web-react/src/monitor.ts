import { factors, fmt, latest, signals, snapshotFresh, type Thresholds } from './market'
import { t } from './i18n'
import type { Stock } from './types'

function direction(key: keyof Thresholds, value: number): string {
  if (key === 'rise' && value < 0) return 'fall'
  if (key === 'bias') return value > 0 ? 'above' : 'below'
  return key
}

export type IsMuted = (code: string, key: keyof Thresholds) => boolean

export function monitorRow(stock: Stock, thresholds: Thresholds, now: number, isMuted?: IsMuted) {
  const active = snapshotFresh(stock, now)
  const quote = latest(stock)
  const values = factors(stock)
  const matches = signals(stock, thresholds, now)
  const mutedHits = matches.filter((key) => isMuted?.(stock.code, key))
  const hits = matches.filter((key) => !mutedHits.includes(key))
  const reasons = hits.map((key) => {
    const value = values[key]
    const name = direction(key, value)
    return {
      key,
      label: t('monitor.' + name),
      text: t('monitor.detail.' + name, { value: fmt(Math.abs(value)), limit: fmt(thresholds[key]) }),
    }
  })
  const partial = active && !Object.values(values).every(Number.isFinite)
  const status = !active
    ? t('factor.unavailable')
    : hits.length
      ? t('factor.hit', { n: hits.length })
      : t(mutedHits.length ? 'monitor.muted' : partial ? 'monitor.insufficient' : 'monitor.quiet')
  const first = reasons[0]
  const label = first
    ? reasons.length > 1
      ? t('monitor.more', { reason: first.label, n: reasons.length - 1 })
      : first.label
    : status
  return { stock, quote, values, hits, mutedHits, reasons, partial, active, status, label }
}
export type MonitorRow = ReturnType<typeof monitorRow>

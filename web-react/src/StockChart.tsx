import { useState, useRef, useEffect, useMemo, useId, type MouseEvent } from 'react'
import { Maximize2, Star, Info, Check, ChartCandlestick } from 'lucide-react'
import { t } from './i18n'
import { analyzeChan, type ChanResult } from './chan'
import { CHANGE, COLOR, fmt, latest, pct, signed, snapshotFresh } from './market'
import { Modal } from './Modal'
import type { Bar, Stock } from './types'

function useBounds() {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 680, height: 360 })
  useEffect(() => {
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]!.contentRect
      if (rect.width && rect.height)
        setSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) })
    })
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])
  return { ref, ...size }
}
interface Options {
  pen: boolean
  zone: boolean
  signals: boolean
}
interface PlotProps {
  stock: Stock
  size: number
  options: Options
  chan: ChanResult
  details: () => void
}
function Plot({ stock, size, options, chan, details }: PlotProps) {
  const { ref, width, height } = useBounds()
  const id = useId(),
    [cross, hover] = useState<number | null>(null)
  const q = latest(stock)
  const bars: Bar[] =
    q.time.slice(0, 10) > stock.bars.at(-1)!.date
      ? [...stock.bars, { ...q, date: q.time.slice(0, 10) }]
      : stock.bars
  const data = bars.slice(-size),
    left = bars.length - data.length
  const bottom = height - 23,
    volTop = Math.round((height - 24) * 0.81)
  const limit = Math.max(120, width - 55)
  const min = Math.min(...data.map((b) => b.low)),
    max = Math.max(...data.map((b) => b.high))
  const candlesBottom = volTop - 11
  const padding = Math.max(0.03, max - min) * Math.max(0.15, 29 / Math.max(60, candlesBottom - 64))
  const low = min - padding,
    high = max + padding
  const step = limit / data.length
  const x = (index: number) => (index + 0.5) * step
  const y = (price: number) => 6 + ((high - price) / (high - low)) * (candlesBottom - 6)
  const volMax = Math.max(...data.map((b) => b.volume))
  const volY = (volume: number) => bottom - (Math.max(1, bottom - volTop - 19) * volume) / volMax
  const active = cross === null ? undefined : data[cross]
  const point = (event: MouseEvent<SVGSVGElement>) => {
    const i = Math.floor((event.clientX - event.currentTarget.getBoundingClientRect().left) / step)
    hover(i >= 0 && i < data.length ? i : null)
  }
  const line = chan.pivots.map((p) => x(p.index - left) + ',' + y(p.price)).join(' ')
  const dates = Math.min(data.length, width > 560 ? 6 : 4)
  const ticks = Array.from({ length: dates }, (_, i) =>
    Math.round((i * (data.length - 1)) / Math.max(1, dates - 1)),
  )
  const current = data.at(-1)!
  const change = COLOR(current.close - (data.at(-2)?.close ?? current.open))
  // Keep the most recent labels when multiple signals share a small plot region.
  const placed: { cx: number; cy: number }[] = []
  const markers = chan.signals
    .filter((s) => s.index >= left)
    .reverse()
    .flatMap((s) => {
      const buy = s.kind.startsWith('B')
      const cx = Math.max(19, Math.min(limit - 19, x(s.index - left))),
        cy = y(s.price) + (buy ? 21 : -21)
      if (placed.some((p) => Math.abs(cx - p.cx) < 39 && Math.abs(cy - p.cy) < 25)) return []
      placed.push({ cx, cy })
      return [{ s, buy, cx, cy }]
    })
  return (
    <div className="plot" ref={ref}>
      <svg
        width={width}
        height={height}
        role="img"
        tabIndex={0}
        aria-label={t('chart.desc', { name: stock.name })}
        onMouseMove={point}
        onClick={point}
        onMouseLeave={() => hover(null)}
        onBlur={() => hover(null)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') hover(null)
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault()
            hover(
              Math.max(
                0,
                Math.min(data.length - 1, (cross ?? data.length - 1) + (event.key === 'ArrowLeft' ? -1 : 1)),
              ),
            )
          }
        }}
      >
        <defs>
          <clipPath id={id}>
            <rect x="0" width={limit} y="0" height={volTop} />
          </clipPath>
        </defs>
        {ticks.map((i, k) => (
          <g key={i}>
            <line className="vgrid" x1={x(i)} y1="6" x2={x(i)} y2={bottom} />
            <text
              x={k === 0 ? 0 : k === dates - 1 ? limit : x(i)}
              y={height - 4}
              textAnchor={k === 0 ? 'start' : k === dates - 1 ? 'end' : 'middle'}
            >
              {data[i]!.date.slice(5).replace('-', '/')}
            </text>
          </g>
        ))}
        {Array.from({ length: 6 }, (_, i) => {
          const v = low + ((high - low) * i) / 5
          return (
            <g key={i}>
              <line className="grid" y1={y(v)} y2={y(v)} x2={limit} />
              {Math.abs(y(v) - y(current.close)) > 17 && (
                <text x={width - 3} y={y(v) + 4} textAnchor="end">
                  {fmt(v)}
                </text>
              )}
            </g>
          )
        })}
        <line className="grid" x2={limit} y1={volTop} y2={volTop} />
        <line className="grid" x2={limit} y1={bottom} y2={bottom} />
        <g clipPath={'url(#' + id + ')'}>
          {options.zone &&
            chan.zones
              .filter((z) => z.end >= left)
              .map((z) => (
                <rect
                  className="zone"
                  key={z.start}
                  x={x(z.start - left)}
                  y={y(z.high)}
                  width={step * (z.end - z.start)}
                  height={y(z.low) - y(z.high)}
                />
              ))}
        </g>
        {data.map((b, i) => {
          const w = Math.max(1, Math.min(12, step * 0.65)),
            cx = x(i)
          return (
            <g key={b.date} className={COLOR(b.close - b.open)}>
              <path
                d={'M' + cx + ' ' + y(b.high) + 'V' + y(b.low)}
                stroke="currentColor"
                strokeWidth={Math.min(1.1, step * 0.5)}
              />
              <rect
                fill="currentColor"
                x={cx - w / 2}
                width={w}
                y={Math.min(y(b.open), y(b.close))}
                height={Math.max(1.15, Math.abs(y(b.open) - y(b.close)))}
              />
              <rect
                fill="currentColor"
                opacity={0.74}
                x={cx - w / 2}
                width={w}
                y={volY(b.volume)}
                height={bottom - volY(b.volume)}
              />
            </g>
          )
        })}
        {options.pen && (
          <g clipPath={'url(#' + id + ')'}>
            <polyline className="pen" points={line} />
            {chan.pivots
              .filter((p) => p.index >= left)
              .map((p) => (
                <circle className="pivot" key={p.index} cx={x(p.index - left)} cy={y(p.price)} r="2.5" />
              ))}
          </g>
        )}
        <g className={change}>
          <line
            x2={limit}
            y1={y(current.close)}
            y2={y(current.close)}
            stroke="currentColor"
            strokeDasharray="4 3"
            opacity=".64"
          />
          <rect x={limit} width={54} y={y(current.close) - 10} height="20" fill="currentColor" rx="3" />
          <text className="white" x={limit + 27} y={y(current.close) + 4} textAnchor="middle">
            {fmt(current.close)}
          </text>
        </g>
        {options.signals &&
          markers.map(({ s, buy, cx, cy }) => {
            return (
              <g
                key={s.index}
                className={buy ? 'up marker' : 'down marker'}
                onClick={(e) => {
                  e.stopPropagation()
                  details()
                }}
              >
                <title>
                  {t('chart.delay', { origin: bars[s.index]!.date, confirm: bars[s.confirmedAt]!.date })}
                </title>
                <path
                  fill="currentColor"
                  d={'M' + (cx - 5) + ' ' + (cy + (buy ? -9 : 9)) + 'h10l-5 ' + (buy ? -5 : 5) + 'Z'}
                />
                <rect fill="currentColor" x={cx - 18} y={cy - 10} width="36" height="20" rx="4" />
                <text x={cx} y={cy + 4} className="white" textAnchor="middle">
                  {t('chart.' + s.kind)}
                </text>
              </g>
            )
          })}
        <text x="0" y={volTop + 15}>
          {t('chart.volume')} {formatVolume((active ?? current).volume)}
        </text>
        {active && cross !== null && (
          <g pointerEvents="none">
            <path
              className="cross"
              d={'M' + x(cross) + ' 0V' + bottom + 'M0 ' + y(active.close) + 'H' + limit}
            />
            <circle
              fill="var(--blue)"
              stroke="white"
              strokeWidth="2"
              cx={x(cross)}
              cy={y(active.close)}
              r="4"
            />
          </g>
        )}
      </svg>
      {active && (
        <div className="readout">
          {t('chart.at', {
            date: active.date,
            o: fmt(active.open),
            h: fmt(active.high),
            l: fmt(active.low),
            c: fmt(active.close),
          })}
        </div>
      )}
    </div>
  )
}
function formatVolume(n: number): string {
  return n >= 10000 ? t('chart.unit', { n: fmt(n / 10000) }) : t('chart.shares', { n: Math.round(n) })
}

interface Props {
  stock: Stock
  demo: boolean
  starred: boolean
  toggle?: () => void
  beginner?: boolean
  now: number
}
export function StockChart({ stock, demo, starred, toggle, now, beginner = false }: Props) {
  const [size, period] = useState(90)
  const [options, set] = useState<Options>({ pen: !beginner, zone: !beginner, signals: !beginner })
  const [info, explain] = useState(false),
    [wide, expand] = useState(false)
  const q = latest(stock),
    delta = q.close - q.prevClose
  const chan = useMemo(() => analyzeChan(stock.bars), [stock.bars])
  const recent = chan.signals.filter(
    (s) => s.index >= stock.bars.length - size + Number(q.time.slice(0, 10) > stock.bars.at(-1)!.date),
  )
  const plot = (
    <>
      <div className="toolbar">
        <div className="period">
          <b>
            <ChartCandlestick size={16} />
            {t('chart.daily')}
          </b>
          {[60, 90, 180, 250].map((n) => (
            <button
              className={size === n ? 'active' : ''}
              key={n}
              aria-pressed={size === n}
              onClick={() => period(n)}
            >
              {t('chart.period', { n })}
            </button>
          ))}
        </div>
        <div className="toggles">
          {(['pen', 'zone', 'signals'] as const).map((k) => (
            <button key={k} aria-pressed={options[k]} onClick={() => set({ ...options, [k]: !options[k] })}>
              <span>{options[k] && <Check size={11} strokeWidth={3} />}</span>
              {t('chart.' + k)}
            </button>
          ))}
          <button className="icon mini" aria-label={t('chart.method')} onClick={() => explain(true)}>
            <Info size={15} />
          </button>
        </div>
      </div>
      <Plot key={stock.code + size} {...{ stock, size, options, chan }} details={() => explain(true)} />
    </>
  )
  return (
    <section className="panel stock-panel">
      <div className="quote-heading">
        <div className="security">
          <h1>{stock.name}</h1>
          {stock.code !== stock.name && <span>{stock.code}</span>}
          {toggle && (
            <button
              className={'icon mini ' + (starred ? 'star' : '')}
              onClick={toggle}
              aria-label={t(starred ? 'list.remove' : 'list.add')}
            >
              <Star size={18} fill={starred ? 'currentColor' : 'none'} />
            </button>
          )}
        </div>
        <div className="quote-actions">
          <span className="sector">{demo ? stock.sector : t('chart.adjust')}</span>
          <button className="icon" onClick={() => expand(true)} aria-label={t('chart.expand')}>
            <Maximize2 size={17} />
          </button>
        </div>
      </div>
      <div className="summary">
        <div className={'primary ' + COLOR(delta)}>
          <strong>{fmt(q.close)}</strong>
          <b>{signed(delta)}</b>
          <b>{pct(CHANGE(q.close, q.prevClose))}</b>
        </div>
        <div className="ohlc">
          {(
            [
              ['open', q.open],
              ['high', q.high],
              ['low', q.low],
              ['volume', q.volume],
            ] as const
          ).map(([key, val]) => (
            <span key={key}>
              {t(key === 'open' && (!toggle || !stock.quote) ? 'chart.historicalOpen' : 'chart.' + key)}
              <b className={key === 'volume' ? '' : COLOR(val - q.prevClose)}>
                {key === 'volume' ? formatVolume(val) : fmt(val)}
              </b>
            </span>
          ))}
        </div>
      </div>
      {!toggle && <small>{t('chart.noQuote', { date: q.time })}</small>}
      {toggle && !snapshotFresh(stock, now) && (
        <small className="warning">
          {t('stale')} · {q.time}
        </small>
      )}
      {plot}
      {wide && (
        <Modal title={stock.name + ' · ' + stock.code} onClose={() => expand(false)} wide>
          {plot}
        </Modal>
      )}
      {info && (
        <Modal title={t('chart.method')} onClose={() => explain(false)}>
          <div className="dialog-body">
            <p>{t('chart.explain')}</p>
            {recent.length ? (
              [...recent].reverse().map((s) => (
                <div key={s.index} className="confirmed">
                  <b className={s.kind.startsWith('B') ? 'up' : 'down'}>
                    {t('chart.' + s.kind)} {fmt(s.price)}
                  </b>
                  <span>
                    {t('chart.delay', {
                      origin: stock.bars[s.index]!.date,
                      confirm: stock.bars[s.confirmedAt]!.date,
                    })}
                  </span>
                </div>
              ))
            ) : (
              <p>{t('chart.none')}</p>
            )}
            <p>{t('chart.rules')}</p>
            <small>
              {t(demo ? 'chart.synthetic' : 'chart.adjust')} · {t('chart.pending')}
            </small>
          </div>
        </Modal>
      )}
    </section>
  )
}

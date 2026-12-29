import { useEffect, useState, type ReactElement } from 'react'
import {
  ChartCandlestick,
  ChevronLeft,
  ChevronRight,
  History,
  Pause,
  Play,
  ScanLine,
  Target,
} from 'lucide-react'
import { t } from './i18n'
import { COLOR, fmt, pct } from './market'
import { checkPrediction, replayFrame, startingDate, type Prediction, type ReplayFrame } from './replay-model'
import { StockChart } from './StockChart'
import { MissingStock } from './MissingStock'
import type { Stock } from './types'
import './replay.css'

interface ReplayProps {
  stocks: Stock[]
  initialCode: string
  demo: boolean
}

interface SessionProps {
  stocks: Stock[]
  stock: Stock
  demo: boolean
  choose: (code: string) => void
  date: string
  setDate: (day: string) => void
}

interface ReadingProps {
  frame: ReplayFrame
  seek: (date: string) => void
}

interface PracticeProps {
  frame: ReplayFrame
  prediction: Prediction | null
  guess: (up: boolean) => void
  playing: boolean
  end: boolean
}

function Reading({ frame, seek }: ReadingProps): ReactElement {
  const { current, change, volumeRatio, latestSignal: signal } = frame
  const body = current.close - current.open
  const fresh = signal?.confirmed === current.date
  return (
    <>
      <section className="panel replay-note">
        <h3>
          <ChartCandlestick size={17} aria-hidden />
          {t('replay.candle')}
        </h3>
        <b className={COLOR(body)}>{t('replay.' + COLOR(body))}</b>
        <p>
          {t(body > 0 ? 'replay.bodyUp' : body < 0 ? 'replay.bodyDown' : 'replay.bodyFlat', {
            n: fmt(Math.abs(body)),
          })}
          {change === undefined ? t('replay.noChange') : t('replay.change', { n: pct(change) })}
          {volumeRatio !== undefined && t('replay.volume', { n: fmt(volumeRatio) })}
        </p>
      </section>
      <section className="panel replay-note">
        <h3>
          <ScanLine size={17} aria-hidden />
          {t('replay.signal')}
        </h3>
        {signal && fresh ? (
          <>
            <b className={signal.kind.startsWith('B') ? 'up' : 'down'}>
              {t('replay.confirmed', { kind: t('chart.' + signal.kind) })}
            </b>
            <div className="replay-point">
              {t('replay.point', { date: signal.origin, price: fmt(signal.price) })}
              <br />
              {t('replay.delay', { date: signal.confirmed, n: signal.lag })}
            </div>
            <p>
              {t('replay.' + signal.kind)}
              {t('replay.caution')}
            </p>
          </>
        ) : (
          <>
            <b>{t('replay.none')}</b>
            {signal ? (
              <>
                <p>{t('replay.earlier', { date: signal.confirmed, kind: t('chart.' + signal.kind) })}</p>
                <button className="link" onClick={() => seek(signal.confirmed)}>
                  {t('replay.previousSignal')}
                  <ChevronRight size={14} aria-hidden />
                </button>
              </>
            ) : (
              <p>{t('replay.waiting')}</p>
            )}
          </>
        )}
      </section>
    </>
  )
}

function Practice({ frame, prediction, guess, playing, end }: PracticeProps): ReactElement {
  const correct = checkPrediction(frame, prediction)
  return (
    <section className="panel replay-note">
      <h3>
        <Target size={17} aria-hidden />
        {t('replay.practice')}
      </h3>
      <div role="status">
        {prediction && correct !== undefined && frame.change !== undefined && (
          <p className="replay-result">
            {t('replay.result', {
              status: t(correct ? 'replay.hit' : 'replay.miss'),
              date: prediction.from,
              choice: t(prediction.up ? 'replay.higher' : 'replay.lower'),
              change: pct(frame.change),
            })}
          </p>
        )}
      </div>
      <p>{t(end ? 'replay.end' : playing ? 'replay.pausePractice' : 'replay.question')}</p>
      {!end && !playing && (
        <div className="replay-choices">
          <button className="btn" onClick={() => guess(true)}>
            {t('replay.higher')}
          </button>
          <button className="btn" onClick={() => guess(false)}>
            {t('replay.lower')}
          </button>
        </div>
      )}
    </section>
  )
}

function Session({ stocks, stock, demo, choose, date, setDate }: SessionProps): ReactElement {
  const { bars } = stock
  const [prediction, setPrediction] = useState<Prediction | null>(null)
  const [playing, setPlaying] = useState(false)
  const frame = replayFrame(stock, date)
  const index = frame ? frame.stock.bars.length - 1 : -1
  const next = index >= 0 ? bars[index + 1]?.date : undefined
  const first = bars[0]!.date
  const last = bars.at(-1)!.date
  const active = playing && !!next
  useEffect(() => {
    if (!active || !next) return
    const timer = window.setTimeout(() => {
      setDate(next)
      if (next === last) setPlaying(false)
    }, 1400)
    return () => window.clearTimeout(timer)
  }, [active, next, last, setDate])

  function seek(target: string): void {
    setPlaying(false)
    setPrediction(null)
    setDate(target)
  }
  function play(): void {
    setPrediction(null)
    if (!next) setDate(first)
    setPlaying(!active)
  }
  function guess(up: boolean): void {
    if (!next || active) return
    setPrediction({ from: date, to: next, up })
    setDate(next)
  }
  const selector = (
    <select
      className="btn"
      aria-label={t('replay.stock')}
      value={stock.code}
      onChange={(e) => choose(e.target.value)}
    >
      {stocks.map((s) => (
        <option key={s.code} value={s.code}>
          {s.name} {s.code}
        </option>
      ))}
    </select>
  )
  if (!frame) {
    return (
      <div className="panel replay-note">
        <p>{t('replay.removed', { name: stock.name, date })}</p>
        {selector}
        <button className="btn" onClick={() => seek(first)}>
          {t('replay.reset')}
        </button>
      </div>
    )
  }
  return (
    <div className="reports replay">
      <section className="panel replay-controls">
        <div className="replay-top">
          <h2>
            <History size={20} aria-hidden />
            {t('replay.title')}
          </h2>
          <div className="replay-selects">
            {selector}
            <select
              className="btn"
              aria-label={t('replay.date')}
              value={date}
              onChange={(e) => seek(e.target.value)}
            >
              {bars.map((b) => (
                <option key={b.date} value={b.date}>
                  {b.date}
                </option>
              ))}
            </select>
          </div>
          <div className="replay-buttons">
            <button className="btn" disabled={!index} onClick={() => seek(bars[index - 1]!.date)}>
              <ChevronLeft size={15} aria-hidden />
              {t('replay.previous')}
            </button>
            <button className="btn primary-btn" disabled={bars.length === 1} onClick={play}>
              {active ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />}
              {t(active ? 'replay.pause' : next ? 'replay.play' : 'replay.again')}
            </button>
            <button className="btn" disabled={!next} onClick={() => next && seek(next)}>
              {t('replay.next')}
              <ChevronRight size={15} aria-hidden />
            </button>
          </div>
        </div>
        <div className="replay-track">
          <button
            className="link"
            aria-label={t('replay.jumpFirst')}
            disabled={!index}
            onClick={() => seek(first)}
          >
            {first}
          </button>
          <input
            type="range"
            aria-label={t('replay.track')}
            aria-valuetext={date}
            min={1}
            max={bars.length}
            value={index + 1}
            disabled={bars.length === 1}
            onChange={(e) => seek(bars[e.target.valueAsNumber - 1]!.date)}
          />
          <button
            className="link"
            aria-label={t('replay.jumpLast')}
            disabled={!next}
            onClick={() => seek(last)}
          >
            {last}
          </button>
          <span>{t('replay.progress', { n: index + 1, total: bars.length })}</span>
        </div>
        <p>
          {t('replay.intro')}
          {!demo && t('replay.adjusted')}
        </p>
      </section>
      <div className={index ? 'replay-grid' : 'replay-grid replay-first'}>
        <StockChart stock={frame.stock} demo={demo} starred={false} now={0} />
        <aside className="replay-aside">
          <Reading frame={frame} seek={seek} />
          <Practice frame={frame} prediction={prediction} guess={guess} playing={active} end={!next} />
        </aside>
      </div>
    </div>
  )
}

export function Replay({ stocks, initialCode, demo }: ReplayProps): ReactElement {
  const [selected, choose] = useState<string | null>(null)
  const available = stocks.filter((s) => s.bars.length > 0)
  const code = selected ?? initialCode
  const stock = available.find((s) => s.code === code)
  // Keep the day fixed across symbol switches. Reset guesses and playback via the session key.
  const [day, setDay] = useState(() => (stock ? startingDate(stock.bars) : null))
  if (!available.length) return <div className="panel replay-note">{t('replay.noStock')}</div>
  if (!stock) return <MissingStock code={code} stocks={available} choose={choose} />
  return (
    <Session
      key={stock.code}
      stocks={available}
      stock={stock}
      demo={demo}
      choose={choose}
      date={day ?? startingDate(stock.bars)}
      setDate={setDay}
    />
  )
}

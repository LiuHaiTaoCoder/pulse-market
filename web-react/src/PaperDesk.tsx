import { useState, useEffect, useRef } from 'react'
import { NotebookPen, Wallet, FastForward, ClipboardList, ArrowRight } from 'lucide-react'
import { t } from './i18n'
import { Term } from './Guide'
import { EmptyPlans, HoldingPlans, PlanNotice } from './HoldingPlans'
import {
  trade,
  currentPrice,
  loadLedger,
  saveLedger,
  summary,
  feeFor,
  emptyLedger,
  type Ledger,
  type Trade,
  type Position,
} from './paper'
import { COLOR, fmt, pct } from './market'
import { analyzeStock } from './insights'
import { rankStocks } from './ranking'
import type { Stock } from './types'

const MONEY = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
function money(n: number | null) {
  return n === null ? '—' : MONEY.format(n / 100)
}
interface Props {
  stocks: Stock[]
  demo: boolean
  now: number
  calendarNow: number
  accountStore: PaperStore
  day: number
  advance: () => void
  selected: string
  select: (code: string) => void
  study: (code: string) => void
}
interface Stored {
  book: Ledger | null
  memory: boolean
  original: string | null
}
function read(key: string): Stored {
  try {
    const original = localStorage.getItem(key)
    return { book: loadLedger(original), original, memory: false }
  } catch {
    return { book: emptyLedger(), original: null, memory: true }
  }
}

interface PaperStore {
  key: string
  store: Stored
  update: (next: Stored) => void
}

// The parent desk is keyed by market mode and stays mounted across page changes.
export function usePaperStore(demo: boolean): PaperStore {
  const key = 'pulse.paper.v1.' + (demo ? 'demo' : 'live')
  const [store, update] = useState(() => read(key))
  useEffect(() => {
    if (store.memory) return
    const reload = (event: StorageEvent) => {
      if (event.key === key || event.key === null) update(read(key))
    }
    window.addEventListener('storage', reload)
    return () => window.removeEventListener('storage', reload)
  }, [key, store.memory])
  return { key, store, update }
}

interface NoticeProps extends Pick<Props, 'stocks' | 'accountStore' | 'now' | 'calendarNow'> {
  open: () => void
}

export function PaperNotice({ accountStore, stocks, now, calendarNow, open }: NoticeProps) {
  const { book } = accountStore.store
  if (!book?.trades.length) return null
  return <PlanNotice plans={summary(book, stocks, now, calendarNow).plans} open={open} />
}

function evidence(stock: Stock, stocks: Stock[]): string {
  const { five, mean } = analyzeStock(stock)
  const ranking = rankStocks(stocks)
  const row = ranking.rows.find((item) => item.code === stock.code)
  const place =
    row && row.position !== null
      ? t('guide.rank', { index: row.position, n: ranking.rows.length })
      : t('guide.noRank')
  return t('paper.evidence', {
    change: pct(five),
    mean: fmt(mean),
    date: ranking.date,
    place,
    model: t(ranking.model === 'logistic' ? 'rank.model' : 'rank.fallback'),
  })
}
function Log({ book }: { book: Ledger }) {
  return (
    <div className="paper-log">
      {!book.trades.length && <p className="hint">{t('paper.noLog')}</p>}
      {[...book.trades].reverse().map((row) => (
        <article key={row.id}>
          <div>
            <b>{row.name}</b>
            <b className={row.side === 'buy' ? 'up' : 'down'}>
              {t(row.side === 'buy' ? 'paper.bought' : 'paper.sold')}
            </b>
            <span>{t('paper.execution', { n: row.shares, price: money(row.price) })}</span>
            <small>{row.time}</small>
          </div>
          <p>{t('paper.balance', { cash: money(row.cash), fee: money(row.fee) })}</p>
          {row.plan ? (
            <>
              <p>
                <b>{t('paper.reason')}</b> {row.plan.reason}
              </p>
              <p>
                <b>{t('paper.invalid')}</b> {row.plan.invalidation}
              </p>
              <small>{t('paper.plan', { n: row.plan.days, v: money(row.plan.maxLoss) })}</small>
              {row.plan.evidence && <p>{row.plan.evidence}</p>}
            </>
          ) : (
            <p className={COLOR(row.realized)}>{t('paper.outcome', { profit: money(row.realized) })}</p>
          )}
        </article>
      ))}
    </div>
  )
}
function Holdings({
  positions,
  study,
  sell,
}: {
  positions: Position[]
  study: (code: string) => void
  sell: (code: string) => void
}) {
  if (!positions.length)
    return (
      <div className="paper-empty">
        <Wallet size={27} />
        <p>{t('paper.empty')}</p>
      </div>
    )
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {[
              'list.stock',
              'paper.shares',
              'paper.available',
              'paper.cost',
              'list.price',
              'paper.unrealized',
              'paper.action',
            ].map((k) => (
              <th key={k}>{t(k)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {positions.map((p) => (
            <tr key={p.code}>
              <td>
                <button disabled={p.price === null} className="stock-link" onClick={() => study(p.code)}>
                  {p.name}
                </button>
              </td>
              <td>{p.shares}</td>
              <td>{p.available}</td>
              <td>{money(p.cost / p.shares)}</td>
              <td>{money(p.price)}</td>
              <td className={COLOR(p.unrealized ?? 0)}>{money(p.unrealized)}</td>
              <td>
                <button
                  className="link"
                  disabled={p.price === null || p.available === 0}
                  onClick={() => sell(p.code)}
                >
                  {t('paper.sell')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
export function PaperDesk(props: Props) {
  const { stocks, selected, demo, day, advance, now, select, study } = props
  const { key, store, update } = props.accountStore
  const [side, mode] = useState<Trade['side']>('buy')
  const reasonInput = useRef<HTMLTextAreaElement>(null)
  const [count, setCount] = useState('100')
  const [message, notice] = useState(''),
    [error, warn] = useState('')
  const book = store.book
  const account = summary(book ?? emptyLedger(), stocks, now, props.calendarNow)
  const stock = stocks.find((s) => s.code === selected)
  const holding = account.positions.find((p) => p.code === selected)
  const buying = side === 'buy'
  const clock = stock?.quote?.time ?? ''
  const valid = stock ? currentPrice(stock, now) : null
  const amount = (valid ?? 0) * Number(count)
  const fees = feeFor(side, amount)
  useEffect(() => {
    if (store.memory) return
    function sync(e: StorageEvent) {
      if (e.key === key || e.key === null) {
        notice('')
        warn(t('paper.conflict'))
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key, store.memory])
  function switchSide(value: Trade['side']) {
    mode(value)
    notice('')
    warn('')
    setCount('100')
  }
  function execute(form: HTMLFormElement) {
    notice('')
    warn('')
    if (!book || !stock) return
    const values = new FormData(form)
    const plan = {
      reason: String(values.get('reason') ?? '').trim(),
      invalidation: String(values.get('invalid') ?? '').trim(),
      days: Number(values.get('days')),
      maxLoss: Math.round(Number(values.get('risk')) * 100),
      evidence: buying ? evidence(stock, stocks) : undefined,
    }
    const tradeTime = demo ? now : Math.max(now, Date.now())
    const result = trade(book, stock, side, Number(count), tradeTime, buying ? plan : undefined)
    if (!result.ok) {
      warn(t('paper.error.' + result.error))
      return
    }
    const next = saveLedger(result.book)
    if (!store.memory) {
      try {
        if (localStorage.getItem(key) !== store.original) {
          warn(t('paper.conflict'))
          return
        }
        if (demo) {
          if (Number(localStorage.getItem('pulse.sim-day')) !== day) {
            warn(t('paper.conflict'))
            return
          }
          localStorage.setItem(
            'pulse.sim-resume.' + day,
            String(Math.round((now - Date.parse(clock.slice(0, 10) + 'T14:32:00+08:00')) / 5000)),
          )
        }
        localStorage.setItem(key, next)
      } catch {
        warn(t('paper.noSpace'))
        return
      }
    }
    update({ book: result.book, memory: store.memory, original: next })
    notice(
      t('paper.ok', {
        side: t(buying ? 'paper.bought' : 'paper.sold'),
        name: stock.name,
        n: count,
        price: money(result.book.trades.at(-1)!.price),
      }),
    )
    form.reset()
    setCount('100')
  }
  return (
    <div className="paper-shell">
      <header className="study-head">
        <h1>{t('paper.title')}</h1>
        <small>{demo ? t('paper.asOf', { time: clock }) : t('paper.live')}</small>
        {demo && (
          <div>
            <button
              className="btn"
              disabled={day >= 250 || !Number.isFinite(now)}
              title={t('paper.advanceNote')}
              onClick={() => {
                notice('')
                warn('')
                advance()
              }}
            >
              <FastForward size={15} />
              {t(day >= 250 ? 'paper.end' : 'paper.nextDay')}
            </button>
          </div>
        )}
      </header>
      <section className="panel validation account">
        <div className="stats">
          {(['equity', 'cash', 'marketValue', 'profit'] as const).map((k) => (
            <div key={k}>
              <span>{t('paper.' + (k === 'equity' ? 'total' : k === 'marketValue' ? 'value' : k))}</span>
              <strong className={k === 'profit' ? COLOR(account.profit ?? 0) : ''}>
                {book ? money(account[k]) : '—'}
              </strong>
            </div>
          ))}
        </div>
        <div className="paper-caption">
          {t('paper.caption')} {account.equity === null && t('paper.noData')}
        </div>
      </section>
      {(!book || store.memory) && (
        <div role="alert" className="warning">
          {t(book ? 'paper.memory' : 'paper.invalidBook')}
        </div>
      )}
      {book &&
        (account.plans.length > 0 ? (
          <HoldingPlans plans={account.plans} />
        ) : (
          <EmptyPlans
            onStart={
              buying
                ? () => {
                    reasonInput.current?.focus({ preventScroll: true })
                    reasonInput.current?.scrollIntoView({ block: 'center' })
                  }
                : null
            }
          />
        ))}
      <div className="paper-grid">
        <section className="panel paper-form">
          <header className="panel-head">
            <h2>
              <NotebookPen size={18} className="blue" />
              {t('paper.order')}
            </h2>
            <Term name="tplus" />
          </header>
          <div className="study-tabs">
            {(['buy', 'sell'] as const).map((k) => (
              <button key={k} type="button" aria-pressed={side === k} onClick={() => switchSide(k)}>
                {t('paper.' + k)}
              </button>
            ))}
          </div>
          <form
            key={selected + side}
            onSubmit={(e) => {
              e.preventDefault()
              execute(e.currentTarget)
            }}
          >
            <label>
              {t('paper.pick')}
              <select
                value={selected}
                onChange={(e) => {
                  select(e.target.value)
                  switchSide(side)
                }}
              >
                {!stock && (
                  <option value={selected} disabled>
                    {t('monitor.option', { code: selected })}
                  </option>
                )}
                {stocks.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.name} {s.code}
                  </option>
                ))}
              </select>
            </label>
            <div className="paper-line">
              <label>
                {t('paper.amount')}
                <input
                  required
                  type="number"
                  min={100}
                  step={100}
                  max={100000000}
                  value={count}
                  onChange={(e) => setCount(e.target.value)}
                />
              </label>
              <div>
                <span>{t('paper.price')}</span>
                <b>{valid ? fmt(valid / 100) : '—'}</b>
              </div>
            </div>
            {buying ? (
              <>
                <label>
                  {t('paper.reason')}
                  <textarea
                    ref={reasonInput}
                    name="reason"
                    rows={2}
                    maxLength={500}
                    required
                    placeholder={t('paper.example')}
                  />
                </label>
                <label>
                  {t('paper.invalid')}
                  <textarea name="invalid" rows={2} maxLength={500} required placeholder={t('paper.exit')} />
                </label>
                <div className="paper-line">
                  <label>
                    {t('paper.day')}
                    <input required name="days" min="1" max="3650" type="number" />
                  </label>
                  <label>
                    {t('paper.risk')}
                    <input required name="risk" min="0.01" step="0.01" type="number" />
                  </label>
                </div>
                <small>{t('paper.riskNote')}</small>
              </>
            ) : (
              <div className="paper-available">
                {t('paper.availableN', { n: holding?.available ?? 0 })} · {t('paper.dayLimit')}
              </div>
            )}
            <div className="order-cost">
              <span>
                <Term name="fee" /> {money(fees)}
              </span>
              <b>
                {t(buying ? 'paper.netBuy' : 'paper.netSell')} {money(amount + (buying ? fees : -fees))}
              </b>
            </div>
            {!valid && (
              <p className="warning" role="status">
                {stock ? t('paper.quoteMissing') : t('monitor.locked', { code: selected })}
              </p>
            )}
            {error && (
              <p role="alert" className="warning">
                {error}
              </p>
            )}
            {message && (
              <p role="status" className="paper-message">
                {message}
              </p>
            )}
            <button className="btn primary-btn" type="submit" disabled={!valid || !book}>
              {t(buying ? 'paper.submitBuy' : 'paper.submitSell')}
              <ArrowRight size={16} />
            </button>
            <small>{t('paper.note')}</small>
          </form>
        </section>
        <div className="paper-records">
          <section className="panel">
            <header className="panel-head">
              <h2>
                <Wallet size={18} className="blue" />
                {t('paper.position')}
              </h2>
              <small>
                {t('paper.realized')} {book ? money(account.realized) : '—'}
              </small>
            </header>
            <Holdings
              positions={account.positions}
              study={study}
              sell={(code) => {
                select(code)
                switchSide('sell')
                window.scrollTo(0, 0)
              }}
            />
          </section>
          <section className="panel">
            <header className="panel-head">
              <h2>
                <ClipboardList className="blue" size={18} />
                {t('paper.history')}
              </h2>
              <small>{t('paper.count', { n: book?.trades.length ?? 0 })}</small>
            </header>
            {book && <Log book={book} />}
          </section>
        </div>
      </div>
    </div>
  )
}

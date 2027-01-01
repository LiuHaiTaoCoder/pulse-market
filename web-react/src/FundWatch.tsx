import { useState } from 'react'
import { ChartNoAxesCombined, FastForward, Info } from 'lucide-react'
import { t } from './i18n'
import { COLOR, fmt, pct } from './market'
import {
  compareFund,
  fundCalendar,
  fundHistory,
  FUNDS,
  type ComparisonRow,
  type Fund,
  type NavRow,
  type Span,
} from './funds'
import type { Stock } from './types'
import './funds.css'

interface Props {
  stocks: Stock[]
  day: number
  advance: () => void
}

const NAV = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 4, maximumFractionDigits: 4 })

interface CardProps {
  id: Fund
  rows: NavRow[]
  active: boolean
  select: () => void
}

function FundCard({ id, rows, active, select }: CardProps) {
  const current = rows.at(-1)!
  const latest = [...rows].reverse().find((row) => row.nav !== null)
  const name = t('funds.' + id)
  const status = t('funds.' + current.status)
  return (
    <button
      className="panel fund-card"
      aria-label={name}
      aria-describedby={`status-${id} price-${id} date-${id}`}
      aria-pressed={active}
      onClick={select}
    >
      <span className="fund-name">
        <b>{name}</b>
        <span id={'status-' + id} className={'fund-status ' + current.status}>
          {current.nav === null ? t('funds.dateStatus', { date: current.date.slice(5), status }) : status}
        </span>
      </span>
      <span id={'price-' + id} className="fund-price">
        <strong>{latest?.nav ? NAV.format(latest.nav) : '—'}</strong>
        <span className={COLOR(current.daily ?? 0)}>
          {t('funds.dailyValue', { value: pct(current.daily ?? NaN) })}
        </span>
      </span>
      <span id={'date-' + id}>
        {latest ? t('funds.latest', { date: latest.date }) : t('funds.noHistory')}
      </span>
    </button>
  )
}

interface PlotProps {
  rows: ComparisonRow[]
  fund: string
  stock: string
}

function Trend({ rows, fund, stock }: PlotProps) {
  const values = rows.flatMap((r) => [r.fundMove ?? 0, r.stockMove ?? 0])
  const high = Math.max(0, ...values)
  const low = Math.min(0, ...values)
  const step = Math.max(0.1, Math.ceil(((high - low) / 4) * 10) / 10)
  const top = Math.max(1, Math.ceil(high / step))
  const bottom = Math.min(-1, Math.floor(low / step))
  const y = (v: number) => (100 * (top - v / step)) / (top - bottom)
  const ticks = Array.from({ length: top - bottom + 1 }, (_, i) => (top - i) * step)
  const line = (key: 'fundMove' | 'stockMove') =>
    rows
      .map((r, i) => {
        const v = r[key]
        if (v === null) return ''
        const command = !i || rows[i - 1]![key] === null ? 'M' : 'L'
        return command + (i * 100) / (rows.length - 1) + ' ' + y(v)
      })
      .join(' ')
  const start = rows[0]!.date
  const end = rows.at(-1)!.date
  return (
    <div className="fund-chart" role="img" aria-label={t('funds.chart', { fund, stock, start, end })}>
      <div className="fund-plot">
        {ticks.map((tick) => (
          <span key={tick} className={tick === 0 ? 'fund-base' : ''} style={{ top: y(tick) + '%' }}>
            <span>{pct(tick)}</span>
          </span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path d={line('stockMove')} className="fund-stock-line" />
          <path d={line('fundMove')} />
        </svg>
        {(['stockMove', 'fundMove'] as const).map((key) =>
          rows.map((row, i) => {
            const value = row[key]
            if (
              value === null ||
              (i !== rows.length - 1 && (rows[i - 1]?.[key] != null || rows[i + 1]?.[key] != null))
            )
              return null
            return (
              <i
                key={row.date}
                aria-hidden="true"
                className={key === 'stockMove' ? 'stock-point' : 'fund-point'}
                style={{ left: (i * 100) / (rows.length - 1) + '%', top: y(value) + '%' }}
              />
            )
          }),
        )}
      </div>
      <div className="fund-axis">
        <span>{start}</span>
        <span>{end}</span>
      </div>
    </div>
  )
}

function Comparison({ rows, fund, stock }: PlotProps) {
  const first = rows[0]!
  const last = rows.at(-1)!
  if (last.fundMove === null || last.stockMove === null) {
    const missing = first.nav === null || first.close === null ? first : last
    const reason = t(missing.nav === null ? 'funds.' + missing.status : 'funds.noStock')
    return (
      <div role="status" className="fund-unavailable">
        <Info size={20} />
        <p>
          {missing.status === 'pending' && t('funds.delayed')}
          {t('funds.unavailable', { date: missing.date, reason })}
        </p>
      </div>
    )
  }
  const delta = Math.round(last.fundMove * 100) - Math.round(last.stockMove * 100)
  return (
    <>
      <div className="fund-summary" aria-live="polite">
        <span>
          {fund}
          <strong className={COLOR(last.fundMove)}>{pct(last.fundMove)}</strong>
        </span>
        <span>
          {stock}
          <strong className={COLOR(last.stockMove)}>{pct(last.stockMove)}</strong>
        </span>
      </div>
      <Trend rows={rows} fund={fund} stock={stock} />
      <p className="fund-delta">
        {t(delta === 0 ? 'funds.equal' : delta > 0 ? 'funds.higher' : 'funds.lower', {
          points: fmt(Math.abs(delta) / 100),
        })}
      </p>
    </>
  )
}

function Details({ rows, fund, stock }: PlotProps) {
  return (
    <section className="panel fund-details">
      <h2>{t('funds.heading', { name: fund })}</h2>
      <p>{t('funds.dailyHint', { name: stock })}</p>
      <div className="fund-scroll" tabIndex={0} role="region" aria-label={t('funds.details')}>
        <table aria-label={t('funds.details')}>
          <thead>
            <tr>
              {['date', 'nav', 'daily', 'close'].map((key) => (
                <th key={key} scope="col">
                  {t('funds.' + key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...rows].reverse().map((r) => (
              <tr key={r.date}>
                <th scope="row">
                  <time dateTime={r.date}>{r.date}</time>
                </th>
                <td>
                  {r.nav === null ? (
                    <span className="fund-gap">{t('funds.' + r.status)}</span>
                  ) : (
                    NAV.format(r.nav)
                  )}
                </td>
                <td className={COLOR(r.daily ?? 0)}>{pct(r.daily ?? NaN)}</td>
                <td>{fmt(r.close ?? NaN)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>{t('funds.gap')}</p>
    </section>
  )
}

export function FundWatch({ stocks, day, advance }: Props) {
  const [id, select] = useState<Fund>('balanced')
  const [code, choose] = useState(stocks[0]?.code)
  const [span, setSpan] = useState<Span>(20)
  const [endDate, setEnd] = useState('')
  const dates = fundCalendar(stocks)
  const latest = dates.at(-1)
  if (!latest) return <p className="hint">{t('funds.noHistory')}</p>
  const options = dates.slice(-6, -1).reverse()
  const until = options.includes(endDate) ? endDate : ''
  const stock = stocks.find((s) => s.code === code)
  const funds = FUNDS.map((key) => ({ key, rows: fundHistory(key, dates) }))
  const history = funds.find((f) => f.key === id)!.rows
  const rows = compareFund(history, stock, span, until || latest)
  const data = { rows, fund: t('funds.' + id), stock: stock?.name ?? code ?? '—' }
  return (
    <div className="reports fund-watch">
      <header className="report-top">
        <h2>
          <ChartNoAxesCombined size={22} aria-hidden="true" />
          {t('funds.title')}
        </h2>
        <button
          className="btn primary-btn"
          disabled={day >= 250}
          onClick={() => {
            setEnd('')
            advance()
          }}
        >
          <FastForward size={16} aria-hidden="true" />
          {t(day < 250 ? 'funds.next' : 'funds.limit')}
        </button>
      </header>
      <p className="fund-intro">
        <b>{t('funds.demo')}</b>
        {t('funds.intro')}
      </p>
      <div className="fund-cards" role="group" aria-label={t('funds.group')}>
        {funds.map(({ key, rows }) => (
          <FundCard key={key} id={key} rows={rows} active={key === id} select={() => select(key)} />
        ))}
      </div>
      <div className="fund-grid">
        <section className="panel fund-compare">
          <div className="fund-heading">
            <h2>{t('funds.compare')}</h2>
            <div className="fund-period" role="group" aria-label={t('funds.range')}>
              {([5, 20] as const).map((n) => (
                <button key={n} aria-pressed={n === span} onClick={() => setSpan(n)}>
                  {t('funds.days', { n })}
                </button>
              ))}
            </div>
          </div>
          <div className="fund-controls">
            <label>
              {t('funds.select')}
              <select value={code} onChange={(e) => choose(e.target.value)}>
                {!stock && (
                  <option value={code} disabled>
                    {code}
                  </option>
                )}
                {stocks.map((s) => (
                  <option key={s.code} value={s.code}>
                    {t('funds.stockOption', { name: s.name, code: s.code })}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('funds.until')}
              <select value={until} onChange={(e) => setEnd(e.target.value)}>
                <option value="">{t('funds.recent', { date: latest })}</option>
                {options.map((date) => (
                  <option key={date} value={date}>
                    {date}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <Comparison {...data} />
          <p className="fund-rule">{t('funds.formula')}</p>
        </section>
        <Details {...data} />
      </div>
    </div>
  )
}

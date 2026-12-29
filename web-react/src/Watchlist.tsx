import { useState, useId } from 'react'
import { Search, Star, ArrowDownUp, ArrowUp, ArrowDown, X } from 'lucide-react'
import type { Stock } from './types'
import { COLOR, CHANGE, fmt, latest, pct, compareWatchRows } from './market'
import { t } from './i18n'

export function Trend({ stock }: { stock: Stock }) {
  const q = latest(stock),
    id = useId()
  const values = stock.bars
    .filter((b) => b.date < q.time.slice(0, 10))
    .slice(-19)
    .map((b) => b.close)
    .concat(q.close)
  const min = Math.min(...values),
    delta = Math.max(...values) - min || 1
  const points = values
    .map(
      (v, i) =>
        ((i * 64) / Math.max(1, values.length - 1)).toFixed(1) +
        ',' +
        (25 - (22 * (v - min)) / delta).toFixed(1),
    )
    .join(' ')
  return (
    <svg
      className={'trend ' + COLOR(q.close - q.prevClose)}
      role="img"
      aria-label={t('list.trend')}
      viewBox="0 0 64 30"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity=".21" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={'0,30 ' + points + ' 64,30'} fill={'url(#' + id + ')'} />
      <polyline stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" points={points} fill="none" />
    </svg>
  )
}
interface Props {
  stocks: Stock[]
  code: string
  choose: (code: string) => void
  stars: string[]
}
export function Watchlist({ stocks, code, choose, stars }: Props) {
  const [query, search] = useState(''),
    [only, filter] = useState(false),
    [sort, order] = useState(0)
  const rows = stocks
    .filter(
      (s) =>
        (!only || stars.includes(s.code)) &&
        (s.name + s.code).toLowerCase().includes(query.trim().toLowerCase()),
    )
    .map((s) => {
      const q = latest(s)
      return { s, price: q.close, move: CHANGE(q.close, q.prevClose) }
    })
  rows.sort((a, b) => compareWatchRows(a, b, sort))
  const Sort = sort === 0 ? ArrowDownUp : sort > 0 ? ArrowUp : ArrowDown
  return (
    <section className="panel watch">
      <header className="panel-head">
        <h2>
          {t('list.heading')}
          <small>{rows.length}</small>
        </h2>
        <button
          className={'icon ' + (only ? 'star' : '')}
          aria-pressed={only}
          aria-label={t(only ? 'list.all' : 'list.star')}
          onClick={() => filter(!only)}
        >
          <Star size={17} fill={only ? 'currentColor' : 'none'} />
        </button>
      </header>
      <label className="search">
        <Search size={16} />
        <input
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder={t('list.find')}
          aria-label={t('list.find')}
        />
        {query && (
          <button aria-label={t('list.clear')} onClick={() => search('')}>
            <X size={14} />
          </button>
        )}
      </label>
      <div className="list-label">
        <span>{t('list.stock')}</span>
        <button aria-label={t('list.sort')} onClick={() => order(sort === -1 ? 1 : sort === 1 ? 0 : -1)}>
          {t('monitor.latest')} / {t('list.move')}
          <Sort size={12} />
        </button>
      </div>
      <div className="stock-list scroll">
        {rows.map(({ s, price, move }) => (
          <button
            key={s.code}
            aria-pressed={s.code === code}
            className={'stock-item ' + (s.code === code ? 'selected' : '')}
            onClick={() => choose(s.code)}
          >
            <span className="identity">
              <b>{s.name}</b>
              <small>{s.code}</small>
            </span>
            {s.quote ? (
              <Trend stock={s} />
            ) : (
              <small className="close-stamp">{t('monitor.close', { date: s.bars.at(-1)!.date })}</small>
            )}
            <span className={'price ' + COLOR(move)}>
              <b>{fmt(price)}</b>
              <small>{pct(move)}</small>
            </span>
          </button>
        ))}
        {!rows.length && <p className="hint">{t(only && !stars.length ? 'list.none' : 'list.empty')}</p>}
      </div>
    </section>
  )
}

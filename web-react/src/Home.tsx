import { useState, useMemo, useId } from 'react'
import {
  ChevronRight,
  Star,
  Search,
  ArrowUpDown,
  Sparkles,
  BookOpen,
  Info,
  ArrowRight,
  Activity,
  ChartNoAxesCombined,
  Landmark,
  X,
} from 'lucide-react'
import { overview, poolCurve } from './insights'
import { t } from './i18n'
import {
  latest,
  factors,
  compareWatchRows,
  COLOR,
  pct,
  fmt,
  signals,
  type Flash,
  type Thresholds,
} from './market'
import { monitorRow } from './monitor'
import { FavoritesPanel } from './FavoritesPanel'
import type { FavoriteCollection } from './favorites'
import { Trend } from './Watchlist'
import { NewsFeed } from './NewsFeed'
import { Lesson } from './Guide'
import { Modal } from './Modal'
import type { Stock } from './types'

interface HomeProps {
  demo: boolean
  stocks: Stock[]
  news: Flash[]
  now: number
  thresholds: Thresholds
  favorites: string[]
  collection: FavoriteCollection
  isMuted: (code: string, key: keyof Thresholds) => boolean
  star: (code: string) => void
  study: (code: string) => void
  page: (route: string) => void
  help: () => void
}
function Curve({ stocks }: { stocks: Stock[] }) {
  const [period, select] = useState(60),
    [index, mark] = useState<number | null>(null)
  const { points, count } = useMemo(() => poolCurve(stocks, period), [stocks, period])
  const [info, show] = useState(false)
  const id = useId()
  const values = points.map((p) => p.value)
  const high = Math.max(0.1, ...values),
    low = Math.min(0, ...values)
  const x = (i: number) => 6 + (i / Math.max(points.length - 1, 1)) * 388
  const y = (v: number) => 8 + ((high - v) / Math.max(high - low, 0.1)) * 105
  const path = points.map((p, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(p.value)).join(' ')
  const focus = Math.min(index ?? points.length - 1, points.length - 1)
  const last = points[focus]
  return (
    <div className="pool-chart">
      <div className="curve-title">
        <button onClick={() => show(true)}>
          {t('guide.curve')}
          <Info size={13} />
        </button>
        <div>
          {[20, 60, 120].map((n) => (
            <button
              key={n}
              aria-pressed={period === n}
              onClick={() => {
                select(n)
                mark(null)
              }}
            >
              {t('guide.range', { n })}
            </button>
          ))}
        </div>
      </div>
      {last ? (
        <>
          <div className="curve">
            <svg
              preserveAspectRatio="none"
              viewBox="0 0 400 126"
              role="img"
              aria-label={t('guide.curve') + ' ' + pct(last.value)}
              tabIndex={0}
              onMouseLeave={() => mark(null)}
              onPointerMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                mark(
                  Math.max(
                    0,
                    Math.round(((((e.clientX - r.left) / r.width) * 400 - 6) / 388) * (points.length - 1)),
                  ),
                )
              }}
              onBlur={() => mark(null)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault()
                  mark(Math.min(points.length - 1, Math.max(0, focus + (e.key === 'ArrowLeft' ? -1 : 1))))
                }
              }}
            >
              <defs>
                <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
                  <stop stopColor="#497bff" stopOpacity=".29" />
                  <stop offset="1" stopColor="#497bff" stopOpacity=".005" />
                </linearGradient>
              </defs>
              {[8, 60, 113].map((a) => (
                <line key={a} x1="5" x2="395" y1={a} y2={a} stroke="#dbe5fa" strokeDasharray="4 4" />
              ))}
              <line x1="5" x2="395" y1={y(0)} y2={y(0)} stroke="#b9c6e5" strokeDasharray="4 4" />
              <path d={path + ' L394 125 H6 Z'} fill={'url(#' + id + ')'} />
              <path
                d={path}
                stroke="#3465f5"
                strokeWidth="2.35"
                strokeLinejoin="round"
                fill="none"
                vectorEffect="non-scaling-stroke"
              />
              {index !== null && (
                <line x1={x(focus)} x2={x(focus)} y1="0" y2="125" stroke="#92adec" strokeDasharray="3 3" />
              )}
              <circle cx={x(focus)} cy={y(last.value)} r="5" stroke="#fff" strokeWidth="2" fill="#345ffa" />
            </svg>
            <b
              style={{
                left: Math.max(14, Math.min(86, x(focus) / 4)) + '%',
                top: ((y(last.value) < 38 ? y(last.value) + 13 : y(last.value) - 31) / 126) * 100 + '%',
              }}
            >
              {index !== null ? last.date.slice(5) + ' ' : ''}
              {pct(last.value)}
            </b>
          </div>
          <div className="axis">
            {Array.from({ length: Math.min(4, points.length) }, (_, i) => (
              <span key={i}>
                {points[Math.round((i * (points.length - 1)) / Math.min(3, points.length - 1))]!.date.slice(
                  5,
                ).replace('-', '/')}
              </span>
            ))}
          </div>
        </>
      ) : (
        <p className="hint">{t('guide.over')}</p>
      )}
      {info && (
        <Modal title={t('guide.evidence')} onClose={() => show(false)}>
          <div className="dialog-body">
            <p>{t('guide.basis')}</p>
            <p>{t('guide.curveBasis')}</p>
            {!!points.length && (
              <small>
                {t('guide.rangeCount', { start: points[0]!.date, end: points.at(-1)!.date, n: count })}
              </small>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}
function Brief({ stocks, now, thresholds }: Pick<HomeProps, 'stocks' | 'now' | 'thresholds'>) {
  const view = overview(stocks, now)
  const { up, down, flat, rows, average } = view
  const lead = rows[0],
    last = rows.at(-1)
  const comparable = rows.filter((r) => Number.isFinite(factors(r.stock).ratio))
  const hot = comparable.filter((r) => signals(r.stock, thresholds, now).includes('ratio')).length
  return (
    <section className="panel brief">
      <div className="brief-text">
        <div className="brief-label">
          <Sparkles size={18} fill="currentColor" />
          <h2>{t('guide.title')}</h2>
          <span>
            {view.fresh ? t('guide.cover', { n: rows.length }) : t('guide.closed', { day: view.day })}
          </span>
        </div>
        {lead && last ? (
          <>
            <div className="breadth">
              <strong className={COLOR(average)}>{pct(average)}</strong>
              <span>{t('guide.avg')}</span>
            </div>
            <div className="breadth-track">
              {[up, flat, down].map(
                (n, i) => n > 0 && <i key={i} className={['up', 'flat', 'down'][i]} style={{ flex: n }} />,
              )}
            </div>
            <div className="dist">
              <span className="up">
                {t('guide.up')} {up}
              </span>
              <span>
                {t('guide.flat')} {flat}
              </span>
              <span className="down">
                {t('guide.down')} {down}
              </span>
            </div>
            <p>
              {rows.length > 1
                ? t('guide.leader', {
                    lead: lead.stock.name,
                    high: pct(lead.move),
                    last: last.stock.name,
                    low: pct(last.move),
                  })
                : t('guide.one', { name: lead.stock.name, change: pct(lead.move) })}
              {view.fresh
                ? comparable.length
                  ? t('monitor.volumeSummary', {
                      n: hot,
                      total: comparable.length,
                      limit: fmt(thresholds.ratio),
                    })
                  : t('monitor.noVolume')
                : t('guide.stale')}
            </p>
          </>
        ) : (
          <p>{t('guide.empty')}</p>
        )}
      </div>
      <Curve stocks={stocks} />
    </section>
  )
}

function WatchTable({
  stocks,
  now,
  thresholds,
  favorites,
  collection,
  isMuted,
  star,
  study,
  page,
}: HomeProps) {
  const [selected, filter] = useState('all'),
    [query, search] = useState(''),
    [order, sort] = useState(0)
  const group = collection.groups.find((g) => String(g.id) === selected)
  const scope = group || selected === 'stars' ? selected : 'all'
  const only = scope !== 'all'
  const all = stocks.map((s) => {
    const item = monitorRow(s, thresholds, now, isMuted)
    return { s, q: item.quote, move: item.values.rise, item }
  })
  const rows = all
    .filter(
      ({ s }) =>
        (!only || (group?.codes ?? favorites).includes(s.code)) &&
        (s.name + s.code).toUpperCase().includes(query.toUpperCase().trim()),
    )
    .sort((a, b) => compareWatchRows(a, b, order))
  const hit = all.filter(({ item }) => item.hits.length > 0).length
  return (
    <section className="panel hub-list">
      <div className="panel-head">
        <h2>
          {t('guide.list')}
          <small>{stocks.length}</small>
        </h2>
        <div className="hub-controls">
          <button className="alert-link" onClick={() => page(hit ? 'alerts' : 'factors')}>
            <Activity size={15} />
            {hit ? t('monitor.triggerScope', { n: hit }) : t('guide.monitor')}
            <ChevronRight size={14} />
          </button>
          <label className="search">
            <Search size={15} />
            <input
              aria-label={t('list.find')}
              placeholder={t('list.find')}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            {query && (
              <button aria-label={t('list.clear')} onClick={() => search('')}>
                <X size={14} />
              </button>
            )}
          </label>
          <button
            className={'icon ' + (only ? 'star' : '')}
            aria-label={t(only ? 'list.all' : 'list.star')}
            aria-pressed={only}
            onClick={() => filter(only ? 'all' : 'stars')}
          >
            <Star size={17} fill={only ? 'currentColor' : 'none'} />
          </button>
        </div>
      </div>
      <FavoritesPanel collection={collection} stocks={stocks} scope={scope} filter={filter} />
      <div className="home-row col-head">
        <span>{t('guide.stock')}</span>
        <span>{t('monitor.latest')}</span>
        <button aria-label={t('list.sort')} onClick={() => sort(order === -1 ? 1 : order === 1 ? 0 : -1)}>
          {t('list.move')}
          <ArrowUpDown size={12} />
        </button>
        <span>{t('guide.trend')}</span>
        <span>{t('monitor.status')}</span>
        <span />
      </div>
      <div className="hub-rows scroll">
        {rows.map(({ s, q, move, item }) => {
          const isFav = favorites.includes(s.code)
          return (
            <div className="home-row" key={s.code}>
              <div className="row-stock">
                <button
                  aria-label={t(isFav ? 'guide.removeStars' : 'guide.showStars', { name: s.name })}
                  onClick={() => star(s.code)}
                  className={'icon mini ' + (isFav ? 'star' : '')}
                >
                  <Star size={15} fill={isFav ? 'currentColor' : 'none'} />
                </button>
                <button className="row-title" onClick={() => study(s.code)}>
                  <b>{s.name}</b>
                  <small>{s.code}</small>
                  {!item.active && (
                    <small className="close-stamp">{t('monitor.close', { date: q.time })}</small>
                  )}
                  {item.hits.length > 0 && <small className="narrow-trigger">{item.label}</small>}
                </button>
              </div>
              <b
                title={
                  item.active ? t('monitor.quoteAt', { time: q.time }) : t('monitor.close', { date: q.time })
                }
              >
                {fmt(q.close)}
              </b>
              <b className={COLOR(move)}>{pct(move)}</b>
              <div className="hub-spark">
                <Trend stock={s} />
              </div>
              <span>
                <span className={'watch-note' + (item.hits.length ? ' active' : '')}>{item.label}</span>
              </span>
              <button
                aria-label={t('guide.openStock', { name: s.name })}
                className="row-more"
                onClick={() => study(s.code)}
              >
                <span>{t('guide.check')}</span>
                <ChevronRight size={15} />
              </button>
            </div>
          )
        })}
        {!rows.length && (
          <p className="hint">
            {t(
              group && !group.codes.length
                ? 'favorites.empty'
                : only && !favorites.length
                  ? 'guide.favoritesEmpty'
                  : 'list.empty',
            )}
          </p>
        )}
      </div>
    </section>
  )
}
export function Home(props: HomeProps) {
  const { stocks, now, news, page, help } = props
  const time = stocks
    .map((s) => latest(s).time)
    .sort()
    .at(-1)!
  return (
    <div className="hub">
      <div className="hub-heading">
        <h1>{t('guide.home')}</h1>
        <span>{t('guide.age', { time })}</span>
        <div>
          <button onClick={help}>
            <BookOpen size={16} />
            {t('guide.word')}
          </button>
          <button className="btn open-account" onClick={() => page('account')}>
            <Landmark size={15} aria-hidden="true" />
            {t('broker.entry')}
          </button>
          <button className="btn primary-btn" onClick={() => page('market')}>
            <ChartNoAxesCombined size={16} />
            {t('nav.0')}
            <ArrowRight size={14} />
          </button>
        </div>
      </div>
      <Brief stocks={stocks} now={now} thresholds={props.thresholds} />
      <Lesson />
      <WatchTable {...props} />
      <NewsFeed items={news} demo={props.demo} today={time.slice(0, 10)} more={() => page('news')} />
    </div>
  )
}

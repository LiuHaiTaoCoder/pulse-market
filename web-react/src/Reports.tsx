import { useState, useMemo } from 'react'
import {
  CalendarDays,
  ScanLine,
  Download,
  BookOpenCheck,
  ChartNoAxesCombined,
  History,
  ArrowRight,
} from 'lucide-react'
import type { RecordFeed } from './use-daily-records'
import { rankStocks, type RankingResult, type RankingRow } from './ranking'
import { strongest } from './insights'
import { type Flash, COLOR, CHANGE, pct, fmt, newsKey } from './market'
import type { Stock } from './types'
import { Modal } from './Modal'
import { StockChart } from './StockChart'
import { t } from './i18n'

interface Props {
  records: RecordFeed
  track: () => void
  stocks: Stock[]
  news: Flash[]
  demo: boolean
  novice: boolean
  review: boolean
  choose: (code: string) => void
}
interface ReportProps extends Props {
  date: string
  ranking: RankingResult
  previous: string
}
function history(stocks: Stock[], date: string): Stock[] {
  return stocks.map(({ name, code, bars, sector }) => ({
    name,
    code,
    sector,
    bars: bars.filter((b) => b.date <= date),
  }))
}
export function Reports(props: Props) {
  const { stocks, review, demo } = props
  const dates = [...new Set(stocks.flatMap((s) => s.bars.map((b) => b.date)))].sort().reverse()
  const [selected, setDate] = useState('')
  const date = dates.includes(selected) ? selected : dates[0]!
  const previous = dates[dates.indexOf(date) + 1] ?? ''
  const [preview, show] = useState<Stock | null>(null)
  const subset = useMemo(() => history(stocks, date), [date, stocks])
  const ranking = useMemo(() => rankStocks(subset), [subset])
  const body = {
    ...props,
    date,
    previous,
    ranking,
    choose: (code: string) => {
      const stock = subset.find((s) => s.code === code)
      if (stock?.bars.length) show(stock)
    },
  }
  return (
    <div className="reports">
      <div className="report-top">
        <h2>
          {review ? <BookOpenCheck /> : <ScanLine />}
          {t(review ? 'review.title' : 'rank.title')}
        </h2>
        <label className="calendar">
          <CalendarDays size={16} />
          {t('rank.date')}
          <select value={date} aria-label={t('review.days')} onChange={(e) => setDate(e.target.value)}>
            {dates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
      </div>
      <section className="daily-link">
        <div>
          <b>
            {props.records.problem
              ? t('daily.' + props.records.problem)
              : props.records.enabled
                ? t('daily.recorded', { n: props.records.days.length })
                : t('daily.pausedLink')}
          </b>
          <p>{t('daily.rerun')}</p>
        </div>
        <button className="btn primary-btn" onClick={props.track}>
          <History size={16} />
          {t('daily.link')}
          <ArrowRight size={14} />
        </button>
      </section>
      {demo && <div className="sample-note">{t('rank.sample')}</div>}
      {review ? <Review {...body} /> : <Ranking {...body} />}
      {preview && (
        <Modal wide title={t('rank.replay', { date: preview.bars.at(-1)!.date })} onClose={() => show(null)}>
          <div className="archived">
            <StockChart stock={preview} now={0} demo={demo} starred={false} />
          </div>
          <div className="panel-head">
            <button className="btn primary-btn" onClick={() => props.choose(preview.code)}>
              {t('rank.latest')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
function rankLabel(row: RankingRow, count: number): string {
  if (row.position === null) return t('rankingHelp.unranked')
  return t('guide.rankSmall', { i: row.position, n: count })
}

function rankingDetail(row: RankingRow, novice: boolean): string {
  if (row.position === null) return '—'
  if (!novice) return fmt(row.score)
  const driver = strongest(row)
  return Math.abs(driver.delta) > 1e-8 ? t('guide.factor.' + driver.effect) : '—'
}

function Ranking({ stocks, choose, ranking, novice }: ReportProps) {
  const { validation: v, model, trainingSamples, rows } = ranking
  const stats = [
    ['hits', fmt((100 * v.hits) / v.samples) + '%', t('rank.outOf', { n: v.hits, total: v.samples })],
    ['base', fmt(v.baseRate) + '%', t('rank.observations', { n: v.baseSamples })],
    ['topReturn', pct(v.topReturn), t('rank.returns')],
    ['baseReturn', pct(v.baseReturn), t('rank.returns')],
  ] as const
  return (
    <>
      <section className="panel validation">
        <div className="panel-head">
          <h2>
            <ChartNoAxesCombined className="blue" />
            {t('rank.validate')}
          </h2>
          <small>{t('rank.window', { n: v.days, skip: v.skippedDays })}</small>
        </div>
        <div className="stats">
          {stats.map(([key, val, sub]) => (
            <div key={key}>
              <span>{t('rank.' + key)}</span>
              <strong>{v.samples ? val : '—'}</strong>
              <small>{sub}</small>
            </div>
          ))}
        </div>
        <p className="hint">
          {v.days > 0 && (
            <>
              <b>{t('rank.intraday', { top: pct(v.topIntraday), base: pct(v.baseIntraday) })}</b>
              <br />
            </>
          )}
          {t('rank.hint')}
        </p>
      </section>
      <section className="panel report">
        <div className="panel-head">
          <h2>{t(model === 'logistic' ? 'rank.model' : 'rank.fallback')}</h2>
          <small>{t('rank.train', { n: trainingSamples })}</small>
        </div>
        <p className="hint">
          {rows.length === 1 ? t('rankingHelp.single') : t(novice ? 'guide.modelAnswer' : 'rank.direction')}{' '}
          {t('rank.explain')} {rows.length > 1 && t('rankingHelp.selection')}
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {[
                  'rank.index',
                  'list.stock',
                  novice ? 'guide.mainFactor' : 'rank.score',
                  'rank.momentum',
                  'rank.volume',
                  'rank.volatility',
                  'rank.trend',
                ].map((k) => (
                  <th key={k}>{t(k)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.code}>
                  <td>
                    <span className={i < 3 && r.position !== null ? 'rank-pill top' : 'rank-pill'}>
                      {r.position ?? '—'}
                    </span>
                  </td>
                  <td>
                    <button className="stock-link" onClick={() => choose(r.code)}>
                      {stocks.find((s) => s.code === r.code)?.name}
                      <small>{r.code}</small>
                    </button>
                  </td>
                  <td>
                    <b className="blue">{rankingDetail(r, novice)}</b>
                  </td>
                  <td className={COLOR(r.momentum)}>{pct(r.momentum)}</td>
                  <td>{fmt(r.volumeRatio)}</td>
                  <td>{fmt(r.volatility)}%</td>
                  <td className={COLOR(r.trend)}>{pct(r.trend)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && <p className="hint">{t('rank.empty')}</p>}
      </section>
    </>
  )
}
function download(date: string, text: string) {
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'pulse-review-' + date + '.txt'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function Review({ stocks, news, choose, ranking, date, previous, demo, novice }: ReportProps) {
  const prior = useMemo(() => rankStocks(history(stocks, previous)), [stocks, previous])
  const moves = stocks
    .flatMap((s) => {
      const prev = s.bars.find((b) => b.date === previous),
        today = s.bars.find((b) => b.date === date)
      return prev && today ? [{ stock: s, move: CHANGE(today.close, prev.close) }] : []
    })
    .sort((a, b) => b.move - a.move)
  if (!moves.length) return <div className="panel hint">{t('review.empty')}</div>
  const up = moves.filter((r) => r.move > 0).length,
    down = moves.filter((r) => r.move < 0).length
  const mean = moves.reduce((sum, r) => sum + r.move, 0) / moves.length
  const lead = moves[0]!,
    last = moves.at(-1)!
  const summary = t('review.summary', {
    date,
    n: moves.length,
    up,
    down,
    leader: lead.stock.name,
    high: pct(lead.move),
    loser: last.stock.name,
    low: pct(last.move),
  })
  const name = (code: string) => stocks.find((s) => s.code === code)!.name
  const past = prior.rows
    .slice(0, 3)
    .map((r) => ({ ...r, move: moves.find((m) => m.stock.code === r.code)?.move }))
  const next = ranking.rows.slice(0, 3)
  const results = t('rankingHelp.results', {
    n: past.filter((r) => r.move !== undefined).length,
    hits: past.filter((r) => (r.move ?? 0) > 0).length,
  })
  const method = t('rankingHelp.recomputed') + t('rankingHelp.selection')
  const headlines = news.filter((n) => n.time.startsWith(date) && n.major)
  const file = [
    date + ' ' + t('review.title') + ' · ' + t(demo ? 'demo' : 'live'),
    summary,
    results,
    method,
    '',
    t('review.prev'),
    ...past.map((r) =>
      [name(r.code), r.code, rankLabel(r, prior.rows.length), r.move === undefined ? '—' : pct(r.move)].join(
        ' ',
      ),
    ),
    '',
    t('review.next'),
    ...next.map((r) => {
      const place = rankLabel(r, ranking.rows.length)
      const score = novice || r.position === null ? '' : ' ' + t('rank.score') + ' ' + fmt(r.score)
      return [name(r.code), r.code, place + score].join(' ')
    }),
    '',
    t('review.disclaimer'),
  ].join('\n')
  return (
    <>
      <section className="panel validation">
        <header className="panel-head">
          <h2>{t('review.brief')}</h2>
          <button className="btn" onClick={() => download(date, file)}>
            <Download size={15} />
            {t('review.download')}
          </button>
        </header>
        <div className="stats">
          {[
            ['up', up, 'up'],
            ['down', down, 'down'],
            ['flat', moves.length - up - down, 'flat'],
            ['average', pct(mean), COLOR(mean)],
          ].map(([key, value, style]) => (
            <div key={key}>
              <span>{t('review.' + key)}</span>
              <strong className={String(style)}>{value}</strong>
            </div>
          ))}
        </div>
        <p className="hint">
          {summary} {results}
          <br />
          {method}
        </p>
      </section>
      <div className="two-reports">
        {(['prev', 'next'] as const).map((key) => (
          <section className="panel" key={key}>
            <div className="panel-head">
              <h2>{t('review.' + key)}</h2>
              <small>{t(key === 'prev' ? 'review.today' : novice ? 'guide.rankHeader' : 'rank.score')}</small>
            </div>
            {(key === 'prev' ? past : next).map((r, i) => {
              const move = past[i]?.move
              return (
                <button className="pick" key={r.code} onClick={() => choose(r.code)}>
                  <span className={r.position === null ? 'rank-pill' : 'rank-pill top'}>
                    {r.position ?? '—'}
                  </span>
                  <b>{name(r.code)}</b>
                  <small>{r.code}</small>
                  {key === 'prev' ? (
                    <b className={COLOR(move ?? 0)}>
                      {move === undefined ? t('review.unavailable') : pct(move)}
                    </b>
                  ) : (
                    <b className="blue">
                      {novice || r.position === null ? rankLabel(r, ranking.rows.length) : fmt(r.score)}
                    </b>
                  )}
                </button>
              )
            })}
            {!(key === 'prev' ? past : next).length && <p className="hint">{t('review.empty')}</p>}
          </section>
        ))}
      </div>
      <section className="panel">
        <header className="panel-head">
          <h2>{t('review.news')}</h2>
        </header>
        {headlines.length ? (
          headlines.map((n) => (
            <p key={newsKey(n)} className="hint">
              {n.time.slice(11)}　{n.title}
            </p>
          ))
        ) : (
          <p className="hint">{t('review.noNews')}</p>
        )}
      </section>
      <p className="hint">{t('review.disclaimer')}</p>
    </>
  )
}

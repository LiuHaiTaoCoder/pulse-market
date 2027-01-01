import { useState, useEffect, useMemo } from 'react'
import {
  Activity,
  ArrowRight,
  BookOpen,
  History,
  Wallet,
  Newspaper,
  Sparkles,
  ChartCandlestick,
  ChevronDown,
  Building2,
} from 'lucide-react'
import { analyzeStock, PROFILE, demoProfile, related, strongest, type Profile } from './insights'
import { t } from './i18n'
import { FRAME } from './feed'
import { rankStocks, type RankingResult } from './ranking'
import { StockChart } from './StockChart'
import { fmt, pct, snapshotFresh, COLOR, newsKey, type Flash, type Thresholds } from './market'
import { monitorRow, type IsMuted } from './monitor'
import { Term } from './Guide'
import type { Stock } from './types'
interface Props {
  stocks: Stock[]
  stock: Stock
  thresholds: Thresholds
  isMuted: IsMuted
  select: (s: string) => void
  items: Flash[]
  now: number
  demo: boolean
  offline: boolean
  starred: boolean
  toggle: () => void
  page: (name: string) => void
  help: () => void
}
function Financials({ code, demo, offline }: { code: string; demo: boolean; offline: boolean }) {
  const [attempt, retry] = useState(0)
  const [state, put] = useState<Profile | 'error' | null>(() => (demo ? demoProfile(code) : null))
  useEffect(() => {
    if (demo || offline) return
    const controller = new AbortController()
    async function run() {
      try {
        const response = await fetch('/api/v1/profiles/' + encodeURIComponent(code), {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(40000)]),
          cache: 'no-store',
        })
        if (!response.ok) throw new Error('profile')
        const envelope = FRAME.parse(await response.json())
        const result = PROFILE.parse(envelope.data)
        if (envelope.code !== 0 || result.code !== code) throw new Error('profile')
        if (!controller.signal.aborted) put(result)
      } catch {
        if (!controller.signal.aborted) put('error')
      }
    }
    void run()
    return () => controller.abort()
  }, [code, demo, offline, attempt])
  if (offline) return <p className="hint">{t('guide.unavailable')}</p>
  if (state === 'error')
    return (
      <p className="hint">
        {t('guide.unavailable')}{' '}
        <button
          className="link"
          onClick={() => {
            put(null)
            retry((i) => i + 1)
          }}
        >
          {t('retry')}
        </button>
      </p>
    )
  if (!state) return <p className="hint">{t('loading')}</p>
  const missing = t('guide.unknown')
  const { pe, profit, sales } = state
  return (
    <div className="fin">
      <p>{t(demo ? 'guide.demoFacts' : 'guide.finNote')}</p>
      <div className="fin-grid">
        {(['pe', 'pb', 'sales', 'profit', 'roe', 'debt'] as const).map((k) => (
          <div key={k}>
            <Term name={k} />
            <b>
              {state[k] === null
                ? '—'
                : k === 'pe' || k === 'pb'
                  ? t('guide.times', { v: fmt(state[k]) })
                  : fmt(state[k]) + '%'}
            </b>
          </div>
        ))}
      </div>
      <h3>{t('guide.fundamental')}</h3>
      <p>
        {profit !== null && sales !== null
          ? t('guide.profitText', { profit: pct(profit), sales: pct(sales) })
          : t('guide.noFacts')}
      </p>
      <h3>{t('guide.ratios')}</h3>
      <p>{pe ? t(pe > 0 ? 'guide.peText' : 'guide.negativePe', { v: fmt(pe) }) : t('guide.noPe')}</p>
      <small>{t('guide.finTime', { report: state.report ?? missing, date: state.asOf ?? missing })}</small>
    </div>
  )
}
function Explanation({ stock }: { stock: Stock }) {
  const info = analyzeStock(stock)
  const { five, drawdown, mean, price, values } = info
  return (
    <div className="explanations">
      <article>
        <h3>{t('guide.movement')}</h3>
        <p>
          {Number.isFinite(five)
            ? t('guide.evidenceTrend', {
                verb: t(five > 0 ? 'guide.verbUp' : five < 0 ? 'guide.verbDown' : 'guide.verbFlat'),
                value: fmt(Math.abs(five)) + '%',
              })
            : t('guide.historyShort')}
          {Number.isFinite(mean) &&
            t(price > mean ? 'guide.meanHigh' : price < mean ? 'guide.meanLow' : 'guide.meanFlat', {
              price: fmt(mean),
            })}
        </p>
        <Term name="ma" />
      </article>
      <article>
        <h3>{t('guide.hot')}</h3>
        <p>
          {Number.isFinite(values.ratio)
            ? t(
                info.q.time.length === 19 && info.q.time.slice(11) < '15:00:00'
                  ? 'guide.volumeBody'
                  : 'guide.volumeEnd',
                { ratio: fmt(values.ratio) },
              )
            : t('guide.historyShort')}
          {t('guide.caveat')}
        </p>
        <Term name="ratio" />
      </article>
      <article>
        <h3>{t('guide.risk')}</h3>
        <p>
          {Number.isFinite(drawdown)
            ? drawdown === 0
              ? t('guide.atPeak')
              : t('guide.riskBody', { peak: fmt(info.peak), amount: fmt(Math.abs(drawdown)) + '%' })
            : t('guide.historyShort')}
        </p>
        <Term name="drawdown" />
      </article>
      {Number.isFinite(mean) && (
        <article>
          <h3>{t('guide.next')}</h3>
          <p>{t(price >= mean ? 'guide.nextUp' : 'guide.nextDown')}</p>
          <Term name="bias" />
        </article>
      )}
    </div>
  )
}

function ModelCard({ ranking, code }: { ranking: RankingResult; code: string }) {
  const row = ranking.rows.find((r) => r.code === code)
  const driver = row ? strongest(row) : null
  return (
    <section className="panel model-card">
      <header className="panel-head">
        <h2>
          <Activity className="blue" size={18} />
          {t('guide.report')}
        </h2>
        <Term name="ranking" />
      </header>
      <div className="model-body">
        <small>
          {t('guide.rankDate', {
            date: ranking.date,
            name: t(ranking.model === 'logistic' ? 'rank.model' : 'rank.fallback'),
          })}
        </small>
        {row && driver && row.position !== null ? (
          <>
            <h3>{t('guide.rank', { index: row.position, n: ranking.rows.length })}</h3>
            <p>
              {Math.abs(driver.delta) > 1e-8
                ? t('guide.driver', {
                    name: t('guide.factor.' + driver.effect),
                    side: t(driver.delta > 0 ? 'guide.push' : 'guide.pull'),
                  })
                : t('guide.tied')}
            </p>
          </>
        ) : (
          <p>{t('guide.noRank')}</p>
        )}
        <details>
          <summary>{t('guide.explainMethod')}</summary>
          <p>{t('guide.explainModel')}</p>
          {row &&
            (['momentum', 'volumeRatio', 'volatility', 'trend'] as const).map((key) => (
              <div className="effect" key={key}>
                <span>{t('guide.factor.' + key)}</span>
                <b>
                  {fmt(row[key])}
                  {key === 'volumeRatio' ? '' : '%'}
                </b>
                <span className={COLOR(row.effects[key])}>
                  {Math.abs(row.effects[key]) < 1e-8
                    ? '—'
                    : t(row.effects[key] > 0 ? 'guide.push' : 'guide.pull')}
                </span>
              </div>
            ))}
        </details>
      </div>
    </section>
  )
}
export function Research({
  thresholds,
  isMuted,
  stocks,
  stock,
  items,
  now,
  demo,
  offline,
  select,
  toggle,
  starred,
  page,
  help,
}: Props) {
  const [financial, change] = useState(false)
  const fresh = snapshotFresh(stock, now)
  const { reasons } = monitorRow(stock, thresholds, now, isMuted)
  const { q, openMove, move } = analyzeStock(stock)
  const news = related(stock, items)
  const ranking = useMemo(() => rankStocks(stocks), [stocks])
  return (
    <div className="study-shell">
      <header className="study-head">
        <h1>{t('guide.study')}</h1>
        <select value={stock.code} aria-label={t('guide.choose')} onChange={(e) => select(e.target.value)}>
          {stocks.map((s) => (
            <option key={s.code} value={s.code}>
              {s.name} {s.name !== s.code ? s.code : ''}
            </option>
          ))}
        </select>
        <div>
          <button className="btn" onClick={help}>
            <BookOpen size={15} />
            {t('guide.word')}
          </button>
          <button className="btn" onClick={() => page('replay')}>
            <History size={16} />
            {t('guide.replayNow')}
          </button>
          <button className="btn primary-btn" onClick={() => page('paper')}>
            <Wallet size={15} />
            {t('guide.trade')}
          </button>
        </div>
      </header>
      <div className="study-grid">
        <div className="study-main">
          <StockChart
            stock={stock}
            key={stock.code}
            demo={demo}
            now={now}
            toggle={toggle}
            starred={starred}
            beginner
          />
          <section className="panel study-questions">
            <header className="panel-head">
              <h2>
                <BookOpen className="blue" size={18} />
                {t('guide.ask')}
              </h2>
            </header>
            {[
              [
                t('guide.bar'),
                (Number.isFinite(move)
                  ? t('guide.barValue', { open: pct(openMove), prev: pct(move) })
                  : t('monitor.notEnough')) + t('guide.shade'),
              ],
              [t('guide.timing'), t('guide.timingAnswer')],
              [t('guide.modelQuestion'), t('guide.modelAnswer')],
            ].map(([title, text]) => (
              <details key={title}>
                <summary>
                  {title}
                  <ChevronDown size={14} />
                </summary>
                <p>{text}</p>
              </details>
            ))}
          </section>
          <section className="panel study-news">
            <div className="panel-head">
              <h2>
                <Newspaper size={18} className="blue" />
                {t('guide.news')}
              </h2>
              <button className="link" onClick={() => page('news')}>
                {t('guide.moreNews')}
                <ArrowRight size={14} />
              </button>
            </div>
            {news.slice(0, 4).map((item) => (
              <article key={newsKey(item)}>
                <small>{t('guide.newsSource', { source: item.source, time: item.time })}</small>
                <p>{item.title}</p>
              </article>
            ))}
            <p className="hint">{t(news.length ? 'guide.reasonNote' : 'guide.noNews')}</p>
          </section>
        </div>
        <aside className="study-side">
          <section className="panel checkup">
            <div className="panel-head">
              <h2>
                <Sparkles size={19} className="blue" />
                {t('guide.summary')}
              </h2>
              <small>{fresh ? q.time.slice(11) : q.time.slice(0, 10)}</small>
            </div>
            <div className="study-tabs">
              <button aria-pressed={!financial} onClick={() => change(false)}>
                <ChartCandlestick size={16} />
                {t('guide.tech')}
              </button>
              <button aria-pressed={financial} onClick={() => change(true)}>
                <Building2 size={16} />
                {t('guide.fin')}
              </button>
            </div>
            {financial ? (
              <Financials key={stock.code} code={stock.code} demo={demo} offline={offline} />
            ) : (
              <>
                {reasons.length > 0 && (
                  <div className="study-notice">
                    <b>{t('monitor.reason')}</b>
                    {reasons.map((reason) => (
                      <p key={reason.key}>{reason.text}</p>
                    ))}
                  </div>
                )}
                <Explanation stock={stock} />
              </>
            )}
          </section>
          <ModelCard ranking={ranking} code={stock.code} />
        </aside>
      </div>
    </div>
  )
}

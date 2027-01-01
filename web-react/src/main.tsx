import { createRoot } from 'react-dom/client'
import { useState, useEffect, useMemo } from 'react'
import {
  LayoutDashboard,
  Activity,
  ScanLine,
  BookOpenCheck,
  Radio,
  RefreshCw,
  Settings2,
  AlertCircle,
  Clock3,
  LoaderCircle,
  History,
  Wallet,
  BookOpen,
  ChartCandlestick,
  ChartPie,
} from 'lucide-react'
import { useFeed } from './feed'
import { t } from './i18n'
import { Watchlist } from './Watchlist'
import { StockChart } from './StockChart'
import { NewsFeed } from './NewsFeed'
import { FundWatch } from './FundWatch'
import { FactorSummary, FactorTable, Settings } from './Factors'
import { Reports } from './Reports'
import { DailyRecords } from './DailyRecords'
import { useDailyRecords } from './use-daily-records'
import { useFavorites } from './favorites'
import { useAlertHistory } from './alert-history'
import { Archive } from './Archive'
import { BrokerAccount } from './BrokerAccount'
import { deduplicate, DEFAULTS, latest, visibleStocks, type Thresholds } from './market'
import { MissingStock } from './MissingStock'
import type { Market } from './types'
import { Home } from './Home'
import { Research } from './Research'
import { Glossary } from './Guide'
import { PaperDesk, PaperNotice, usePaperStore } from './PaperDesk'
import { Replay } from './Replay'
import './styles.css'
import './desk.css'
import './monitor.css'

const ROUTES = [
  'home',
  'account',
  'study',
  'market',
  'factors',
  'alerts',
  'picks',
  'review',
  'news',
  'replay',
  'paper',
  'funds',
  'tracking',
]
function readPage() {
  const value = location.hash.slice(1)
  return ROUTES.includes(value) ? value : 'home'
}
function navigate(route: string) {
  location.hash = route
  window.scrollTo(0, 0)
}
function readSettings(): Thresholds {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem('pulse.thresholds') ?? 'null')
    if (
      stored &&
      typeof stored === 'object' &&
      Object.keys(DEFAULTS).every((k) => {
        const n = Reflect.get(stored, k)
        return typeof n === 'number' && n >= 0.01 && n <= 1000
      })
    )
      return stored as Thresholds
  } catch {
    /* Storage may be disabled. */
  }
  return DEFAULTS
}

function Brand() {
  return (
    <button className="brand" onClick={() => navigate('home')} aria-label={t('home')}>
      <svg viewBox="0 0 38 38" width="34" height="34" aria-hidden="true">
        <rect width="38" height="38" rx="10" fill="var(--blue)" />
        <path
          d="M6 25L15 12L22 22L31 9"
          stroke="white"
          strokeWidth="3.7"
          strokeLinejoin="round"
          fill="none"
        />
        <path d="M14 29L18 23L22 29Z" fill="#a9caff" />
        <path d="M23 29L32 16V29Z" fill="white" opacity=".8" />
      </svg>
      <span>
        {t('brand')} <strong>AI</strong>
      </span>
    </button>
  )
}
interface DeskProps {
  market: Market
  now: number
  page: string
  loading: boolean
  failed: boolean
  refresh: () => void
  advance: () => void
  day: number
}
function readPro() {
  try {
    return localStorage.getItem('pulse.view') === 'pro'
  } catch {
    return false
  }
}
function Desk({ market, now, page, loading, failed, refresh, advance, day }: DeskProps) {
  const { mode } = market,
    demo = mode === 'demo'
  const records = useDailyRecords(market, now, failed || loading)
  const offline = market.warnings?.includes('history_offline') ?? false
  const monitoring = failed || offline ? Infinity : now
  const accountStore = usePaperStore(demo)
  const paperProps = { accountStore, now: loading ? Infinity : monitoring, calendarNow: now }
  const visible = useMemo(() => visibleStocks(market.stocks, monitoring), [market.stocks, monitoring])
  const favorites = useFavorites(demo)
  const { stars, toggle } = favorites
  const [settings, show] = useState(false),
    [thresholds, set] = useState(readSettings)
  const history = useAlertHistory(visible, thresholds, monitoring, demo)
  const stocks = history.stocks
  const paused = stocks.filter((s) => !s.quote).length
  const [code, select] = useState(stocks[0]!.code)
  const [screen, showScreen] = useState(false),
    [dictionary, open] = useState(false),
    [pro, prefer] = useState(readPro)
  const professional = page === 'market' || (page !== 'study' && pro)
  const current = stocks.find((s) => s.code === code)
  const favorite = { starred: stars.includes(code), toggle: () => toggle(code) }
  const route = professional ? 'market' : 'study'
  const choose = (value: string) => {
    select(value)
    navigate(route)
  }
  const items = useMemo(() => deduplicate(market.news), [market.news])
  const time = stocks
    .map((s) => latest(s).time)
    .sort()
    .at(-1)!
  const today = time.slice(0, 10)
  const edit = () => show(true),
    help = () => open(true)
  function save(values: Thresholds) {
    set(values)
    try {
      localStorage.setItem('pulse.thresholds', JSON.stringify(values))
    } catch {
      /* Session only. */
    }
  }
  function changeMode(value: boolean) {
    prefer(value)
    try {
      localStorage.setItem('pulse.view', value ? 'pro' : 'guide')
    } catch {
      /* Session only. */
    }
    if (['study', 'market', 'home'].includes(page)) navigate(value ? 'market' : 'study')
  }
  const links = [
    ['home', LayoutDashboard, 'guide.home'],
    [route, ChartCandlestick, professional ? 'nav.0' : 'guide.study'],
    ['picks', ScanLine, 'nav.2'],
    ['paper', Wallet, 'guide.practice'],
    ['funds', ChartPie, 'funds.title'],
    ['replay', History, 'guide.replay'],
    ['review', BookOpenCheck, 'nav.3'],
  ] as const
  return (
    <>
      <div className="topbar">
        <div className="container top-inner desktop-nav">
          <Brand />
          <nav className={demo ? 'with-funds' : undefined}>
            {links
              .filter(([id]) => demo || id !== 'funds')
              .map(([id, Icon, key]) => (
                <button
                  key={id}
                  aria-current={id === page || (id === 'picks' && page === 'tracking') ? 'page' : undefined}
                  onClick={() => navigate(id)}
                >
                  <Icon size={17} strokeWidth={1.9} />
                  {t(key)}
                </button>
              ))}
            {!demo && (
              <button
                className="mobile-link"
                aria-current={page === 'factors' || page === 'alerts' ? 'page' : undefined}
                onClick={() => navigate('factors')}
              >
                {t('nav.1')}
              </button>
            )}
            <button
              className="mobile-link"
              aria-current={page === 'news' ? 'page' : undefined}
              onClick={() => navigate('news')}
            >
              {t('nav.4')}
            </button>
          </nav>
          <div className="status">
            <span className={'mode ' + (demo || paused === stocks.length ? 'demo' : '')}>
              <i />
              {t(demo ? 'demo' : paused === stocks.length ? 'guide.history' : 'live')}
            </span>
            <span className="time" title={t('chart.snapshot', { time })}>
              <Clock3 size={14} />
              {time.length === 19 ? time.slice(11) : time.slice(5)}
            </span>
            <div className="toggle-mode" role="group" aria-label={t('guide.mode')}>
              {[false, true].map((v) => (
                <button key={String(v)} aria-pressed={v === professional} onClick={() => changeMode(v)}>
                  {t(v ? 'guide.pro' : 'guide.novice')}
                </button>
              ))}
            </div>
            <button
              className="icon utility"
              aria-label={t('guide.word')}
              title={t('guide.word')}
              onClick={help}
            >
              <BookOpen size={17} />
            </button>
            <button
              className="icon utility"
              aria-label={t('nav.1')}
              title={t('nav.1')}
              onClick={() => navigate('factors')}
            >
              <Activity size={18} />
            </button>
            <button
              className="icon utility"
              aria-label={t('nav.4')}
              title={t('nav.4')}
              onClick={() => navigate('news')}
            >
              <Radio size={18} />
            </button>
            <button
              className="icon refresh"
              aria-label={t(demo ? 'restart' : 'refresh')}
              disabled={loading}
              onClick={refresh}
            >
              <RefreshCw className={loading ? 'spin' : ''} size={16} />
            </button>
            <button className="icon" onClick={edit} aria-label={t('settings')}>
              <Settings2 size={19} />
            </button>
          </div>
        </div>
      </div>
      <main className="container">
        {!!market.warnings?.length && (
          <div className="warning">
            {market.warnings.map((k) => t('errors.' + k, { defaultValue: t('errors.unknown') })).join(' · ')}
          </div>
        )}
        {!demo && !offline && !failed && paused > 0 && (
          <div className="warning" role="status">
            {paused < stocks.length ? t('monitor.partial', { n: paused }) : t('delayed')}
          </div>
        )}
        {!current && (page === 'study' || page === 'market') && (
          <MissingStock code={code} stocks={stocks} choose={select} />
        )}
        {page === 'home' && <PaperNotice stocks={stocks} {...paperProps} open={() => navigate('paper')} />}
        {page === 'home' && (
          <Home
            demo={demo}
            stocks={stocks}
            news={items}
            now={monitoring}
            favorites={stars}
            collection={favorites}
            isMuted={history.isMuted}
            star={toggle}
            page={navigate}
            thresholds={thresholds}
            study={choose}
            help={help}
          />
        )}
        {page === 'study' && current && (
          <Research
            isMuted={history.isMuted}
            stocks={stocks}
            stock={current}
            thresholds={thresholds}
            select={select}
            items={items}
            now={monitoring}
            demo={demo}
            offline={offline || failed}
            {...favorite}
            page={navigate}
            help={help}
          />
        )}
        {page === 'market' && current && (
          <div className="workspace">
            <Watchlist stocks={stocks} code={current.code} choose={select} stars={stars} />
            <div className="center">
              <StockChart stock={current} demo={demo} {...favorite} now={monitoring} />
              <FactorSummary
                history={history}
                stock={current}
                thresholds={thresholds}
                now={monitoring}
                more={() => navigate('factors')}
              />
            </div>
            <NewsFeed items={items} demo={demo} today={today} more={() => navigate('news')} />
          </div>
        )}
        {(page === 'factors' || page === 'alerts') && (
          <FactorTable
            history={history}
            novice={!professional}
            only={page === 'alerts'}
            filter={(only) => navigate(only ? 'alerts' : 'factors')}
            stocks={stocks}
            choose={choose}
            thresholds={thresholds}
            settings={edit}
            now={monitoring}
          />
        )}
        {page === 'tracking' && (
          <DailyRecords
            feed={records}
            demo={demo}
            advance={advance}
            canAdvance={!loading && day < 250}
            back={() => {
              showScreen(false)
              navigate('picks')
            }}
          />
        )}
        {page === 'picks' && market.archive && (
          <div className="archive-tabs">
            <button className={screen ? 'btn' : 'btn primary-btn'} onClick={() => showScreen(false)}>
              {t('archive.subset')}
            </button>
            <button className={screen ? 'btn primary-btn' : 'btn'} onClick={() => showScreen(true)}>
              {t('archive.title')}
            </button>
          </div>
        )}
        {page === 'picks' && screen && market.archive ? (
          <Archive />
        ) : (
          (page === 'picks' || page === 'review') && (
            <Reports
              track={() => navigate('tracking')}
              records={records}
              stocks={stocks}
              news={items}
              demo={demo}
              review={page === 'review'}
              choose={choose}
              novice={!professional}
            />
          )
        )}
        {page === 'news' && <NewsFeed items={items} demo={demo} today={today} />}
        {page === 'funds' &&
          (demo ? (
            <FundWatch stocks={market.stocks} day={day} advance={advance} />
          ) : (
            <section className="panel">
              <header className="panel-head">
                <h2>{t('fundsUnavailable')}</h2>
                <button className="btn" onClick={() => navigate('home')}>
                  {t('returnHome')}
                </button>
              </header>
            </section>
          ))}
        {page === 'paper' && (
          <PaperDesk
            stocks={stocks}
            selected={code}
            demo={demo}
            {...paperProps}
            day={day}
            advance={advance}
            select={select}
            study={choose}
          />
        )}
        {page === 'replay' && <Replay stocks={stocks} initialCode={code} demo={demo} />}
      </main>
      {settings && <Settings thresholds={thresholds} save={save} close={() => show(false)} demo={demo} />}
      {dictionary && <Glossary close={() => open(false)} />}
    </>
  )
}
function App() {
  const feed = useFeed()
  const [page, change] = useState(readPage)
  useEffect(() => {
    const sync = () => change(readPage())
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  return (
    <>
      {page === 'account' && (
        <main className="container">
          <BrokerAccount back={() => navigate('home')} />
        </main>
      )}
      <div hidden={page === 'account'}>
        {feed.failure && (
          <div role="alert" className="warning failure">
            <AlertCircle size={16} />
            {t(feed.failure)} {feed.market ? t('outdated') : ''} {feed.requestId}
            <button className="btn" disabled={feed.loading} onClick={feed.refresh}>
              {t('retry')}
            </button>
          </div>
        )}
        {feed.market?.mode === 'archive' ? (
          <>
            <div className="topbar">
              <div className="container top-inner">
                <Brand />
                <span className="mode">{t('archive.name')}</span>
              </div>
            </div>
            <main className="container">
              <button className="btn" onClick={() => navigate('account')}>
                {t('broker.entry')}
              </button>
              <Archive />
            </main>
          </>
        ) : feed.market ? (
          <Desk key={feed.market.mode} page={page} {...feed} market={feed.market} failed={!!feed.failure} />
        ) : (
          feed.loading && (
            <div className="startup">
              <LoaderCircle className="spin" />
              {t('loading')}
            </div>
          )
        )}
      </div>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)

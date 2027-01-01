import type { Bar, News, Stock, Market, Quote } from './types'

const SYNTHETIC_DAY = '2026-12-28'
const LAST_DAY = 250
const CLOSE_TICK = 336
const HISTORY_LENGTH = 320
const DAY_MS = 86400000

// This fictional calendar skips weekends only. It never consults an exchange.
function sessionDates(): string[] {
  const dates: string[] = []
  for (let ms = Date.parse(SYNTHETIC_DAY); dates.length <= LAST_DAY; ms += DAY_MS) {
    const d = new Date(ms)
    if (d.getUTCDay() % 6) dates.push(d.toISOString().slice(0, 10))
  }
  return dates
}
const SESSIONS = sessionDates()

export function demoDayIndex(time: string): number {
  if (!/^\d{4}-\d{2}-\d{2}(?: (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)?$/.test(time)) return -1
  return SESSIONS.indexOf(time.slice(0, 10))
}
const UNIVERSE: [string, string, number, number, number][] = [
  ['星瀚科技', '半导体', 86.42, 3.26, 1.86],
  ['云芯微电', '半导体', 126.5, 5.18, 2.34],
  ['澄海能源', '新能源', 32.68, -1.36, 0.72],
  ['启明智造', '机器人', 58.36, 2.87, 1.68],
  ['凌峰通信', '通信设备', 42.73, -2.41, 1.12],
  ['星河光电', '光学光电', 73.28, 4.53, 2.15],
  ['远景新材', '新材料', 28.91, 1.12, 1.09],
  ['青屿医药', '生物医药', 66.05, -0.87, 0.69],
  ['天枢算力', '算力', 152.38, 6.24, 2.96],
  ['禾谷食品', '消费', 22.45, -1.72, 1.45],
  ['原点精工', '机器人', 36.25, 0.37, 0.76],
  ['知源软件', '软件', 18.54, -3.15, 1.26],
  ['瀚川储能', '新能源', 28.79, 0.56, 0.86],
  ['星原智驾', '汽车电子', 97.14, 2.64, 1.61],
  ['澜石光纤', '通信设备', 45.23, -1.26, 1.09],
  ['青森生物', '生物医药', 36.18, 2.42, 1.23],
]
const HEADLINES: [string, string][] = [
  ['14:50:00', '工业机器人联合实验室宣布成立，新一轮联合验证将在明年启动'],
  ['14:42:10', '青森生物披露在研产品新进展，二期试验结果达到预期'],
  ['14:32:40', '星瀚科技发布新一代低功耗芯片，计划明年一季度量产'],
  ['14:31:26', '多地出台新一轮算力基础设施支持政策，重点推进智算中心建设'],
  ['14:27:08', '半导体设备板块午后持续走强，星瀚科技、云芯微电等多股放量上涨'],
  ['14:22:45', '部分光伏组件企业下调出货预期，行业短期库存压力加大'],
  ['14:18:09', '机器人产业链迎来新进展，启明智造签署大额供货协议'],
  ['14:12:36', '凌峰通信否认减持传闻，公司称近期没有相关安排'],
  ['14:06:22', '星河光电披露业绩预增公告，光模块产品出货量同比增长'],
  ['13:59:47', '禾谷食品发布季度报告，营收增长，利润下滑'],
  ['13:45:12', '凌峰通信主要股东计划减持部分股份，拟于下月启动'],
  ['13:28:52', '新型储能示范项目完成并网测试，多地加快布局独立储能电站'],
  ['11:25:16', '生物医药企业联合技术交流会今日开幕'],
  ['10:32:25', '汽车电子产业园二期项目正式投产，零部件产能提升'],
  ['09:55:03', '部分原材料价格下跌，青屿医药回应采购成本变化'],
]
function randomSeries(seed: number): () => number {
  let n = seed >>> 0
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0
    return n / 4294967296
  }
}
const round = (n: number): number => Math.round(n * 100) / 100
function dates(): string[] {
  const result: string[] = []
  let day = Date.parse(SYNTHETIC_DAY)
  while (result.length < HISTORY_LENGTH) {
    const d = new Date((day -= DAY_MS))
    if (d.getUTCDay() % 6) result.unshift(d.toISOString().slice(0, 10))
  }
  return result
}
function bars(seed: number, last: number): Bar[] {
  const rnd = randomSeries(seed)
  let price = 55,
    drift = 0
  const rows = dates().map((date, i) => {
    if (i % 8 === 0) drift = (rnd() - 0.46) * 0.021
    const open = price * (1 + (rnd() - 0.5) * 0.023)
    const close = price * (1 + drift + (rnd() - 0.5) * 0.058 + Math.sin((i + seed) / 3.1) * 0.011)
    const volume = Math.round(
      (0.48 + rnd() * 0.7 + Math.abs(close / price - 1) * 17) * (12000000 + (seed % 15) * 1000000),
    )
    price = close
    return {
      date,
      open,
      close,
      high: Math.max(open, close) * (1 + 0.018 * rnd()),
      low: Math.min(open, close) * (1 - 0.018 * rnd()),
      volume,
    }
  })
  const factor = last / price
  return rows.map((b) => ({
    ...b,
    open: round(b.open * factor),
    high: round(b.high * factor),
    low: round(b.low * factor),
    close: round(b.close * factor),
  }))
}
const HISTORY = UNIVERSE.map(([, , price, change], index) =>
  bars(index === 0 ? 536 : 445 + index * 391, round(price / (1 + change / 100))).map((bar) =>
    Object.freeze(bar),
  ),
)
const BASE_VOLUME = HISTORY.map((rows) => rows.slice(-5).reduce((sum, bar) => sum + bar.volume / 5, 0))

function quoteAt(index: number, day: number, tick: number): Quote {
  const seconds = 14 * 3600 + 32 * 60 + tick * 5
  const clock = new Date(seconds * 1000).toISOString().slice(11, 19)
  const history = HISTORY[index]!
  const end = HISTORY_LENGTH + day
  const prevClose = history[end - 1]!.close
  let [, , price, change, ratio] = UNIVERSE[index]!
  let average = BASE_VOLUME[index]!
  if (day > 0) {
    const random = randomSeries(Math.imul(day, 73856093) ^ Math.imul(index + 1, 19349663))
    change = 8.8 * (random() - 0.5) + 1.2 * Math.sin(day / 3) + Math.sin(day / 5 + index)
    price = round(prevClose * (1 + change / 100))
    ratio = 0.52 + 1.9 * random() ** 2
    // Tie volume to both recent sessions and a stable baseline to avoid compounding it indefinitely.
    const recent = history.slice(end - 5, end).reduce((sum, bar) => sum + bar.volume / 5, 0)
    average = 0.55 * recent + 0.45 * average
  }
  const close = round(price * (1 + 0.002 * Math.sin(tick * 0.62) * Math.cos(index + tick * 0.17)))
  const open = round(prevClose * (1 + change * 0.002))
  return {
    time: SESSIONS[day]! + ' ' + clock,
    open,
    prevClose,
    close,
    high: round(Math.max(open, price) * 1.012),
    low: round(Math.min(open, price) * 0.987),
    volume: Math.round((average * ratio * (seconds - 11 * 3600)) / 14400),
  }
}

function closingBar(q: Quote): Bar {
  const { open, high, low, close, volume } = q
  return { date: q.time.slice(0, 10), open, high, low, close, volume }
}

// Each missing session is computed once, even when the user jumps directly to the final day.
function ensureHistory(day: number): void {
  for (let d = HISTORY[0]!.length - HISTORY_LENGTH; d < day; d++) {
    for (const [index, history] of HISTORY.entries()) {
      history.push(Object.freeze(closingBar(quoteAt(index, d, CLOSE_TICK))))
    }
  }
}

// Reuse the same completed bars across ticks so chart memoization remains effective.
let activeHistory: { day: number; rows: Bar[][] } | undefined
function sessionHistory(day: number): Bar[][] {
  if (activeHistory?.day === day) return activeHistory.rows
  ensureHistory(day)
  const rows = HISTORY.map((history) => {
    const window = history.slice(day, day + HISTORY_LENGTH)
    Object.freeze(window)
    return window
  })
  activeHistory = { day, rows }
  return rows
}

function openingNews(clock: string): News[] {
  const news: News[] = HEADLINES.filter(([stamp]) => stamp <= clock).map(([stamp, title]) => ({
    id: stamp,
    title,
    source: '模拟快讯',
    time: SYNTHETIC_DAY + ' ' + stamp,
    receivedAt: SYNTHETIC_DAY + ' ' + (stamp < '14:32:00' ? '14:32:00' : stamp),
  }))
  news.push({
    id: 'previous',
    title: '半导体材料联合研发项目获批，计划布局新一代封装技术',
    source: '模拟快讯',
    important: true,
    time: HISTORY[0]![HISTORY_LENGTH - 1]!.date + ' 14:03:05',
    receivedAt: SYNTHETIC_DAY + ' 14:32:00',
  })
  return news
}

function sessionNews(day: number, tick: number): News[] {
  const news: News[] = []
  const date = SESSIONS[day]!
  for (const release of [0, 192, CLOSE_TICK]) {
    if (release > tick) break
    const rows = UNIVERSE.map(([name], index) => {
      const { time, close, prevClose } = quoteAt(index, day, release)
      return { name, time, move: (100 * (close - prevClose)) / prevClose }
    }).sort((a, b) => b.move - a.move)
    const focus = release === 0 ? rows[0]! : rows.at(-1)!
    const up = rows.filter((r) => r.move > 0).length
    const down = rows.filter((r) => r.move < 0).length
    const detail =
      release === CLOSE_TICK
        ? `收盘汇总，模拟股票池收涨 ${up} 只、收跌 ${down} 只、持平 ${rows.length - up - down} 只`
        : `${focus.name} 盘中${focus.move > 0 ? '走强' : focus.move < 0 ? '下跌' : '持平'} ${Math.abs(focus.move).toFixed(2)}%`
    news.unshift({
      id: date + '-' + release,
      time: focus.time,
      receivedAt: focus.time,
      title: `【模拟】${date} ${detail}`,
      source: '模拟快讯',
      important: release === CLOSE_TICK || Math.abs(focus.move) >= 4,
    })
  }
  return news
}

function bounded(value: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(0, Math.trunc(value))) : 0
}

export function makeDemo(tick: number, dayOffset = 0): Market {
  const day = bounded(dayOffset, LAST_DAY)
  const step = bounded(tick, CLOSE_TICK)
  const history = sessionHistory(day)
  const stocks: Stock[] = UNIVERSE.map(([name, sector], index) => {
    const quote = quoteAt(index, day, step)
    const prior = history[index]!
    const bars = step === CLOSE_TICK ? [...prior.slice(day > 0 ? 1 : 0), closingBar(quote)] : prior
    return { name, sector, code: 'SIM' + String(index + 1).padStart(3, '0'), bars, quote }
  })
  const news = day === 0 ? openingNews(stocks[0]!.quote!.time.slice(11)) : sessionNews(day, step)
  return { mode: 'demo', stocks, news }
}

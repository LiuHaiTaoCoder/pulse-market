import type { News } from './types'

export type Direction = 'good' | 'bad' | 'neutral' | 'pending'

interface Evidence {
  positive: string[]
  negative: string[]
  importance: string[]
  rumor: string[]
  negation: string[]
}

export interface Flash extends News {
  direction: Direction
  major: boolean
  evidence: Evidence
  sources: News[]
}

const POSITIVE =
  /增持|涨停|放量上涨|上涨|上调|预增|回购|中标|签署|(?<!负)增长(?!\s*[−-]\d)|支持政策|降准|突破|减税|投产|超预期|走强|获批|新高|量产|利好|上升|回升|扭亏|盈利|上修|走高/g
const NEGATIVE =
  /减持|跌停|下调|下滑|预亏|处罚|立案|违约|裁员|制裁|亏损|暂停|限产|暴跌|承压|下跌|收紧|暴雷|压力加大|利空|下降|回落|预减|走弱|下修|走低|退市/g
const IMPORTANT = /降准|降息|加息|重大|立案|制裁|违约|预增|预亏|支持政策|大额|涨停|跌停|超预期|紧急/g
const RUMOR =
  /传闻|传言|传出|传称|谣言|谣传|据传|网传|外传|据称|消息称|消息人士|小道消息|疑似|待核实|待证实|^传(?=公司|某|将|拟)|盛传/g
// Distinguish common negations from words such as 未来、不断、无人机.
const NEGATION =
  /否认|否定|否决|辟谣|澄清|取消|撤销|终止|负增长|增长\s*[−-]\d+(?:\.\d+)?%?|并非|并无|尚无|暂无|没有|无计划|无意|无法|无相关|无此|无(?=任何|增持|减持|中标|回购|亏损)|尚未|未经证实|未确认|未能|未(?!来)|不实|不会|不存在|不(?!断|仅|但|同|少|锈钢|动产)/g

function words(title: string, pattern: RegExp): string[] {
  return [...new Set(title.match(pattern))]
}

interface TextPart {
  start: number
  text: string
  marked: boolean
}

export function highlightedText(title: string): TextPart[] {
  // Match in context: a negation in one clause need not be a negation everywhere.
  const hits = [POSITIVE, NEGATIVE, IMPORTANT, RUMOR, NEGATION]
    .flatMap((rule) =>
      Array.from(title.matchAll(rule), (match) => ({
        start: match.index,
        end: match.index + match[0].length,
      })),
    )
    .sort((a, b) => a.start - b.start)
  const parts: TextPart[] = []
  let cursor = 0
  for (const { start, end } of hits) {
    if (end <= cursor) continue
    if (start > cursor) parts.push({ start: cursor, text: title.slice(cursor, start), marked: false })
    if (start < cursor) parts.at(-1)!.text += title.slice(cursor, end)
    else parts.push({ start, text: title.slice(start, end), marked: true })
    cursor = end
  }
  if (cursor < title.length) parts.push({ start: cursor, text: title.slice(cursor), marked: false })
  return parts
}

function direction({ positive, negative, rumor, negation }: Evidence): Direction {
  if (rumor.length || negation.length || (positive.length && negative.length)) return 'pending'
  if (positive.length) return 'good'
  if (negative.length) return 'bad'
  return 'neutral'
}

export function classify(news: News): Flash {
  const evidence: Evidence = {
    positive: words(news.title, POSITIVE),
    negative: words(news.title, NEGATIVE),
    importance: words(news.title, IMPORTANT),
    rumor: words(news.title, RUMOR),
    negation: words(news.title, NEGATION),
  }
  return {
    ...news,
    direction: direction(evidence),
    major: !!news.important || evidence.importance.length > 0,
    evidence,
    sources: [news],
  }
}

export function newsKey(row: News): string {
  // Ignore presentation punctuation but preserve decimal points, signs and publication dates.
  return row.time.slice(0, 10) + row.title.replace(/[\s，。！!]/g, '')
}

export function sourceKey(row: News): string {
  // Different publishers can reuse IDs, and a publisher can correct a headline.
  return JSON.stringify([row.source, row.id, row.time, row.title])
}

export function deduplicate(rows: readonly News[]): Flash[] {
  const originals = new Map<string, News>()
  for (const row of rows) {
    const key = sourceKey(row)
    if (!originals.has(key) || row.important) originals.set(key, row)
  }
  const seen = new Map<string, Flash>()
  for (const row of [...originals.values()].sort((a, b) => b.time.localeCompare(a.time))) {
    const key = newsKey(row)
    const latest = seen.get(key)
    if (latest) {
      latest.sources.push(row)
      if (row.important) latest.major = true
    } else seen.set(key, classify(row))
  }
  return [...seen.values()]
}

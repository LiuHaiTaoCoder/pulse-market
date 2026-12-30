import { describe, expect, it } from 'vitest'
import { DEFAULTS, visibleStocks } from './market'
import { monitorRow } from './monitor'
import type { Stock } from './types'

const NOW = Date.parse('2026-02-17T14:30:00+08:00')
const TEST: Stock = {
  code: 'SIM',
  name: 'Synthetic',
  sector: 'Demo',
  bars: Array.from({ length: 20 }, (_, i) => ({
    date: '2026-01-' + String(i + 1).padStart(2, '0'),
    open: 10,
    high: 10,
    low: 10,
    close: 10,
    volume: 100,
  })),
  quote: {
    time: '2026-02-17 14:30:00',
    prevClose: 10,
    open: 10,
    high: 10,
    low: 9.4,
    close: 9.4,
    volume: 175,
  },
}
describe('monitor labels', () => {
  it('explains all and only configured hits, including negative moves', () => {
    const row = monitorRow(TEST, DEFAULTS, NOW)
    expect(row.reasons.map((r) => r.label)).toEqual(['成交活跃', '跌幅提醒', '波动较大', '低于均价'])
    expect(row.reasons[1]?.text).toContain('下跌 6.00%')
    expect(row.label).toBe('成交活跃 +3')
    const custom = monitorRow(TEST, { ...DEFAULTS, ratio: 3, amplitude: 8, bias: 10, rise: 6 }, NOW)
    expect(custom.label).toBe('跌幅提醒')
    expect(custom.reasons[0]?.text).toContain('提醒线为 6.00%')
    expect(monitorRow(TEST, { ratio: 3, amplitude: 8, bias: 10, rise: 7 }, NOW).status).toBe('未触发')
  })
  it('silences individual alerts without changing the underlying values or other stocks', () => {
    const muted = (code: string, key: string) => code === TEST.code && key === 'rise'
    const row = monitorRow(TEST, DEFAULTS, NOW, muted)
    expect(row.mutedHits).toEqual(['rise'])
    expect(row.hits).toEqual(['ratio', 'amplitude', 'bias'])
    expect(row.reasons.map((reason) => reason.key)).toEqual(row.hits)
    expect(row.values.rise).toBeCloseTo(-6)
    expect(monitorRow({ ...TEST, code: 'OTHER' }, DEFAULTS, NOW, muted).hits).toContain('rise')
    expect(monitorRow(TEST, DEFAULTS, NOW, () => true)).toMatchObject({
      label: '已静音',
      status: '已静音',
      hits: [],
      reasons: [],
    })
    expect(monitorRow(TEST, DEFAULTS, NOW + 180001, () => true).status).toBe('暂停')
  })
  it('distinguishes unavailable data from a genuine absence of alerts', () => {
    const short = { ...TEST, bars: TEST.bars.slice(-1) }
    expect(monitorRow(short, { ...DEFAULTS, rise: 7, amplitude: 8 }, NOW).status).toBe('数据不足')
    const expired = visibleStocks([TEST], NOW + 180001)[0]!
    expect(monitorRow(expired, DEFAULTS, NOW + 180001)).toMatchObject({
      active: false,
      status: '暂停',
      reasons: [],
    })
  })
})

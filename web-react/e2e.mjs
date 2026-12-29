import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const api = fileURLToPath(new URL('../api-python/', import.meta.url))
const python =
  api + (process.platform === 'win32' ? '.venv-archive/Scripts/python.exe' : '.venv-archive/bin/python')
const archive = existsSync(python)
const runner = spawn(
  archive ? python : 'python',
  ['-u', 'e2e-server.py', ...(archive ? ['--fixture'] : [])],
  { cwd: api, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] },
)
const lines = createInterface({ input: runner.stdout })
let browser
const failures = []
await mkdir('test-results', { recursive: true })
try {
  const [raw] = await once(lines, 'line', { signal: AbortSignal.timeout(40000) })
  const { demo, fixture } = JSON.parse(raw)
  const url = 'http://127.0.0.1:' + demo + '/'
  browser = await chromium.launch({ headless: true, channel: 'chrome' })
  async function setup(width, height) {
    const context = await browser.newContext({
      viewport: { width, height },
      locale: 'zh-CN',
      acceptDownloads: true,
    })
    const page = await context.newPage()
    page.setDefaultTimeout(9000)
    page.on('pageerror', (err) => failures.push(err.name))
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().includes('429')) failures.push(msg.text().slice(0, 150))
    })
    return page
  }
  const desk = await setup(1440, 900)
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const click = async (name) => button(desk, name).click()
  async function shot(page, filename) {
    await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      'Layout overflow on ' + filename,
    )
    await page.screenshot({ path: 'test-results/' + filename + '.png' })
  }
  await desk.goto(url)
  await desk.getByText('模拟行情').waitFor()
  await desk.locator('.hub-list').waitFor()
  assert.equal(await desk.locator('.hub-rows .home-row').count(), 16)
  await shot(desk, 'home')
  await click('开始练习')
  await click('不一定')
  await desk.getByText('答对了').waitFor()
  await desk.keyboard.press('Escape')
  await button(desk.locator('.hub-heading'), '术语词典').click()
  await desk.getByPlaceholder('搜索术语或关键词').fill('市盈率')
  await click('市盈率')
  await desk.getByText('容易误解的地方').waitFor()
  await desk.keyboard.press('Escape')
  await desk.locator('.row-more').first().click()
  await desk.locator('.explanations .term').first().click()
  await desk.getByRole('dialog').getByText('举个例子').waitFor()
  await desk.keyboard.press('Escape')
  await shot(desk, 'study')
  await click('公司与估值')
  assert.equal(await desk.locator('.fin-grid b').count(), 6)
  await shot(desk, 'financials')
  await click('价格与成交')
  await click('历史回放')
  const replayDate = desk.getByLabel('回放日期')
  const start = await replayDate.inputValue()
  await click('上涨')
  await desk.locator('.replay-result').waitFor()
  assert.ok((await replayDate.inputValue()) > start)
  await shot(desk, 'replay')
  await click('上一日')
  assert.equal(await replayDate.inputValue(), start)
  await click('下一日')
  await click('专业')
  await click('行情看盘')
  await desk.locator('.plot .pen').waitFor()
  await shot(desk, 'dashboard')
  assert.equal(await desk.locator('.stock-item').count(), 16)
  await click('缠论简化规则')
  await desk
    .getByRole('dialog')
    .getByText(/形态日 .*确认日/)
    .first()
    .waitFor()
  await desk.keyboard.press('Escape')
  await click('候选买卖点')
  assert.equal(await desk.locator('.marker').count(), 0)
  await click('候选买卖点')
  await click('250 日')
  await click('放大图表')
  await desk.getByRole('dialog').getByRole('img').press('ArrowLeft')
  await desk.getByRole('dialog').locator('.readout').waitFor()
  await desk.keyboard.press('Escape')
  await desk.getByPlaceholder('搜索名称或代码').fill('SIM004')
  await desk.locator('.stock-item').click()
  await desk.getByRole('heading', { name: '启明智造' }).waitFor()
  await click('加入收藏')
  await click('清除搜索')
  await click('只看收藏')
  assert.equal(await desk.locator('.stock-item').count(), 1)
  await click('查看全部')
  await click('因子监控')
  await desk.getByLabel('仅看触发').check()
  await click('调整阈值')
  for (const input of await desk.getByRole('spinbutton').all()) await input.fill('900')
  await click('保存设置')
  await desk.getByText('当前没有触发预警的标的').waitFor()
  await click('调整阈值')
  await click('恢复默认')
  await click('保存设置')
  await desk.locator('tbody tr').first().waitFor()
  await shot(desk, 'factors')
  await click('盘后选股')
  await desk.getByText('本地逻辑回归').waitFor()
  const date = desk.getByRole('combobox')
  const latest = await date.inputValue()
  await date.selectOption({ index: 4 })
  assert.notEqual(await date.inputValue(), latest)
  const cutoff = await date.inputValue()
  await desk.locator('tbody tr button').first().click()
  const chart = desk.getByRole('dialog', { name: '回看 ' + cutoff + ' 日线' })
  await chart.getByText('截至 ' + cutoff + ' 收盘').waitFor()
  await chart.getByRole('img').press('ArrowRight')
  await chart.locator('.readout').getByText(cutoff, { exact: false }).waitFor()
  await desk.keyboard.press('Escape')
  await shot(desk, 'picks')
  await click('每日复盘')
  await desk.getByText('收盘复盘').waitFor()
  const download = desk.waitForEvent('download')
  await click('导出复盘')
  const file = await download
  assert.match(file.suggestedFilename(), /^pulse-review-.*\.txt$/)
  assert.equal(await file.failure(), null)
  await shot(desk, 'review')
  await click('快讯中心')
  await click('利空')
  assert.ok((await desk.locator('.bad').count()) > 0)
  assert.equal(await desk.locator('.good').count(), 0)
  await desk.locator('.flash').first().click()
  await desk.getByRole('dialog').waitFor()
  await click('关闭')
  await click('全部')
  await shot(desk, 'news')
  await click('新手')
  await click('模拟投资')
  await desk.locator('.account').getByText('100,000.00').first().waitFor()
  for (const [field, value] of Object.entries({
    reason: '演示研究',
    invalid: '演示条件变化',
    days: '2',
    risk: '200',
  })) {
    await desk.locator('[name="' + field + '"]').fill(value)
  }
  await desk.locator('.order-cost .term').click()
  await click('查看全部术语')
  await desk.getByRole('dialog').getByRole('searchbox').fill('模拟费用')
  await click('关闭')
  assert.equal(await desk.locator('.paper-log article').count(), 0)
  await click('确认模拟买入')
  await desk.locator('.paper-message').waitFor()
  const trades = desk.locator('.paper-log article')
  const available = desk.locator('.paper-grid table tbody tr td').nth(2)
  assert.equal(await trades.count(), 1)
  const recorded = await desk.getByText(/买入时记录/).textContent()
  assert.equal(await available.textContent(), '0')
  await button(desk.locator('.paper-form .study-tabs'), '模拟卖出').click()
  await click('确认模拟卖出')
  await desk
    .getByRole('alert')
    .getByText(/可卖股数不足/)
    .waitFor()
  await click('下一模拟日')
  await available.getByText('100', { exact: true }).waitFor()
  await desk.evaluate(() => window.scrollTo(0, 0))
  await shot(desk, 'paper')
  await click('确认模拟卖出')
  await desk.locator('.paper-message').waitFor()
  assert.equal(await trades.count(), 2)
  await desk.reload()
  await trades.first().waitFor()
  assert.equal(await trades.count(), 2)
  await desk
    .locator('.paper-log')
    .getByText(/演示研究/)
    .waitFor()
  assert.equal(await desk.getByText(/买入时记录/).textContent(), recorded)
  for (const [width, height] of [
    [390, 844],
    [1280, 720],
    [1024, 768],
    [320, 680],
  ]) {
    const page = await setup(width, height)
    await page.goto(url)
    await page.locator('.hub-list').waitFor()
    assert.equal(await page.locator('nav').evaluate((nav) => nav.scrollWidth <= nav.clientWidth + 1), true)
    await shot(page, 'screen-' + width)
    if (width === 390) {
      for (const [nav, locator] of [
        ['个股研究', '.explanations'],
        ['模拟投资', '.account'],
        ['历史回放', '.replay-grid'],
        ['因子监控', 'table'],
        ['盘后选股', '.validation'],
        ['每日复盘', '.pick'],
        ['快讯中心', '.full-news'],
      ]) {
        if (nav === '因子监控' || nav === '快讯中心')
          await page.goto(url + (nav === '因子监控' ? '#factors' : '#news'))
        else await button(page, nav).click()
        await page.locator(locator).first().waitFor()
        await shot(page, 'small-' + nav)
      }
    }
    await page.context().close()
  }
  const retry = await setup(1120, 800)
  let attempts = 0
  await retry.route('**/api/v1/markets', (route) => {
    if (attempts++) return route.continue()
    return route.fulfill({ status: 429, json: { code: 42900, data: null, requestId: 'b'.repeat(32) } })
  })
  await retry.goto(url)
  await retry.getByRole('alert').getByText('重试').click()
  await retry.getByText('模拟行情').waitFor()
  const live = await setup(1350, 820)
  const mockDay = '2026-02-10'
  const candle = { open: 20, high: 23, low: 18, close: 21, volume: 1000 }
  const fake = {
    name: '模拟样本',
    code: 'SIM',
    sector: 'sample',
    bars: [{ ...candle, date: mockDay }],
    quote: { ...candle, prevClose: 20, time: mockDay + ' 15:00:00' },
  }
  const payload = { mode: 'live', stocks: [fake], news: [], warnings: ['jin10_unavailable'] }
  let liveCalls = 0
  await live.route('**/api/v1/markets', (route) =>
    route.fulfill({
      status: 200,
      json: {
        code: 0,
        requestId: 'c'.repeat(32),
        data: liveCalls++ === 1 ? { mode: 'live', stocks: [], news: [] } : payload,
      },
    }),
  )
  await live.route('**/api/v1/profiles/*', (route) =>
    route.fulfill({
      json: {
        code: 0,
        requestId: 'd'.repeat(32),
        data: {
          code: 'SIM',
          asOf: mockDay,
          report: '2025-3',
          pe: -2,
          pb: null,
          profit: null,
          sales: 12,
          roe: -1,
          debt: 30,
        },
      },
    }),
  )
  await live.goto(url + '#study')
  await live.getByText('金十快讯暂不可用').waitFor()
  await live.getByText('最新快照已过期，预警暂停').waitFor()
  await button(live, '刷新行情').click()
  await live.getByRole('alert').waitFor()
  assert.equal(await live.getByText('模拟行情').count(), 0)
  await live.getByRole('heading', { name: '模拟样本' }).waitFor()
  await button(live, '重试').click()
  await live.getByRole('alert').waitFor({ state: 'hidden' })
  await button(live, '公司与估值').click()
  await live.getByText(/市盈率为负/).waitFor()
  await live.getByText(/缺少完整的报告期指标/).waitFor()
  await live.route('**/api/v1/markets', (route) =>
    route.fulfill({
      json: { code: 0, requestId: 'a'.repeat(32), data: { ...payload, warnings: ['history_offline'] } },
    }),
  )
  await button(live, '刷新行情').click()
  await live.locator('.mode').getByText('历史日线').waitFor()
  await button(live, '模拟投资').click()
  assert.ok(await button(live, '确认模拟买入').isDisabled())
  const local = await setup(1200, 800)
  await local.context().setOffline(true)
  await local.goto(new URL('./dist/demo.html', import.meta.url).href)
  await local.getByText('模拟行情').waitFor()
  await button(local, '盘后选股').click()
  await local.getByText('本地逻辑回归').waitFor()
  if (fixture) {
    const history = await setup(1400, 900)
    await history.goto('http://127.0.0.1:' + fixture + '/')
    await button(history, '000002.SZ').click()
    await history.locator('.archived .plot svg').waitFor()
    await shot(history, 'archive')
    await history.keyboard.press('Escape')
    await history.getByLabel('股票代码').fill('000003.sz')
    await button(history, '查看日线').click()
    await history.getByRole('heading', { name: '000003.SZ' }).waitFor()
  }
  assert.deepEqual(failures, [])
  console.log('Synthetic browser flows passed. Archive fixture:', !!fixture)
} finally {
  await browser?.close()
  runner.stdin.end()
  lines.close()
}

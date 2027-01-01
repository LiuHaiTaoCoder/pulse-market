import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { verifyBroker } from './broker-flow.mjs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { verifyFavorites, verifyAlertHistory } from './watch-flows.mjs'
import { verifyDemoNews, verifyFunds, verifyLiveNews } from './p2-flows.mjs'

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
  async function shot(page, filename, frozen = false) {
    await page.evaluate(() => document.fonts.ready.then(() => true))
    if (frozen) await page.clock.runFor(35)
    else await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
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
  await desk.locator('.alert-link').click()
  await desk.locator('.monitor-simple').waitFor()
  assert.ok(await desk.getByLabel('仅看触发').isChecked())
  assert.ok((await desk.locator('.monitor-reasons p').count()) > 0)
  await shot(desk, 'alerts')
  await click('看盘首页')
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
  const reportText = await readFile(await file.path(), 'utf8')
  assert.match(reportText, /上日候选按当前股票池和现有日线重新计算/)
  assert.match(reportText, /同分并列/)
  await desk.getByText(/上日候选按当前股票池和现有日线重新计算/).waitFor()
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
        ['基金观察', '.fund-watch'],
        ['历史回放', '.replay-grid'],
        ['因子监控', 'table'],
        ['盘后选股', '.validation'],
        ['每日复盘', '.pick'],
        ['快讯中心', '.full-news'],
      ]) {
        if (nav === '因子监控') await page.goto(url + '#factors')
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
  // Freeze time so a slow poll cannot conceal the exact expiry boundary.
  const timed = await setup(1180, 820)
  const moment = new Date('2026-02-10T10:00:00+08:00')
  await timed.clock.install({ time: new Date(moment.valueOf() - 1000) })
  await timed.clock.pauseAt(moment)
  const liveRow = (code, name, clock) => ({
    code,
    name,
    sector: 'synthetic',
    bars: [{ date: '2026-02-09', ...candle, close: 19 }],
    quote: { ...candle, time: mockDay + ' ' + clock, prevClose: 20 },
  })
  const a = liveRow('SIM-A', '合成甲', '10:00:00')
  const b = liveRow('SIM-B', '合成乙', '09:57:01')
  let snapshot = [a, b]
  let polls = 0
  await timed.route('**/api/v1/markets', (route) => {
    polls++
    return route.fulfill({
      json: { code: 0, requestId: 'e'.repeat(32), data: { mode: 'live', news: [], stocks: snapshot } },
    })
  })
  await timed.goto(url)
  const watch = timed.locator('.hub-rows .home-row')
  await watch.nth(1).waitFor()
  await timed.clock.fastForward(1000)
  assert.equal(await timed.locator('.close-stamp').count(), 0)
  await timed.clock.fastForward(10)
  await watch.nth(1).getByText('2026-02-09 收盘').waitFor()
  assert.equal(polls, 1)
  assert.equal(await watch.nth(1).locator(':scope > b').nth(1).textContent(), '—')
  await timed.setViewportSize({ width: 390, height: 840 })
  assert.ok(await watch.nth(1).locator('.close-stamp').isVisible())
  await shot(timed, 'partial-mobile', true)
  await timed.locator('.alert-link').click()
  await timed.locator('.monitor-simple').waitFor()
  assert.equal(await timed.locator('.monitor-simple tbody tr').count(), 1)
  assert.equal(await timed.getByLabel('仅看触发').isChecked(), true)
  await timed.getByText(/比昨日收盘上涨 5.00%/).waitFor()
  await timed.getByLabel('仅看触发').uncheck()
  await timed.getByText(/仅有 2026-02-09 的收盘数据/).waitFor()
  await shot(timed, 'monitor-mobile', true)
  await timed.setViewportSize({ width: 1280, height: 850 })
  await button(timed, '个股研究').click()
  await timed.getByLabel('选择股票').selectOption('SIM-B')
  await timed.locator('.study-questions summary').first().click()
  await timed.getByText(/缺少上一日收盘价/).waitFor()
  await button(timed, '模拟投资').click()
  const choice = timed.getByLabel('选择模拟股票')
  const submit = button(timed, '确认模拟买入')
  const liveB = liveRow('SIM-B', '合成乙', '10:00:01')
  snapshot = [a, liveB]
  await button(timed, '刷新行情').click()
  await timed.locator('button[type=submit]:enabled').waitFor()
  assert.equal(await choice.inputValue(), 'SIM-B')
  await timed.locator('[name=reason]').fill('仅观察合成乙')
  snapshot = [a]
  await button(timed, '刷新行情').click()
  await timed.getByText(/SIM-B 暂时没有数据，模拟订单已暂停/).waitFor()
  assert.equal(await choice.inputValue(), 'SIM-B')
  assert.ok(await submit.isDisabled())
  assert.equal(await timed.locator('.paper-log article').count(), 0)
  await shot(timed, 'missing-order', true)
  snapshot = [liveB, a]
  await button(timed, '刷新行情').click()
  await timed.locator('button[type=submit]:enabled').waitFor()
  assert.equal(await choice.inputValue(), 'SIM-B')
  assert.equal(await timed.locator('[name=reason]').inputValue(), '仅观察合成乙')
  await button(timed, '个股研究').click()
  await timed.getByRole('heading', { name: '合成乙' }).waitFor()
  snapshot = [a]
  await button(timed, '刷新行情').click()
  await timed.locator('.missing-stock').waitFor()
  assert.equal(await timed.getByRole('heading', { name: '合成甲' }).count(), 0)
  await timed.getByLabel('选择股票').selectOption('SIM-A')
  await timed.getByRole('heading', { name: '合成甲' }).waitFor()
  await timed.clock.setSystemTime(new Date(moment.valueOf() + 181000))
  await timed.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await timed.locator('.mode').getByText('历史日线').waitFor()
  await button(timed, '模拟投资').click()
  assert.ok(await submit.isDisabled())
  // Prepare two holdings, then remove the intended sell target from a partial response.
  const dayTwo = new Date('2026-02-11T10:00:00+08:00')
  await timed.clock.setSystemTime(dayTwo)
  const pairForDay = (day) => [a, b].map((s) => ({ ...s, quote: { ...s.quote, time: day + ' 10:00:00' } }))
  snapshot = pairForDay('2026-02-11')
  await button(timed, '刷新行情').click()
  await timed.locator('button[type=submit]:enabled').waitFor()
  for (const code of ['SIM-A', 'SIM-B']) {
    await choice.selectOption(code)
    for (const [name, value] of Object.entries({
      reason: '练习' + code,
      invalid: '模拟条件',
      days: '3',
      risk: '20',
    })) {
      await timed.locator('[name="' + name + '"]').fill(value)
    }
    await submit.click()
    await timed
      .locator('.paper-log')
      .getByText('练习' + code, { exact: false })
      .waitFor()
  }
  await timed.clock.setSystemTime(new Date('2026-02-12T10:00:00+08:00'))
  snapshot = pairForDay('2026-02-12')
  await button(timed, '刷新行情').click()
  await button(timed.locator('.paper-form .study-tabs'), '模拟卖出').click()
  await timed.getByText(/可卖 100 股/).waitFor()
  const sell = button(timed, '确认模拟卖出')
  assert.ok(await sell.isEnabled())
  snapshot = snapshot.slice(0, 1)
  await button(timed, '刷新行情').click()
  await timed.getByText(/SIM-B 暂时没有数据，模拟订单已暂停/).waitFor()
  assert.equal(await choice.inputValue(), 'SIM-B')
  assert.ok(await sell.isDisabled())
  assert.equal(await timed.locator('.paper-log article').count(), 2)
  await choice.selectOption('SIM-A')
  assert.ok(await sell.isEnabled())
  await sell.click()
  await timed
    .locator('.paper-message')
    .getByText(/卖出 合成甲/)
    .waitFor()
  await timed.context().close()
  // Two independent buys in one symbol, priced only from synthetic snapshots.
  const plans = await setup(1440, 1000)
  await plans.clock.setFixedTime(new Date('2026-02-10T10:00:00+08:00'))
  let practice = liveRow('SIM-P', '模拟晨光', '10:00:00')
  await plans.route('**/api/v1/markets', (route) =>
    route.fulfill({
      json: { code: 0, requestId: 'f'.repeat(32), data: { mode: 'live', news: [], stocks: [practice] } },
    }),
  )
  await plans.goto(url + '#paper')
  const orders = plans.locator('.paper-form')
  const lots = plans.locator('.plan-item')
  const board = plans.locator('.holding-plans')
  const planTitle = board.getByRole('heading', { name: /模拟持仓计划提醒/ })
  const planNotice = plans.locator('.plan-notice')
  const example = board.locator('.plan-example')
  const exampleButton = button(board, '查看提醒示例')
  await planTitle.waitFor()
  await board.getByText(/暂无持仓计划/).waitFor()
  const beforePreview = await plans.locator('.account').textContent()
  const assertPreviewIsolated = async () => {
    assert.equal(await plans.locator('.account').textContent(), beforePreview)
    assert.equal(await plans.locator('.paper-log article').count(), 0)
    assert.ok(
      await plans.evaluate(() =>
        ['live', 'demo'].every((mode) => localStorage.getItem('pulse.paper.v1.' + mode) === null),
      ),
    )
  }
  await exampleButton.press('Enter')
  await example.getByText('今天到期').waitFor()
  await example.getByText('超出预算 10.00 元').waitFor()
  await assertPreviewIsolated()
  await plans.evaluate(() => window.scrollTo(0, 0))
  await shot(plans, 'plan-example')
  await plans.setViewportSize({ width: 320, height: 860 })
  await board.evaluate((el) => el.scrollIntoView())
  await shot(plans, 'plan-example-320')
  await button(example, '刚买入').click()
  await example.getByText('还有 1 天到期').waitFor()
  await button(example, '报价缺失').click()
  await example.getByText('浮动盈亏暂不可算').waitFor()
  assert.equal(await example.getByText('超出预算 10.00 元').count(), 0)
  await button(example, '到期并超预算').click()
  await example.getByText('超出预算 10.00 元').waitFor()
  await button(board, '收起提醒示例').click()
  await example.waitFor({ state: 'hidden' })
  await plans.setViewportSize({ width: 1440, height: 1000 })
  await assertPreviewIsolated()
  await button(board, '填写买入计划').click()
  assert.equal(await orders.locator('[name=reason]').evaluate((el) => el === document.activeElement), true)
  await assertPreviewIsolated()
  const quantity = orders.getByLabel('数量（股）')
  const buyLot = async (shares, reason, days, risk) => {
    await quantity.fill(String(shares))
    for (const [field, value] of Object.entries({
      reason,
      invalid: '如果走势不再延续，重新观察',
      days,
      risk,
    })) {
      await orders.locator('[name="' + field + '"]').fill(String(value))
    }
    await button(orders, '确认模拟买入').click()
    await plans.locator('.paper-log').getByText(new RegExp(reason)).waitFor()
  }
  await buyLot(300, '观察前一天的上涨能否延续', 1, 20)
  await buyLot(100, '单独跟踪第二笔买入', 3, 40)
  assert.equal(await lots.count(), 2)
  await button(plans, '看盘首页').click()
  await planNotice.getByText('2 笔计划观察中').waitFor()
  assert.equal(await planNotice.getByText(/需复盘/).count(), 0)
  await button(plans, '查看持仓计划').click()
  await lots.first().getByText('还有 1 天到期').waitFor()
  await plans.clock.setFixedTime(new Date('2026-02-11T10:00:00+08:00'))
  practice = { ...practice, quote: { ...practice.quote, time: '2026-02-11 10:00:00', close: 20.95 } }
  await button(plans, '刷新行情').click()
  await lots.first().getByText('今天到期').waitFor()
  await lots.first().getByText('已达亏损预算').waitFor()
  await board.getByText('1 笔需复盘').waitFor()
  await board.getByLabel('只看需复盘').check()
  assert.equal(await lots.count(), 1)
  await board.getByLabel('只看需复盘').uncheck()
  await button(plans, '看盘首页').click()
  await planNotice.getByText('1 笔需复盘').waitFor()
  await planNotice.getByText('到期 1 笔').waitFor()
  await planNotice.getByText('触及亏损预算 1 笔').waitFor()
  await button(plans, '查看持仓计划').click()
  await lots.nth(1).getByText('还有 2 天到期').waitFor()
  practice = { ...practice, quote: { ...practice.quote, close: 20.8 } }
  await button(plans, '刷新行情').click()
  await lots.first().getByText('超出预算 45.00 元').waitFor()
  await button(orders, '模拟卖出').click()
  await quantity.fill('100')
  await button(orders, '确认模拟卖出').click()
  await lots
    .first()
    .getByText(/剩余 200 \/ 300 股/)
    .waitFor()
  await lots.first().getByText('浮动盈亏 -43.33 元').waitFor()
  await lots.first().getByText('超出预算 23.33 元').waitFor()
  await lots
    .nth(1)
    .getByText(/剩余 100 \/ 100 股/)
    .waitFor()
  await plans.reload()
  await lots.first().getByText('超出预算 23.33 元').waitFor()
  await lots.first().locator('summary').press('Enter')
  await lots
    .first()
    .getByText(/观察前一天的上涨能否延续/)
    .waitFor()
  await lots
    .first()
    .getByText(/剩余成本 4203.33 元/)
    .waitFor()
  await lots.first().getByText('收起计划').waitFor()
  await plans.locator('#plan-title').click()
  await plans.evaluate(() => window.scrollTo(0, 0))
  await shot(plans, 'holding-plans')
  for (const width of [390, 320]) {
    await plans.setViewportSize({ width, height: 860 })
    await board.evaluate((el) => el.scrollIntoView())
    assert.ok(await board.locator('.plan-list').evaluate((el) => el.scrollHeight <= el.clientHeight + 1))
    await shot(plans, 'holding-plans-' + width)
  }
  await plans.setViewportSize({ width: 1280, height: 900 })
  await plans.clock.setFixedTime(new Date('2026-02-11T10:03:01+08:00'))
  await plans.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await lots.first().getByText('浮动盈亏暂不可算').waitFor()
  await lots.first().getByText('今天到期').waitFor()
  assert.equal(await board.getByText(/超出预算/).count(), 0)
  assert.equal(await plans.locator('.paper-log article').count(), 3)
  practice = { ...practice, quote: { ...practice.quote, time: '2026-02-11 10:03:01' } }
  await button(plans, '刷新行情').click()
  await lots.first().getByText('超出预算 23.33 元').waitFor()
  await button(orders, '模拟卖出').click()
  await quantity.fill('300')
  await button(orders, '确认模拟卖出').click()
  await board.getByText(/暂无持仓计划/).waitFor()
  await planTitle.waitFor()
  await exampleButton.waitFor()
  assert.equal(await lots.count(), 0)
  assert.equal(await plans.locator('.paper-log article').count(), 4)
  await button(plans, '看盘首页').click()
  await plans.locator('.hub-list').waitFor()
  assert.equal(await plans.locator('.plan-notice').count(), 0)
  await plans.context().close()
  // Memory-only exercises must survive navigation and use simulated time on failures.
  const session = await setup(1150, 880)
  await session.clock.setFixedTime(new Date('2031-06-02T10:00:00+08:00'))
  await session.addInitScript(() => {
    Storage.prototype.getItem = () => {
      throw new DOMException('disabled', 'SecurityError')
    }
    Storage.prototype.setItem = () => {
      throw new DOMException('disabled', 'SecurityError')
    }
  })
  await session.goto(url + '#paper')
  await session.getByText(/浏览器未允许保存本地记录/).waitFor()
  for (const [field, value] of Object.entries({
    reason: '练习临时账本',
    invalid: '模拟量能变化',
    days: '2',
    risk: '1',
  })) {
    await session.locator('[name="' + field + '"]').fill(value)
  }
  await button(session, '确认模拟买入').click()
  const memoryLot = session.locator('.plan-item')
  await memoryLot.getByText('超出预算 4.00 元').waitFor()
  await button(session, '看盘首页').click()
  await button(session, '查看持仓计划').click()
  await memoryLot.getByText('还有 2 天到期').waitFor()
  await session.route('**/api/v1/markets', (route) =>
    route.fulfill({
      json: { code: 50001, requestId: 'a'.repeat(32), data: null },
    }),
  )
  await session.locator('.icon.refresh').click()
  await memoryLot.getByText('浮动盈亏暂不可算').waitFor()
  await memoryLot.getByText('还有 2 天到期').waitFor()
  await session.locator('.holding-plans').getByLabel('只看需复盘').check()
  await session.getByText(/暂时没有已确认的提醒/).waitFor()
  assert.equal(await session.locator('.paper-log article').count(), 1)
  await session.context().close()
  const training = await setup(1440, 1000)
  await training.goto(url + '#picks')
  await training.getByText('已保存 1 份原始名单').waitFor()
  await button(training, '查看选股验证').click()
  const datePicker = training.getByLabel('名单收盘日')
  const originalDate = await datePicker.inputValue()
  const names = training.locator('.daily-list tbody tr td:first-child')
  const originals = await names.allTextContents()
  assert.equal(originals.length, 3)
  await training.getByText('等待下一个收盘日').waitFor()
  await button(training, '下一模拟日').click()
  await training.getByText('已保存 2 份').waitFor()
  await training.getByText(/已核对 3 只，另有 0 只待核对/).waitFor()
  assert.equal(await datePicker.inputValue(), originalDate)
  assert.deepEqual(await names.allTextContents(), originals)
  await shot(training, 'daily-report')
  const downloaded = training.waitForEvent('download')
  await button(training, '导出验证报告').click()
  const report = await downloaded
  assert.equal(report.suggestedFilename(), 'pulse-verification-' + originalDate + '.txt')
  const content = await readFile(await report.path(), 'utf8')
  for (const line of [...originals, '模拟行情', '同期原股票池平均涨跌', '可比 16 / 16 只']) {
    assert.ok(content.includes(line), 'Missing verification field ' + line)
  }
  await button(training, '查看原股票池（16 只）').click()
  assert.equal(await names.count(), 16)
  await training.reload()
  await training.getByText(/已核对 3 只，另有 0 只待核对/).waitFor()
  assert.deepEqual(await names.allTextContents(), originals)
  await button(training, '每日复盘').click()
  await button(training, '查看选股验证').click()
  for (const width of [390, 320]) {
    await training.setViewportSize({ width, height: 860 })
    await shot(training, 'daily-mobile-' + width)
  }
  await button(training, '最新名单').click()
  await training.getByText('等待下一个收盘日').waitFor()
  assert.notEqual(await datePicker.inputValue(), originalDate)
  await button(training, '暂停自动记录').click()
  await button(training, '开启自动记录').waitFor()
  await button(training, '下一模拟日').click()
  await training.waitForFunction(() => localStorage.getItem('pulse.sim-day') === '2')
  await training.reload()
  await training.getByText('已保存 2 份').waitFor()
  await button(training, '开启自动记录').click()
  await training.getByText('已保存 3 份').waitFor()
  const peer = await training.context().newPage()
  peer.setDefaultTimeout(9000)
  await peer.goto(url + '#tracking')
  await peer.getByText('已保存 3 份').waitFor()
  await button(peer, '暂停自动记录').click()
  await button(training, '开启自动记录').waitFor()
  await peer.close()
  await training.context().close()

  const corrupt = await setup(1100, 800)
  await corrupt.addInitScript(() => localStorage.setItem('pulse.daily.v1.demo', 'broken'))
  await corrupt.goto(url + '#tracking')
  await corrupt.getByText(/本地验证记录格式异常/).waitFor()
  assert.equal(await corrupt.evaluate(() => localStorage.getItem('pulse.daily.v1.demo')), 'broken')
  await corrupt.context().close()

  const full = await setup(1100, 800)
  await full.goto(url + '#tracking')
  await full.getByText('已保存 1 份').waitFor()
  const before = await full.evaluate(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'pulse.daily.v1.demo') throw new DOMException('full', 'QuotaExceededError')
      original.call(this, key, value)
    }
    return localStorage.getItem('pulse.daily.v1.demo')
  })
  await button(full, '下一模拟日').click()
  await full.getByText(/保存失败，请检查浏览器存储空间/).waitFor()
  assert.equal(await full.evaluate(() => localStorage.getItem('pulse.daily.v1.demo')), before)
  await full.reload()
  await full.getByText('已保存 2 份').waitFor()
  await full.context().close()

  const optIn = await setup(1320, 900)
  await optIn.clock.setFixedTime(new Date('2026-02-10T15:15:00+08:00'))
  const generated = Array.from({ length: 20 }, (_, i) => ({
    ...candle,
    date: new Date(Date.UTC(2026, 1, 10 - (19 - i))).toISOString().slice(0, 10),
  }))
  const data = {
    mode: 'live',
    stocks: ['A', 'B', 'C', 'D'].map((code) => ({ ...fake, name: '样本' + code, code, bars: generated })),
    news: [],
  }
  await optIn.route('**/api/v1/markets', (route) =>
    route.fulfill({ json: { code: 0, requestId: 'e'.repeat(32), data } }),
  )
  await optIn.goto(url + '#tracking')
  await button(optIn, '开启自动记录').waitFor()
  assert.equal(await optIn.evaluate(() => localStorage.getItem('pulse.daily.v1.live')), null)
  await button(optIn, '开启自动记录').click()
  await optIn.getByText('已保存 1 份').waitFor()
  assert.equal(await optIn.evaluate(() => localStorage.getItem('pulse.daily.v1.demo')), null)
  await optIn.clock.setFixedTime(new Date('2026-02-11T15:15:00+08:00'))
  data.stocks = data.stocks
    .filter((s) => s.code !== 'B')
    .map((s) => ({
      ...s,
      bars: [...s.bars, { ...candle, date: '2026-02-11', close: 22 }],
    }))
  await button(optIn, '刷新行情').click()
  await optIn.getByText(/已核对 2 只，另有 1 只待核对/).waitFor()
  await optIn.getByText('等待原池数据齐全').waitFor()
  await optIn.locator('.daily-list tr').filter({ hasText: '样本B' }).getByText('待核对').waitFor()
  data.stocks = [{ ...fake, code: 'E', bars: generated }]
  data.warnings = ['history_offline']
  await button(optIn, '刷新行情').click()
  await optIn.getByText('数据连接异常，暂时停止保存和核对。').waitFor()
  await optIn.getByText('已保存 2 份').waitFor()
  await optIn.getByText(/已核对 2 只，另有 1 只待核对/).waitFor()
  await optIn.context().close()
  await verifyBroker({ setup, url, button, shot })
  await verifyLiveNews({ setup, url, stock: a, button })
  await verifyDemoNews({ setup, url, button, shot })
  await verifyFunds({ setup, url, button, shot })
  const local = await setup(1200, 800)
  await local.context().setOffline(true)
  await local.goto(new URL('./dist/demo.html', import.meta.url).href)
  await local.getByText('模拟行情').waitFor()
  await button(local, '快讯中心').click()
  await button(local, '待核实').click()
  await local.locator('.flash').filter({ hasText: '否认减持传闻' }).click()
  await local.locator('.news-detail mark').first().waitFor()
  await local.keyboard.press('Escape')
  await button(local, '基金观察').click()
  await local.locator('.fund-chart').waitFor()
  await button(local, '盘后选股').click()
  await local.getByText('本地逻辑回归').waitFor()
  await button(local, '查看选股验证').click()
  await local.getByText('已保存 1 份').waitFor()
  await button(local, '下一模拟日').click()
  await local.getByText(/已核对 3 只，另有 0 只待核对/).waitFor()
  await button(local, '看盘首页').click()
  await button(local, '只读账户').click()
  await local.getByText('请通过本机服务查看账户').waitFor()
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
  await verifyFavorites({ setup, url, shot })
  await verifyAlertHistory({ setup, url, shot })
  assert.deepEqual(failures, [])
  console.log('Synthetic browser flows passed. Archive fixture:', !!fixture)
} finally {
  await browser?.close()
  runner.stdin.end()
  lines.close()
}

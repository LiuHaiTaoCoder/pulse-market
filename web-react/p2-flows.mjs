import assert from 'node:assert/strict'

export async function verifyDemoNews({ setup, url, button, shot }) {
  const page = await setup(1440, 940)
  await page.goto(url + '#news')
  const rows = page.locator('.flash')
  const detail = page.getByRole('dialog', { name: '快讯详情' })
  await button(page, '待核实').click()
  await rows.filter({ hasText: '否认减持传闻' }).press('Enter')
  await detail.locator('.news-evidence').waitFor()
  assert.match(await detail.locator('.news-evidence').textContent(), /否定用词/)
  const marked = (await detail.locator('mark').allTextContents()).join('')
  for (const word of ['否认', '减持', '传闻']) assert.ok(marked.includes(word), word)
  assert.match(await detail.locator('.news-source').textContent(), /模拟快讯/)
  await shot(page, 'news-detail')
  await page.setViewportSize({ width: 320, height: 780 })
  await shot(page, 'news-detail-mobile')
  assert.ok(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.keyboard.press('Escape')
  await rows.filter({ hasText: '营收增长，利润下滑' }).click()
  await detail.locator('.news-evidence').waitFor()
  assert.match(await detail.locator('.news-evidence').textContent(), /同时有正面和负面/)
  const conflict = (await detail.locator('mark').allTextContents()).join('')
  assert.match(conflict, /增长/)
  assert.match(conflict, /下滑/)
  await page.keyboard.press('Escape')
  for (const filter of ['利好', '利空', '中性']) {
    await button(page, filter).click()
    assert.equal(await rows.filter({ hasText: /否认减持传闻|营收增长，利润下滑/ }).count(), 0)
  }
  await page.context().close()
}

export async function verifyLiveNews({ setup, url, stock, button }) {
  const page = await setup(1280, 820)
  const day = stock.quote.time.slice(0, 10)
  const title = '合成企业宣布中标'
  const news = [{ id: 'same', source: '快讯甲', title, time: day + ' 09:59:40' }]
  await page.clock.setFixedTime(new Date(day + 'T10:00:00+08:00'))
  await page.route('**/api/v1/markets', (route) =>
    route.fulfill({
      json: { code: 0, requestId: 'b'.repeat(32), data: { mode: 'live', stocks: [stock], news } },
    }),
  )
  await page.goto(url + '#news')
  const row = page.locator('.flash').filter({ hasText: title })
  await row.getByText('普通').waitFor()
  assert.equal(await button(page, '基金观察').count(), 0)

  // A second publisher uses the same ID and an earlier publication time, but arrives later.
  await page.clock.setFixedTime(new Date(day + 'T10:00:30+08:00'))
  news.push({ id: 'same', source: '快讯乙', title: title + '。', time: day + ' 09:59:10', important: true })
  await button(page, '刷新行情').click()
  await row.getByText('重要').waitFor()
  assert.equal(await row.count(), 1)
  await page.getByPlaceholder('搜索快讯内容').fill('快讯乙')
  await row.click()
  const sources = page.locator('.news-detail .news-source')
  await sources.nth(1).waitFor()
  assert.equal(await sources.count(), 2)
  for (const [name, published, received] of [
    ['快讯甲', '09:59:40', '10:00:00'],
    ['快讯乙', '09:59:10', '10:00:30'],
  ]) {
    const source = sources.filter({ hasText: name })
    assert.equal(await source.locator('time.published').textContent(), day + ' ' + published)
    assert.equal(await source.locator('time.received').textContent(), day + ' ' + received)
    assert.equal((await source.textContent()).includes('来源标为重要'), name === '快讯乙')
  }
  await page.keyboard.press('Escape')
  await page.goto(url + '#funds')
  await page.getByText('基金观察仅在模拟行情中开放').waitFor()
  assert.equal(await page.locator('.fund-watch').count(), 0)
  await button(page, '返回首页').click()
  await page.locator('.hub-list').waitFor()
  await page.context().close()
}

export async function verifyFunds({ setup, url, button, shot }) {
  const page = await setup(1440, 960)
  await page.goto(url)
  await button(page, '基金观察').click()
  const panel = page.locator('.fund-watch')
  const chart = panel.getByRole('img')
  const rows = panel.getByRole('table', { name: '净值明细' }).locator('tbody tr')
  const latest = rows.first()
  const cutoff = panel.getByLabel('截至日期')
  const compare = panel.getByLabel('对比股票')
  const summary = panel.locator('.fund-summary strong')
  const unavailable = panel.locator('.fund-unavailable')
  async function checkAxis() {
    const labels = chart.locator('.fund-plot > span > span')
    await labels.first().waitFor()
    assert.ok(
      await labels.evaluateAll((ticks) =>
        ticks.every((el) => {
          const { height, left } = el.getBoundingClientRect()
          return height <= parseFloat(getComputedStyle(el).lineHeight) + 1 && left >= 0
        }),
      ),
      'Each percentage tick must fit on one line within the viewport',
    )
  }
  await chart.waitFor()
  await checkAxis()
  assert.match(await latest.textContent(), /2026-12-25/)
  assert.equal(await rows.count(), 21)
  const initial = await summary.allTextContents()
  assert.equal(initial.length, 2)
  // Check both lines against the same start and end dates in the visible price table.
  for (const [index, column] of [
    [0, 0],
    [1, 2],
  ]) {
    const start = Number(await rows.last().getByRole('cell').nth(column).textContent())
    const end = Number(await latest.getByRole('cell').nth(column).textContent())
    assert.match(initial[index], /%$/)
    assert.ok(Math.abs(parseFloat(initial[index]) - 100 * (end / start - 1)) <= 0.005)
  }
  await shot(page, 'funds')
  await compare.selectOption((await compare.inputValue()) === 'SIM002' ? 'SIM003' : 'SIM002')
  assert.equal(await summary.first().textContent(), initial[0])
  assert.notEqual(await summary.last().textContent(), initial[1])
  await button(panel, '近 5 日').click()
  assert.equal(await button(panel, '近 5 日').getAttribute('aria-pressed'), 'true')
  assert.equal(await rows.count(), 6)
  for (const [name, status] of [
    ['远帆成长', '待公布'],
    ['溪谷稳健', '净值缺失'],
  ]) {
    await button(panel, name).click()
    await button(panel, name).getByText('日涨跌 —').waitFor()
    await unavailable.filter({ hasText: '暂不比较' }).waitFor()
    assert.match(await unavailable.textContent(), /2026-12-25/)
    assert.equal(await chart.count(), 0)
    await latest.getByText(status).waitFor()
    assert.equal(await latest.getByRole('cell').nth(1).textContent(), '—')
    if (name === '远帆成长') {
      await cutoff.selectOption('2026-12-24')
      await chart.waitFor()
      assert.match(await latest.textContent(), /2026-12-24/)
      await cutoff.selectOption('')
    }
  }
  await page.setViewportSize({ width: 320, height: 780 })
  await shot(page, 'funds-missing-mobile')
  await button(panel, '下一模拟日').click()
  await latest.getByText('2026-12-28').waitFor()
  assert.equal(await latest.getByRole('cell').nth(1).textContent(), '—')
  assert.match(await rows.nth(1).textContent(), /净值缺失/)
  await chart.waitFor()
  await checkAxis()
  assert.equal((await chart.locator('path:not(.fund-stock-line)').getAttribute('d')).split('M').length, 3)
  assert.equal(await chart.locator('.fund-point').count(), 1)
  await shot(page, 'funds-mobile')
  await page.context().close()
}

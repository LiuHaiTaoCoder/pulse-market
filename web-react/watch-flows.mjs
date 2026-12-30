import assert from 'node:assert/strict'

const day = '2026-02-10'
const button = (page, name) => page.getByRole('button', { name, exact: true })

function ticker(code, name, time, close = 21) {
  const bar = { open: close, high: close, low: close, close, volume: 1000 }
  return {
    code,
    name,
    sector: 'synthetic',
    bars: [{ ...bar, date: '2026-02-09' }],
    quote: { ...bar, prevClose: 20, time: day + ' ' + time },
  }
}
function mockMarket(page, getStocks) {
  return page.route('**/api/v1/markets', (route) =>
    route.fulfill({
      json: { code: 0, requestId: 'a'.repeat(32), data: { mode: 'live', stocks: getStocks(), news: [] } },
    }),
  )
}

export async function verifyFavorites({ setup, url, shot }) {
  const page = await setup(1440, 940)
  await page.goto(url)
  const rows = page.locator('.hub-rows .home-row')
  const stars = rows.locator('.row-stock .mini')
  const manage = button(page, '管理收藏')
  const dialog = page.getByRole('dialog', { name: '收藏与分组' })
  const filter = page.getByLabel('按收藏分组筛选')
  const local = dialog.getByLabel('在本机保存收藏和分组')
  const group = '复盘练习'
  const firstCode = await rows.first().locator('.row-title small').first().textContent()
  await stars.first().click()
  assert.equal(await page.evaluate(() => localStorage.getItem('pulse.favorites.v1.demo')), null)
  await page.reload()
  await rows.first().waitFor()
  assert.equal(await rows.locator('.mini.star').count(), 0)
  await stars.first().click()
  await stars.nth(1).click()
  const scope = await page.locator('.alert-link').textContent()
  await manage.click()
  await local.click()
  await page.getByText('已保存到本机', { exact: true }).waitFor({ state: 'attached' })
  assert.ok(await local.isChecked())
  await dialog.getByLabel('新分组名称').fill(group)
  await button(dialog, '新建分组').click()
  await dialog.locator('.favorites-members input[type=checkbox]').first().click()
  await dialog.locator('.favorites-members input:checked').waitFor()
  await shot(page, 'favorites')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 860 })
    await shot(page, 'favorites-mobile-' + width)
  }
  await page.keyboard.press('Escape')
  await filter.selectOption({ label: group })
  assert.equal(await rows.count(), 1)
  const chosen = await rows.first().locator('.row-title small').first().textContent()
  assert.equal(await page.locator('.alert-link').textContent(), scope)
  await shot(page, 'filtered-favorites')
  await page.reload()
  await filter.selectOption({ label: group })
  assert.equal(await rows.count(), 1)
  assert.equal(await rows.first().locator('.row-title small').first().textContent(), chosen)
  await page.setViewportSize({ width: 1280, height: 850 })
  await manage.click()
  assert.ok(await local.isChecked())
  await dialog.getByLabel('编辑分组').selectOption({ label: group })
  await button(dialog, '重命名').click()
  await dialog.getByLabel('分组名称', { exact: true }).fill('下次复盘')
  await button(dialog, '保存名称').click()
  await dialog.getByLabel('分组名称', { exact: true }).waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await filter.selectOption({ label: '下次复盘' })
  assert.equal(await rows.count(), 1)
  // Use the same isolated origin and a matching code to prove mode isolation.
  await mockMarket(page, () => [ticker(firstCode, '合成丙', '10:00:00')])
  await page.reload()
  await rows.first().waitFor()
  assert.equal(await rows.locator('.mini.star').count(), 0)
  assert.equal(await page.evaluate(() => localStorage.getItem('pulse.favorites.v1.live')), null)
  await page.unroute('**/api/v1/markets')
  await page.reload()
  await manage.click()
  await dialog.getByLabel('编辑分组').selectOption({ label: '下次复盘' })
  await button(dialog, '删除分组').click()
  await button(dialog, '确认删除分组').click()
  await dialog.getByLabel('编辑分组').waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await page.reload()
  await rows.first().waitFor()
  assert.equal(await rows.locator('.mini.star').count(), 2)
  await manage.click()
  await local.click()
  await button(dialog, '确认停止保存').click()
  await page.getByText('仅本页有效', { exact: true }).waitFor({ state: 'attached' })
  await page.reload()
  await rows.first().waitFor()
  assert.equal(await rows.locator('.mini.star').count(), 0)
  await page.evaluate(() => localStorage.setItem('pulse.favorites.v1.demo', 'invalid'))
  await page.reload()
  await page
    .getByText(/本机收藏记录格式异常/)
    .first()
    .waitFor()
  assert.equal(await page.evaluate(() => localStorage.getItem('pulse.favorites.v1.demo')), 'invalid')
  await manage.click()
  await button(dialog, '清空收藏').click()
  await button(dialog, '确认清空').click()
  await page.waitForFunction(() => localStorage.getItem('pulse.favorites.v1.demo') === null)
  await page.keyboard.press('Escape')
  await stars.first().click()
  await manage.click()
  await local.click()
  await page.getByText('已保存到本机', { exact: true }).waitFor({ state: 'attached' })
  await page.keyboard.press('Escape')
  const other = await page.context().newPage()
  other.setDefaultTimeout(9000)
  await other.goto(url)
  await other.locator('.hub-rows .mini.star').waitFor()
  await other.evaluate(() => localStorage.removeItem('pulse.favorites.v1.demo'))
  await page.getByText(/本机收藏已清空/).waitFor()
  assert.equal(await rows.locator('.mini.star').count(), 0)
  await page.context().close()

  const limited = await setup(390, 860)
  await limited.addInitScript(() => {
    const get = Storage.prototype.getItem
    Storage.prototype.getItem = function (key) {
      if (key.startsWith('pulse.favorites.')) throw new DOMException('Disabled', 'SecurityError')
      return get.call(this, key)
    }
  })
  await limited.goto(url)
  await limited.getByText(/本机存储不可用/).waitFor()
  await limited.locator('.row-stock .mini').first().click()
  assert.equal(await limited.locator('.row-stock .mini.star').count(), 1)
  await limited.context().close()
}

export async function verifyAlertHistory({ setup, url, shot }) {
  const page = await setup(1400, 930)
  const clock = (time) => page.clock.setFixedTime(new Date(day + 'T' + time + '+08:00'))
  const pair = (time, price = 21) => [ticker('SIM-A', '合成甲', time, price), ticker('SIM-B', '合成乙', time)]
  let stocks = pair('10:00:00')
  await clock('10:00:00')
  await mockMarket(page, () => stocks)
  const refresh = async (time, values) => {
    await clock(time)
    stocks = values
    await button(page, '刷新行情').click()
    await page.locator('button.refresh:enabled').waitFor()
  }
  const header = page.locator('.alert-link')
  const panel = page.locator('.alert-history')
  const rise = panel.locator('[data-condition="rise"]')
  const rows = page.locator('.monitor-simple tbody tr')
  const open = async () => {
    await panel.locator('summary').first().click()
    await panel.getByLabel('选择提醒股票').selectOption('SIM-A')
  }
  await page.goto(url)
  await header.getByText(/全池 2 只触发提醒/).waitFor()
  await header.click()
  await open()
  await rise
    .getByText(/首次触发/)
    .first()
    .waitFor()
  assert.match(await rise.textContent(), /10:00:00/)
  await refresh('10:00:20', pair('10:00:20'))
  await rise
    .getByText(/仍在触发/)
    .first()
    .waitFor()
  assert.match(await rise.textContent(), /10:00:00/)
  await button(panel, '静音 SIM-A 涨跌幅').click()
  assert.equal(await rows.count(), 1)
  assert.match(await rows.first().textContent(), /SIM-B/)
  await button(page, '看盘首页').click()
  await header.getByText(/全池 1 只触发提醒/).waitFor()
  const row = page.locator('.home-row').filter({ hasText: '合成甲' })
  await row
    .locator('.watch-note')
    .getByText(/已静音/)
    .waitFor()
  await row.locator('.row-title').click()
  await page.locator('.checkup').waitFor()
  assert.equal(await page.locator('.study-notice').count(), 0)
  await button(page, '看盘首页').click()
  await header.click()
  await open()
  await button(panel, '取消静音 SIM-A 涨跌幅').click()
  assert.equal(await rows.count(), 2)
  await button(panel, '静音 SIM-A 全部条件').click()
  assert.equal(await rows.count(), 1)
  await button(panel, '取消静音 SIM-A 全部条件').click()
  assert.equal(await rows.count(), 2)
  await refresh('10:00:40', pair('10:00:40').slice(1))
  await rise
    .getByText(/状态未知/)
    .first()
    .waitFor()
  assert.doesNotMatch(await rise.textContent(), /已恢复/)
  await refresh('10:01:00', pair('10:01:00', 20))
  await rise
    .getByText(/已恢复/)
    .first()
    .waitFor()
  assert.match(await rise.textContent(), /10:01:00/)
  await refresh('10:01:20', pair('10:01:20'))
  await rise
    .getByText(/首次触发/)
    .first()
    .waitFor()
  assert.match(await rise.textContent(), /10:01:20/)
  await shot(page, 'alert-history')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 860 })
    await shot(page, 'alert-history-' + width)
  }
  await page.setViewportSize({ width: 1400, height: 930 })
  await refresh('10:01:30', pair('10:01:00', 20))
  await rise
    .getByText(/状态未知/)
    .first()
    .waitFor()
  await refresh('10:02:00', pair('10:02:00'))
  await rows.nth(1).waitFor()
  await clock('10:05:01')
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await rise
    .getByText(/状态未知/)
    .first()
    .waitFor()
  await page.context().close()
}

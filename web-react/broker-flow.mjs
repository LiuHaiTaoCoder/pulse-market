import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export async function verifyBroker({ setup, url, button, shot }) {
  const demo = await setup(1320, 820)
  await demo.goto(url)
  await button(demo, '只读账户').click()
  await demo.getByText('合成演示').waitFor()
  await demo.locator('.broker-positions tbody tr').nth(2).waitFor()
  assert.equal(await demo.locator('.broker-positions tbody tr').count(), 3)
  await demo
    .locator('.broker-funds')
    .getByText(/72,800.00/)
    .waitFor()
  await shot(demo, 'broker-demo')
  await demo.setViewportSize({ width: 320, height: 840 })
  await shot(demo, 'broker-mobile')
  await button(demo, '返回首页').click()
  await button(demo, '只读账户').waitFor()
  await demo.route('**/api/v1/broker-status', (route) => route.fulfill({ json: frame({ mode: 'off' }) }))
  await button(demo, '只读账户').click()
  await demo.getByText('账户同步未开启').waitFor()
  await demo.context().close()

  function frame(data, code = 0) {
    return { code, message: 'local fixture', requestId: 'b'.repeat(32), data }
  }
  const locked = await setup(1140, 780)
  const stamp = new Date('2026-02-25T07:00:00Z')
  await locked.clock.install({ time: new Date(stamp.valueOf() - 2000) })
  await locked.clock.pauseAt(stamp)
  let outcome = frame({
    mode: 'emquant',
    asOf: stamp.toISOString(),
    nav: 12345.67,
    available: 12345.67,
    marketValue: 0,
    positions: [],
  })
  const ok = outcome
  let calls = 0
  const key = randomUUID()
  await locked.route('**/api/v1/broker-status', (route) =>
    route.fulfill({ json: frame({ mode: 'emquant' }) }),
  )
  await locked.route('**/api/v1/broker-snapshots', (route) => {
    const request = route.request()
    assert.equal(request.method(), 'GET')
    assert.equal(request.headers()['x-pulse-client'], 'dashboard')
    assert.ok(request.headers().authorization === 'Bearer ' + key)
    assert.ok(!request.url().includes(key))
    calls++
    return route.fulfill({ json: outcome })
  })
  await locked.goto(url + '#account')
  const field = locked.getByLabel('本机查看口令')
  const unlock = async () => {
    await field.fill(key)
    await button(locked, '解锁查看').click()
  }
  const funds = locked.locator('.broker-funds')
  await field.waitFor()
  assert.equal(calls, 0)
  await field.fill('short')
  await button(locked, '解锁查看').click()
  await locked.getByText(/无法解锁/).waitFor()
  assert.equal(calls, 0)
  assert.equal(await field.inputValue(), '')
  await unlock()
  await locked.getByText('本次同步没有持仓。').waitFor()
  await funds
    .getByText(/12,345.67/)
    .first()
    .waitFor()
  assert.ok(
    await locked.evaluate(
      (value) =>
        ![localStorage, sessionStorage].some((s) =>
          Object.values(s).some((v) => v.includes(value) || v.includes('12345.67')),
        ),
      key,
    ),
  )
  await locked.clock.fastForward(30001)
  await locked.getByText('本次同步没有持仓。').waitFor()
  assert.equal(calls, 2)
  outcome = frame({ ...ok.data, positions: [{ symbol: 'invalid' }] })
  await button(locked, '刷新账户').click()
  await locked.getByText(/账户数据校验失败/).waitFor()
  assert.equal(await funds.count(), 0)
  outcome = frame({ ...ok.data, asOf: new Date(stamp.valueOf() - 90000).toISOString() })
  await button(locked, '刷新账户').click()
  await locked.getByText(/同步数据已过期/).waitFor()
  assert.equal(await funds.count(), 0)
  outcome = frame(null, 50300)
  await button(locked, '刷新账户').click()
  await locked.getByText(/尚未收到资金和持仓/).waitFor()
  outcome = ok
  await button(locked, '刷新账户').click()
  await funds.waitFor()
  await button(locked, '隐藏并锁定').click()
  await field.waitFor()
  assert.equal(await funds.count(), 0)
  await unlock()
  await funds.waitFor()
  await locked.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await field.waitFor()
  assert.equal(await funds.count(), 0)
  const paused = calls
  await locked.clock.fastForward(60000)
  assert.equal(calls, paused)
  await locked.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  outcome = frame(null, 40100)
  await unlock()
  await locked.getByText(/无法解锁/).waitFor()
  assert.equal(await field.inputValue(), '')
  await locked.context().close()
}

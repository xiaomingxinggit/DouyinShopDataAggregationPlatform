// npm run test:web 使用独立 Chrome 配置。只模拟 CLI 连接和外部站点，保留实际 Web 页面、任务与报表读写。
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import react from '@vitejs/plugin-react'
import { createServer as createVite } from 'vite'
import { chromium } from '../../playwright-cli/node_modules/playwright-core/index.mjs'
import { withChrome } from '../compass/chrome.mjs'
import { labels } from '../compass/metrics.mjs'
import { origin } from '../compass/report.mjs'
import { shopIds, shopNames } from '../compass/shops.mjs'
import { runCompass } from '../compass/task.mjs'
import { compassApi } from './compass.mjs'
import { assertNoReportFiles, storedReports, testServerFs } from './storage.e2e.mjs'

const root = resolve(import.meta.dirname, '../..')
const temp = await mkdtemp(join(tmpdir(), 'compass-offline-'))
const keys = Object.keys(labels)
const scopes = ['全店', '自营', '合作']
const configured = new Set([0]) // 第一店已选齐，其余店最初仅选 16 项。
const original = 1
const accounts = shopNames.map(account_name => ({ account_name, account_id: shopIds[account_name], can_login: true }))
const choices = [accounts[2], accounts[0], accounts[1]]
const problems = []
const sessions = []
let current = original
let scenario = { auto: true }
let session, browser, vite, server, web

// 每次运行、店铺、销售类型和指标都使用不同的值，检查跨店串数和覆盖旧报表。
function metric(run, shop, type, i) {
  const n = run * 1000 + shop * 300 + type * 100 + i + 1
  if (i % 3 === 0) return { unit: 3, value: n, expected: (n / 100).toFixed(2) }
  if (i % 3 === 1) return { unit: 4, value: n / 10000, expected: (n / 100).toFixed(2) + '%' }
  return { unit: 5, value: n, expected: String(n) }
}

function fixtureHtml() {
  const days = Array.from({ length: 35 }, (_, i) =>
    new Date(Date.now() + 8 * 3600000 - (35 - i) * 86400000).toISOString().slice(0, 10))
  const tabs = list => list.map((name, i) =>
    '<button class="aurora-tabs-tab' + (i ? '' : ' aurora-tabs-tab-active') + '"><span>' + name + '</span></button>').join('')
  const groups = [keys.slice(0, 15), keys.slice(15, 23), keys.slice(23, 37), keys.slice(37)]
  const groupHtml = list => '<div><label><input type="checkbox">全选</label><div class="aurora-checkbox-group">' +
    list.map(key => '<label><input type="checkbox" value="' + key + '">' + labels[key] + '</label>').join('') + '</div></div>'
  return `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">
    <style>
      .ecom-dropdown-trigger { display: inline-block }
      .aurora-tabs-tab-active { font-weight: bold }
      .aurora-picker-cell { width: 32px; height: 28px; text-align: center; cursor: pointer }
    </style>
    <div id="compass-shop-header"><div class="ecom-dropdown-trigger">
      <button id="active"></button>
    </div></div>
    <button id="switcher" hidden>切换数据视角</button>
    <section id="picker" hidden><p>请选择店铺</p><div class="roleList-test"></div></section>
    <h2>经营概况</h2>
    <button id="configure">指标配置</button>
    <div class="cp-index-config-drawer" hidden>
      <p id="counter"></p>
      ${groups.map(groupHtml).join('')}
      <button id="cancel">取消</button><button id="save">确定</button>
    </div>
    <div id="scope">${tabs(scopes)}</div>
    <div id="date">${tabs(['实时', '近1天', '近7天', '近30天', '自定义'])}</div>
    <div class="aurora-picker-panel" hidden><table>${days.map((day, i) =>
      (i % 7 === 0 ? '<tr>' : '') + '<td class="aurora-picker-cell aurora-picker-cell-in-view" title="' + day +
      '"><div class="aurora-picker-cell-inner">' + Number(day.slice(-2)) + '</div></td>' +
      (i % 7 === 6 ? '</tr>' : '')).join('')}</table></div>
    <template id="notice">
      <div class="aurora-qc-modal-mask" style="position:fixed;inset:0;z-index:2000;background:rgba(17,17,17,.6);backdrop-filter:blur(4px)">
        <div class="aurora-qc-modal" role="dialog" aria-modal="true">
          <div class="aurora-qc-modal-container" style="width:420px;margin:15vh auto;background:white">
            <button class="aurora-qc-modal-close" aria-label="关闭">×</button>
            <h2><i class="aurora-qc-icon-warning"></i>低效计划清理通知</h2><button>去删除</button>
          </div>
        </div>
      </div>
    </template>
    <script>
      document.addEventListener('click', event => {
        if (event.target.closest('.aurora-qc-modal button')) throw new Error('不应点击清理通知按钮')
      }, true)
      function checkNoticeRemoved() {
        if (document.querySelector('.aurora-qc-modal-mask, .aurora-qc-modal')) throw new Error('清理通知遮罩仍在页面中')
      }
      const active = document.querySelector('#active'), picker = document.querySelector('#picker')
      const switcher = document.querySelector('#switcher')
      const panel = document.querySelector('.aurora-picker-panel')
      const sales = [...document.querySelectorAll('#scope button')]
      const dates = [...document.querySelectorAll('#date button')]
      const drawer = document.querySelector('.cp-index-config-drawer')
      const inputs = [...drawer.querySelectorAll('.aurora-checkbox-group input')]
      const configured = new Set(${JSON.stringify([...configured])})
      let start, range, store, selected, sequence = 0
      const request = url => fetch(url, { headers: { 'x-fixture-source': 'shop-ui' } }).then(r => r.json())
      function select(tabs, chosen) {
        for (const tab of tabs) tab.classList.toggle('aurora-tabs-tab-active', tab === chosen)
      }
      async function loadShop() {
        const { data } = await request('/ecomauth/loginv1/get_account_info?login_source=compass')
        // 首批三店每次切换后重新弹出通知，验证复用同一标签页也会清理。
        if (${sessions.length === 1}) document.body.append(document.querySelector('#notice').content.cloneNode(true))
        active.textContent = data.account_name
        store = ${JSON.stringify(shopNames)}.indexOf(data.account_name)
        selected = inputs.filter((input, i) => configured.has(store) || i % 3 === 0).map(input => input.value)
        drawer.hidden = true
        select(sales, sales[0])
        select(dates, dates[0])
        start = range = null
        panel.hidden = true
      }
      loadShop()
      active.parentElement.onmouseenter = async () => {
        checkNoticeRemoved()
        const { data } = await request('/ecomauth/loginv1/get_login_subject?login_source=compass&bus_type=1')
        const roles = picker.querySelector('.roleList-test')
        roles.replaceChildren()
        for (const shop of data.login_subject_list) {
          const btn = document.createElement('button')
          btn.textContent = shop.account_name
          btn.onclick = () => changeShop(${JSON.stringify(shopNames)}.indexOf(shop.account_name))
          roles.append(btn)
        }
        switcher.hidden = false
      }
      switcher.onclick = () => { switcher.hidden = true; picker.hidden = false }
      async function changeShop(id) {
        const { pause } = await request('/fixture/change/' + id)
        picker.hidden = true
        await loadShop()
        if (pause) {
          const placeholder = document.createElement('aside')
          placeholder.id = 'captcha_container'
          placeholder.textContent = '本地占位层'
          document.body.append(placeholder)
        }
      }
      function updateDrawer() {
        for (const group of drawer.querySelectorAll('.aurora-checkbox-group')) {
          const all = group.previousElementSibling.querySelector('input')
          const fields = [...group.querySelectorAll('input')]
          all.checked = fields.every(input => input.checked)
          all.indeterminate = !all.checked && fields.some(input => input.checked)
        }
        document.querySelector('#counter').textContent = '已选 ' + inputs.filter(input => input.checked).length + '/48'
      }
      document.querySelector('#configure').onclick = () => {
        checkNoticeRemoved()
        if (document.querySelector('#captcha_container')) throw new Error('暂停期间打开了指标配置')
        for (const input of inputs) input.checked = selected.includes(input.value)
        updateDrawer()
        drawer.hidden = false
      }
      drawer.onchange = event => {
        const group = event.target.parentElement.nextElementSibling
        if (group?.classList.contains('aurora-checkbox-group')) {
          for (const field of group.querySelectorAll('input')) field.checked = event.target.checked
        }
        updateDrawer()
      }
      document.querySelector('#cancel').onclick = () => { drawer.hidden = true }
      document.querySelector('#save').onclick = async () => {
        const values = inputs.filter(input => input.checked).map(input => input.value)
        await request('/fixture/config/' + store + '?keys=' + values.join(','))
        selected = values
        configured.add(store)
        drawer.hidden = true
      }
      async function refreshMetrics() {
        const type = sales.findIndex(tab => tab.classList.contains('aurora-tabs-tab-active'))
        const [from, to] = range
        // 先返回同一销售类型的其他日期，防止采集端把第一条响应当作所选日期。
        for (const [begin, end] of [['2000-01-01', '2000-01-01'], [from, to]]) {
          const query = new URLSearchParams({
            begin_date: begin.replaceAll('-', '/') + ' 00:00:00',
            end_date: end.replaceAll('-', '/') + ' 00:00:00',
            date_type: dates[1].classList.contains('aurora-tabs-tab-active') ? '20' : '999',
            activity_id: '', operate_type: type,
            index_selected: selected.join(','),
            fixture_request: 'fixture-private-' + (++sequence),
          })
          await request('/compass_api/shop/common/homepage/core_index_v3?' + query)
        }
      }
      for (const tab of sales) tab.onclick = event => {
        if (!event.isTrusted || tab.classList.contains('aurora-tabs-tab-active')) return
        select(sales, tab)
        if (range) refreshMetrics()
      }
      for (const tab of dates) tab.onclick = event => {
        if (!event.isTrusted) return
        select(dates, tab)
        panel.hidden = tab.textContent !== '自定义'
        start = range = null
        if (tab.textContent === '近1天') {
          const yesterday = ${JSON.stringify(days.at(-1))}
          range = [yesterday, yesterday]
          refreshMetrics()
        }
      }
      for (const cell of panel.querySelectorAll('td')) cell.onclick = event => {
        if (!event.isTrusted || panel.hidden) return
        if (!start) { start = cell.title; return }
        range = [start, cell.title]
        start = null
        refreshMetrics()
      }
      document.addEventListener('keydown', event => {
        if (event.key === 'Escape') panel.hidden = true
      })
    </script>`
}

async function mockSite(route) {
  const { origin: host, pathname, searchParams: q } = new URL(route.request().url())
  try {
    assert.equal(host, origin)
    assert.equal(route.request().method(), 'GET')
    session.requests.push(pathname)
    const ok = data => route.fulfill({ json: { st: 0, data } })
    if (pathname === '/shop') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixtureHtml() })
    assert.equal(route.request().headers()['x-fixture-source'], 'shop-ui', '只允许模拟站点自行发起请求')
    if (pathname === '/ecomauth/loginv1/get_account_info') {
      assert.equal(q.get('login_source'), 'compass')
      session.identityChecks++
      if (session.pausedPage && !session.pauseOffset) session.pauseOffset = session.requests.length
      return ok(accounts[current])
    }
    if (pathname === '/ecomauth/loginv1/get_login_subject') {
      assert.equal(q.get('bus_type'), '1')
      return ok({ login_subject_list: choices })
    }
    if (/^\/fixture\/change\/[012]$/.test(pathname)) {
      current = Number(pathname.at(-1))
      session.switches.push(current)
      // 在第二店第一次更新页头后挂载一次普通占位层，恢复原店时不再触发。
      const pause = scenario.pause && current === 1 && !session.pausedPage
      if (pause) session.pausedPage = route.request().frame().page()
      return route.fulfill({ json: { pause } })
    }
    if (/^\/fixture\/config\/[012]$/.test(pathname)) {
      assert.equal(Number(pathname.at(-1)), current)
      assert.deepEqual(q.get('keys').split(','), keys)
      assert.ok(!configured.has(current), '已选齐的店不应再次保存')
      configured.add(current)
      session.configChanges.push(current)
      return ok({})
    }
    assert.equal(pathname, '/compass_api/shop/common/homepage/core_index_v3')
    assert.equal(q.get('date_type'), scenario.preset === '近1天' ? '20' : '999')
    assert.match(q.get('fixture_request') ?? '', /^fixture-private-\d+$/)
    const otherDate = q.get('begin_date') === '2000/01/01 00:00:00'
    if (!otherDate) {
      assert.equal(q.get('begin_date'), session.query.from.replaceAll('-', '/') + ' 00:00:00')
      assert.equal(q.get('end_date'), session.query.to.replaceAll('-', '/') + ' 00:00:00')
    }
    assert.match(q.get('operate_type') ?? '', /^[012]$/)
    const type = Number(q.get('operate_type'))
    const selected = q.get('index_selected').split(',')
    assert.deepEqual(selected, keys)
    assert.ok(configured.has(current), '应在设置日期前保存指标配置')
    if (otherDate) session.distractors++
    else session.reads.push([current, type])
    const row = Object.fromEntries(selected.map(key => {
      const { unit, value } = metric(otherDate ? 0 : sessions.length, current, type, keys.indexOf(key))
      return [key, { index_value: { value: { unit, value } } }]
    }))
    return ok({ module_data: { homepage_core_index: { compass_general_multi_index_card_value: { data: [row] } } } })
  } catch (error) {
    problems.push(error.message)
    await route.abort()
  }
}

// 仅观察测试文档中的指针和蓝光层，不读取 Shadow DOM，也不发送任何鼠标事件。
function observePointer(site) {
  if (location.origin !== site) return
  const selector = '[data-compass-pointer]'
  let host, last, movingFrames = 0, failed = false
  function fail(message) {
    if (!failed) window.recordPointer({ error: message })
    failed = true
  }
  function sample() {
    const nodes = document.querySelectorAll(selector)
    if (!nodes.length && !host) return
    if (nodes.length !== 1 || (host && nodes[0] !== host)) return fail('同一文档内指针消失、重复或被重建')
    const node = nodes[0]
    const style = getComputedStyle(node)
    const rect = node.getBoundingClientRect()
    if (style.position !== 'fixed' || style.pointerEvents !== 'none') return fail('指针应固定定位且不拦截点击')
    if (!rect.width || !rect.height || style.visibility !== 'visible' || Number(style.opacity) === 0) {
      return fail('指针宿主不可见')
    }
    if (!host) {
      host = node
      const frame = document.querySelector('[data-compass-glow]')
      if (!frame || !frame.contains(node)) return fail('受控页面没有蓝光层')
      const edge = getComputedStyle(frame)
      if (edge.position !== 'fixed' || edge.pointerEvents !== 'none' || !edge.boxShadow.includes('inset')) {
        return fail('蓝光应固定在视口内侧且不拦截点击')
      }
      if (Math.hypot(rect.left - innerWidth / 2, rect.top - innerHeight / 2) > 10) return fail('指针未从视口中心出现')
      window.recordPointer({ start: true })
    }
    return rect
  }
  new MutationObserver(records => {
    if (host && records.some(r => [...r.removedNodes].includes(host))) fail('指针在文档内被移除')
    if (!host) sample()
  }).observe(document, { childList: true, subtree: true })
  function frame() {
    const rect = sample()
    if (last && rect && Math.hypot(last.left - rect.left, last.top - rect.top) > 0.2) movingFrames++
    last = rect
    if (!failed) requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  document.addEventListener('click', event => {
    const control = event.target.closest('#configure, .aurora-tabs-tab, .aurora-picker-cell')
    if (!control || !event.isTrusted) return
    const rect = sample()
    if (!rect) return fail('点击控件前未显示自动化指针')
    if (Math.hypot(rect.left - event.clientX, rect.top - event.clientY) > 10) return fail('指针未到达控件就点击')
    const kind = control.id || control.parentElement.id || 'cell'
    window.recordPointer({ kind, movingFrames })
    movingFrames = 0
  }, true)
}

async function runCli(args, failure, cwd, token) {
  const sessionId = args.find(arg => /^-(?:s|-session)=/.test(arg)).split('=')[1]
  assert.match(sessionId, /^compass-/)
  assert.equal(cwd, join(temp, 'output/playwright', sessionId))
  if (args.includes('attach')) {
    assert.equal(Boolean(token), session.auto)
    const ctx = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'no-preference' })
    await ctx.route('**/*', mockSite)
    let foreground
    ctx.on('page', page => {
      page.on('pageerror', error => problems.push(error.message))
      const activate = page.bringToFront.bind(page)
      page.bringToFront = async () => {
        await activate()
        foreground = page
      }
    })
    await ctx.exposeBinding('recordPointer', ({ page }, sample) => {
      if (sample.error) return problems.push(sample.error)
      if (sample.start) return session.pointerStarts++
      if (foreground !== page) problems.push('未先激活采集标签页')
      foreground = undefined // 下一次操作前需要再次确保目标标签处于前台。
      session.clicks.push(sample)
    })
    await ctx.addInitScript(observePointer, origin)
    session.page = await ctx.newPage()
    await session.page.route('**/*', mockSite)
    return {}
  }
  assert.equal(token, undefined)
  if (args.includes('detach')) {
    assert.equal(args.includes('--close-tabs'), session.auto)
    assert.equal(session.page.context().pages().length, 1)
    if (sessions.length === 1) {
      assert.equal(await session.page.locator('.aurora-qc-modal-mask, .aurora-qc-modal').count(), 0, '恢复原店后仍有通知遮罩')
    }
    if (!session.auto) assert.equal(session.page.url(), 'about:blank')
    await session.page.context().close()
    session.closed = true
    return {}
  }
  assert.ok(args.includes('run-code'))
  const execute = Function('return ' + args.at(-1))()
  const result = await execute(session.page)
  for (const page of session.page.context().pages()) {
    for (const event of ['request', 'response']) {
      assert.equal(page.listenerCount(event), 0, '操作结束后仍有未清理的页面监听器 ' + event)
    }
  }
  return result
}

async function execute(query, log, token, signal) {
  session = { query, auto: Boolean(token), configChanges: [], identityChecks: 0, switches: [], reads: [], requests: [],
    distractors: 0, pointerStarts: 0, clicks: [] }
  sessions.push(session)
  return runCompass(query, { root: temp, log, token, signal,
    connect: (collect, options) => withChrome(collect, { ...options, run: runCli }) })
}

async function assertBreathing(page) {
  const frame = page.locator('[data-compass-glow]')
  const glow = await frame.evaluate(node => {
    const animations = node.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations === Infinity)
    if (animations.length !== 1) return
    const { effect, playState } = animations[0]
    const opacity = effect.getKeyframes().map(key => Number(key.opacity))
    return playState === 'running' && effect.getTiming().direction === 'alternate' &&
      Math.max(...opacity) > Math.min(...opacity) && !effect.target.contains(node.querySelector('[data-compass-pointer]'))
  })
  assert.ok(glow, '蓝光应独立循环明暗变化，不改变指针亮度')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForFunction(() => !document.querySelector('[data-compass-glow]').getAnimations({ subtree: true }).length,
    null, { timeout: 2000 })
  assert.ok(await frame.evaluate(node => getComputedStyle(node).boxShadow.includes('inset')), '减少动态效果时保留静态蓝光')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
}

async function assertWaiting() {
  await web.getByRole('status').filter({ hasText: /验证/ }).waitFor()
  await web.getByRole('alert').filter({ hasText: /滑块验证/ }).waitFor()
  assert.match(await web.title(), /验证/, '等待期间需在标签标题提醒')
  assert.match(await web.getByRole('log').innerText(), /滑块验证码/)
  await web.getByRole('button', { name: '结束等待' }).waitFor()
  assert.equal(await web.locator('input[name=shop]:disabled').count(), 4)
  assert.ok(await web.locator('button[type=submit]').isDisabled())
  assert.deepEqual(session.reads, [[0, 0], [0, 1], [0, 2]])
  assert.deepEqual(session.switches, [0, 1])
  assert.ok(await session.pausedPage.locator('#captcha_container').isVisible())
  const frame = session.pausedPage.locator('[data-compass-glow]')
  assert.equal(await frame.count(), 1)
  assert.deepEqual(await frame.boundingBox(), { x: 0, y: 0, ...session.pausedPage.viewportSize() })
  assert.deepEqual(session.requests.slice(session.pauseOffset), [], '等待时不应继续发起罗盘请求')
}

const dateButton = name => web.getByRole('button', { name, exact: true })

async function checkPresets() {
  const now = Date.now()
  const day = offset => new Date(now + 8 * 3600000 - offset * 86400000).toISOString().slice(0, 10)
  const start = web.getByLabel('开始日期')
  const end = web.getByLabel('结束日期')
  assert.ok(await dateButton('近1天').isVisible())
  assert.equal(await dateButton('近1天').getAttribute('aria-pressed'), 'true')
  for (const [name, days] of [['实时', 0], ['近1天', 1], ['近7天', 7], ['近30天', 30]]) {
    await dateButton(name).click()
    assert.equal(await dateButton(name).getAttribute('aria-pressed'), 'true')
    const first = day(days).replaceAll('-', '/')
    const last = day(1).replaceAll('-', '/')
    const label = !days ? first + ' · 截至当前' : days === 1 ? first : first + ' 至 ' + last
    assert.equal(await web.locator('.date-range').innerText(), label)
    assert.equal(await web.locator('input[type=date]').count(), 0)
    assert.ok(await dateButton('执行任务').isEnabled())
    if (!days) {
      await dateButton('自定义').click()
      assert.equal(await end.inputValue(), day(1))
      assert.ok(await start.isEnabled() && await end.isEnabled())
    }
  }
  await dateButton('自定义').click()
  assert.equal(await start.inputValue(), day(30))
  assert.equal(await end.inputValue(), day(1))
  await start.fill(day(8))
  assert.equal(await dateButton('自定义').getAttribute('aria-pressed'), 'true')
  assert.equal(await start.inputValue(), day(8))
  await dateButton('重置').click()
  assert.equal(await web.locator('input[type=date]').count(), 0)
  assert.equal(await dateButton('近1天').getAttribute('aria-pressed'), 'true')
}

async function runTask(shops, count, options = { auto: true }) {
  scenario = options
  const title = await web.title()
  // 刷新总控台会断开原来的 POST，后续通过新页面接收的任务事件核对状态。
  const response = !options.pause && web.waitForResponse(res => new URL(res.url()).pathname === '/api/compass/start')
  await web.getByRole('button', { name: '执行任务', exact: true }).click()
  await web.getByText('正在执行', { exact: true }).waitFor()
  assert.equal(await web.locator('input[name=shop]:disabled').count(), 4)
  if (response) assert.equal((await response).status(), 200)
  if (options.pause) {
    await assertWaiting()
    assert.equal(session.auto, options.auto)
    assert.equal(session.pausedPage === session.page, options.auto)
    await session.pausedPage.setViewportSize({ width: 960, height: 560 })
    await assertBreathing(session.pausedPage)
    await web.reload({ waitUntil: 'domcontentloaded' })
    await assertWaiting()
    await delay(2300) // 跨过一次检测周期，验证提示持续且没有继续采集。
    await assertWaiting()
    if (options.stop) await web.getByRole('button', { name: '结束等待' }).click()
    else await session.pausedPage.locator('#captcha_container').evaluate(node => node.remove())
  }
  await web.getByRole('status').filter({ hasText: /已完成|执行失败|部分完成|已停止/ }).waitFor()
  assert.deepEqual(problems, [])
  const logs = await web.getByRole('log').innerText()
  assert.equal(await web.getByRole('status').innerText(), options.stop ? '已停止' : '已完成', logs)
  assert.equal(await web.title(), title)
  assert.ok(await web.getByRole('alert').filter({ hasText: /滑块验证/ }).isHidden())
  assert.ok(await web.getByRole('button', { name: '结束等待' }).isHidden())
  assert.equal(session.query.shop, shops.length === 1 ? shopNames[shops[0]] : undefined)
  assert.equal(session.query.scope, undefined)
  assert.equal(session.query.preset, options.preset)
  assert.equal(session.closed, true)
  assert.equal(current, original)
  assert.equal(session.pointerStarts, session.requests.filter(path => path === '/shop').length)
  const completed = options.stop ? 1 : shops.length
  for (const [kind, perShop] of Object.entries({ configure: 1, date: 1, cell: options.preset ? 0 : 2, scope: 2 })) {
    assert.equal(session.clicks.filter(click => click.kind === kind).length, completed * perShop, '指针检查 ' + kind)
  }
  // 两个销售类型之间没有其他控件操作，单次跳转无法累计成多个移动帧。
  assert.ok(session.clicks.some(click => click.kind === 'scope' && click.movingFrames >= 3),
    '切换销售类型时应在多个渲染帧中看到指针移动')
  assert.doesNotMatch(logs, /fixture_request|fixture-private-/)
  assert.equal(session.distractors, session.reads.length)
  assert.ok(session.identityChecks >= 1 + session.switches.length)
  assert.deepEqual(session.configChanges, sessions.length === 1 ? [1, 2] : [])
  if (options.stop) {
    assert.deepEqual(session.requests.slice(session.pauseOffset), [])
    assert.equal(storedReports(temp).length, count)
    await web.locator('.history .count').filter({ hasText: String(count) }).waitFor()
    return
  }
  if (options.pause) {
    const resumed = session.requests.slice(session.pauseOffset)
    assert.deepEqual(resumed.slice(0, 2), ['/shop', '/ecomauth/loginv1/get_account_info'])
  }
  assert.deepEqual(session.switches, [...shops, original])
  assert.deepEqual(session.reads, shops.flatMap(id => scopes.map((_, type) => [id, type])))
  assert.ok(logs.includes('正在恢复原店 · ' + shopNames[original]))
  assert.equal(logs.match(/48 项，空值 0 项/g)?.length, shops.length * 3)
  await web.locator('.history .count').filter({ hasText: String(count) }).waitFor()
  assert.equal(storedReports(temp).length, count)
  assert.equal(await web.locator('.history tbody tr').count(), count)
  console.log(JSON.stringify({ run: sessions.length, auto: session.auto, switches: session.switches, reads: session.reads.length,
    pointerDocuments: session.pointerStarts, pointerClicks: session.clicks.length,
    ignoredDates: session.distractors, configsSaved: session.configChanges.length,
    identityChecks: session.identityChecks, restored: current === original, saved: count }))
}

async function verifyReport(shopId, run, index) {
  const shop = shopNames[shopId]
  const history = web.getByRole('table', { name: '历史报表' })
  const row = history.locator('tbody tr').filter({ has: web.getByRole('rowheader', { name: shop, exact: true }) }).nth(index)
  assert.equal(await row.locator('td').nth(2).innerText(), scopes.join('、'))
  assert.equal(await row.locator('td').nth(3).innerText(), '48 项')
  const details = row.getByRole('button', { name: '查看报表' })
  await details.click()
  const dialog = web.getByRole('dialog', { name: '经营概况报表' })
  assert.equal(await dialog.locator('.summary strong').innerText(), shop)
  const cells = await dialog.locator('table tr').evaluateAll(rows => rows.map(r => [...r.cells].map(c => c.innerText)))
  const matrix = keys.map((_, i) => scopes.map((_, type) => metric(run, shopId, type, i).expected))
  assert.deepEqual(cells, [['48 项指标', ...scopes], ...keys.map((key, i) => [labels[key], ...matrix[i]])])
  await web.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await details.evaluate(node => node === document.activeElement))
  const pending = web.waitForEvent('download')
  await row.getByRole('button', { name: '下载 CSV' }).click()
  const download = await pending
  const name = download.suggestedFilename()
  assert.ok(name.startsWith(shop + '_') && name.endsWith('_' + (shopId + 1) + '.csv'))
  const id = name.slice(shop.length + 1, -4)
  const csv = await readFile(await download.path(), 'utf8')
  const expected = [['店铺', '指标', '字段', ...scopes], ...keys.map((key, i) => [shop, labels[key], key, ...matrix[i]])]
  assert.equal(csv, '\uFEFF' + expected.map(row => row.join(',')).join('\r\n') + '\r\n')
  const contents = storedReports(temp).find(row => row.id === id)?.report_json
  assert.ok(contents, '下载的报表编号未匹配到 SQLite 记录')
  assert.doesNotMatch(contents, /fixture_request|fixture-private-/)
  const json = JSON.parse(contents)
  assert.equal(json.preset, sessions[run - 1].query.preset)
  assert.equal(json.shop, shop)
  assert.equal(json.from, sessions[run - 1].query.from)
  assert.equal(json.to, sessions[run - 1].query.to)
  assert.deepEqual(json.reports.map(r => r.scope), scopes)
  json.reports.forEach((r, type) => {
    assert.deepEqual(r.selectedKeys, keys)
    assert.deepEqual(r.values, Object.fromEntries(keys.map((k, i) => [k, matrix[i][type]])))
  })
  return id
}

try {
  assert.equal(keys.length, 48)
  assert.equal(shopNames.length, 3)
  const tokens = { read: async () => scenario.auto ? 'offline-fixture' : '', source: async () => scenario.auto ? 'environment' : 'manual' }
  const handle = compassApi(temp, execute, tokens)
  server = createServer((req, res) => handle(req, res, () => vite.middlewares(req, res)))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const local = 'http://127.0.0.1:' + server.address().port
  vite = await createVite({ root, configFile: false, envFile: false, cacheDir: join(temp, 'vite'),
    plugins: [react()], optimizeDeps: { entries: ['index.html'] },
    server: { middlewareMode: { server }, port: server.address().port, cors: false, watch: null, hmr: { server },
      fs: testServerFs(root, temp) } })
  console.log('本地测试服务', local)
  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--disable-background-networking'] })
  web = await browser.newPage({ serviceWorkers: 'block', acceptDownloads: true, viewport: { width: 1366, height: 768 } })
  web.on('pageerror', error => problems.push(error.message))
  web.setDefaultTimeout(60000) // 三店任务含逐个控件的指针过渡和指标配置。
  await web.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === local && !url.pathname.includes('/output/') && !url.pathname.includes('/backend/data/')) return route.continue()
    problems.push('已阻止访问测试环境外的资源')
    return route.abort()
  })
  await web.goto(local, { waitUntil: 'domcontentloaded' })
  await web.getByText('暂无报表', { exact: true }).waitFor()
  assert.ok(await web.getByRole('radio', { name: '全部 3 家店' }).isChecked())
  assert.ok(await web.getByRole('radio', { name: '全部类型' }).isChecked())
  await checkPresets()
  await dateButton('自定义').click()
  await runTask([0, 1, 2], 3)
  const reportIds = new Set()
  for (const id of [0, 1, 2]) reportIds.add(await verifyReport(id, 1, 0))
  assert.equal(reportIds.size, 3)
  console.log('已核对三店历史详情、SQLite 记录和下载的 CSV，每店 48 项指标 × 3 种销售类型')
  await web.getByRole('radio', { name: shopNames[2] }).check()
  await dateButton('近7天').click()
  await dateButton('自定义').click()
  await runTask([2], 4, { auto: false })
  assert.equal(Date.parse(session.query.to) - Date.parse(session.query.from), 6 * 86400000)
  await web.reload({ waitUntil: 'domcontentloaded' })
  await web.locator('.history .count').filter({ hasText: '4' }).waitFor()
  reportIds.add(await verifyReport(2, 2, 0))
  assert.equal(reportIds.size, 4)
  assert.ok(reportIds.has(await verifyReport(2, 1, 1)))
  assert.deepEqual(problems, [])
  console.log('单店重试未重复保存已选齐的配置，刷新后保留四份独立报表并恢复原店')
  await web.getByRole('radio', { name: '全部 3 家店' }).check()
  await dateButton('近1天').click()
  await dateButton('自定义').click()
  await runTask([0, 1, 2], 7, { auto: true, pause: true })
  for (const id of [0, 1, 2]) reportIds.add(await verifyReport(id, 3, 0))
  assert.equal(reportIds.size, 7)
  console.log('自动配对第二店暂停，刷新后保持等待，提示消失后复核并完成三店，无重复或遗漏')
  await runTask([0, 1, 2], 8, { auto: false, pause: true, stop: true })
  reportIds.add(await verifyReport(0, 4, 0))
  assert.equal(reportIds.size, 8)
  assert.deepEqual(problems, [])
  console.log('手动配对在第二店结束等待，保留第一店报表和原标签')
  await dateButton('重置').click()
  await web.getByRole('radio', { name: shopNames[0] }).check()
  await runTask([0], 9, { auto: true, preset: '近1天' })
  reportIds.add(await verifyReport(0, 5, 0))
  assert.equal(reportIds.size, 9)
  assertNoReportFiles(temp)
  assert.match(await web.locator('.history tbody tr').first().innerText(), /近1天/)
  console.log('经营概况四项时间快捷选项、自定义日期切换及近1天单店报表已核对')
} catch (error) {
  console.error(problems, await web?.locator('body').innerText({ timeout: 1500 }).catch(() => ''))
  throw error
} finally {
  await browser?.close()
  if (server) { server.close(); server.closeAllConnections() }
  await vite?.close()
  await rm(temp, { recursive: true, force: true, maxRetries: 3 })
}

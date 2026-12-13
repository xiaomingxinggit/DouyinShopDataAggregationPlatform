import { installPointer, movePointer } from './pointer.mjs'
import { installPopupCleanup } from './popups.mjs'
import { recentDays } from './report.mjs'

// 下列函数也会被序列化到独立的 Playwright 会话中。只保留业务参数，不保存浏览器动态参数。
export function dateFields({ from, to, preset }) {
  const day = date => date.replaceAll('-', '/') + ' 00:00:00'
  const type = preset === undefined ? '999' : { 实时: '1', 近1天: '20', 近7天: '21', 近30天: '23' }[preset]
  return { begin_date: day(from), end_date: day(to), date_type: type }
}

// 凌晨罗盘的最新业务日可能仍为前天。只平移快捷周期，调用方仍逐项核对日期、周期码和业务条件。
export function publishedRange(target, url) {
  if (!['近1天', '近7天', '近30天'].includes(target.preset ?? target.period)) return target
  const end = url.searchParams.get('end_date')
  if (!/^\d{4}\/\d{2}\/\d{2} 00:00:00$/.test(end)) return target
  const to = end.slice(0, 10).replaceAll('/', '-')
  const gap = Date.parse(target.to) - Date.parse(to)
  if (![86400000, 2 * 86400000].includes(gap)) return target
  return { ...target, from: new Date(Date.parse(target.from) - gap).toISOString().slice(0, 10), to }
}

export function matchOverview(value, target, origin) {
  const url = new URL(value)
  if (url.origin !== origin || url.pathname !== '/compass_api/shop/common/homepage/core_index_v3') return null
  const params = url.searchParams
  const required = {
    ...dateFields(target),
    activity_id: '', operate_type: target.operateType,
  }
  if (Object.entries(required).some(([key, val]) => params.getAll(key).length !== 1 || params.get(key) !== val)) return null
  const selectedKeys = (params.get('index_selected') ?? '').split(',')
  if (params.getAll('index_selected').length !== 1 || new Set(selectedKeys).size !== selectedKeys.length ||
      selectedKeys.some(key => !/^[a-zA-Z0-9_]+$/.test(key))) return null
  for (const key of [...params.keys()]) {
    if (key !== 'index_selected' && !Object.hasOwn(required, key)) params.delete(key)
  }
  url.hash = ''
  return { request: { method: 'GET', url: url.href }, selectedKeys }
}

export function checkedShop(data, ids, target) {
  let shop = data
  if (target) {
    const choices = Array.isArray(data) ? data.filter(s => s?.account_name === target) : []
    if (choices.length !== 1 || choices[0].can_login !== true) return
    shop = choices[0]
  }
  if (typeof shop?.account_name === 'string' && Object.hasOwn(ids, shop.account_name) &&
      ids[shop.account_name] === shop.account_id) return shop.account_name
}

// 两类任务共用相同的前台操作、验证守卫与被动监听。stage 用于把异常转为当前步骤的提示。
export function pageControls(shop, origin, stage, sectionPath) {
  const verification = shop.locator('#captcha_container:visible')
  const header = shop.locator('#compass-shop-header .ecom-dropdown-trigger')
  const text = (parent, value) => parent.getByText(value, { exact: true })
  const tab = value => text(shop.locator('.aurora-tabs-tab:visible'), value)
  const issue = code => { throw new Error(code) }

  async function ready() {
    if (await verification.isVisible()) issue('verification')
  }

  // 只接收已按业务、日期和筛选条件重新核对的同源 GET。保持当前标签中的登录身份。
  async function readPage(url) {
    await ready()
    if (url.origin !== origin) issue(stage())
    const result = await shop.evaluate(async value => {
      if (new URL(value).origin !== location.origin) return null
      const response = await fetch(value, { method: 'GET', credentials: 'same-origin', cache: 'no-store',
        redirect: 'error', signal: AbortSignal.timeout(25000) })
      return { status: response.status, body: await response.text() }
    }, url.href)
    await ready()
    if (!result) issue(stage())
    return result
  }

  // 切店后页头往往先于业务模块加载。等待目标控件本身，同时留意验证弹窗。
  async function visible(control) {
    const until = Date.now() + 30000
    for (;;) {
      await ready()
      if (await control.isVisible()) return
      if (Date.now() >= until) issue(stage())
      await new Promise(resolve => setTimeout(resolve, 200))
    }
  }

  async function point(control) {
    await visible(control)
    await shop.bringToFront()
    await control.scrollIntoViewIfNeeded({ timeout: 12000 })
    await ready()
    await control.evaluate(movePointer)
    await ready()
  }

  async function click(control) {
    await point(control)
    // 不让 Playwright 在按钮禁用时排队点击，等待期间仍需响应验证提示。
    const until = Date.now() + 15000
    while (!await control.isEnabled({ timeout: Math.max(1, until - Date.now()) })) {
      await ready()
      if (Date.now() >= until) issue(stage())
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    await ready()
    await control.click({ timeout: Math.max(1, until - Date.now()) })
  }

  // 先订阅再触发，只接受操作开始以后由页面发出的匹配请求。旧请求的迟到响应一律忽略。
  async function observe(match, action, { noRequestTimeout } = {}) {
    const started = new WeakMap()
    let requested = false
    let received
    function onRequest(req) {
      if (req.method() !== 'GET') return
      const url = new URL(req.url())
      if (url.origin !== origin) return
      const info = match(url)
      if (info) {
        requested = true
        started.set(req, info)
      }
    }
    function onResponse(response) {
      const info = started.get(response.request())
      if (info && !received) received = { response, info }
    }
    await ready()
    shop.on('request', onRequest)
    shop.on('response', onResponse)
    try {
      await action()
      const until = Date.now() + 30000
      const idleUntil = Date.now() + (noRequestTimeout ?? Infinity)
      while (!received) {
        await ready()
        if (!requested && Date.now() >= idleUntil) return null
        if (Date.now() >= until) issue(stage())
        await new Promise(resolve => setTimeout(resolve, 150))
      }
      await ready()
      return received
    } finally {
      shop.off('request', onRequest)
      shop.off('response', onResponse)
    }
  }

  async function account(path, action) {
    const { response } = await observe(url => url.pathname === '/ecomauth/loginv1/' + path, action)
    const body = await response.json()
    if (!response.ok() || body?.st !== 0) issue('login')
    return body.data
  }

  async function activate() {
    await shop.bringToFront()
    // 自动配对时多次调用会复用临时页。切店整页重载时由初始化脚本重新挂载。
    const scope = sectionPath ? { origin, path: sectionPath } : origin
    const installed = Symbol.for('compass-page-controls' + (sectionPath ?? ''))
    if (!shop[installed]) {
      await shop.addInitScript(installPointer, scope)
      await shop.addInitScript(installPopupCleanup, scope)
      shop[installed] = true
    }
    await shop.evaluate(installPointer, scope)
    await shop.evaluate(installPopupCleanup, scope)
  }
  async function dayCell(day) {
    const panels = shop.locator('.aurora-picker-panel:visible')
    const cells = panels.locator('td.aurora-picker-cell-in-view[title]')
    const cell = panels.locator('td.aurora-picker-cell-in-view[title="' + day + '"]')
    const month = date => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7))
    await visible(panels.first())
    for (;;) {
      if (await cell.count()) {
        if (await cell.count() !== 1 || await cell.evaluate(n => n.classList.contains('aurora-picker-cell-disabled'))) issue('date')
        return cell
      }
      const first = await cells.first().getAttribute('title', { timeout: 4000 })
      const distance = month(day) - month(first)
      if (!distance) issue('date')
      const step = Math.abs(distance) >= 12 ? 'super-' : ''
      const direction = distance < 0 ? 'prev' : 'next'
      const button = panels.locator('.aurora-picker-header-' + step + direction + '-btn:visible').first()
      await click(button)
      await panels.first().locator('td.aurora-picker-cell-in-view[title="' + first + '"]')
        .waitFor({ state: 'hidden', timeout: 4000 })
    }
  }

  return { verification, header, text, tab, issue, ready, visible, point, click, observe, account, activate, readPage, dayCell }
}

export async function queryPage(page, { origin, auto, shopIds, target, expected, requests = [], session, resume, metrics, preload, reload }) {
  const context = page.context()
  const key = Symbol.for(session)
  const pending = context[key]
  if (resume && (!pending || pending.shop.isClosed())) return { error: 'closed' }
  const shop = pending?.shop ?? (auto ? page : await context.newPage())
  const verified = pending?.verified ?? []
  if (pending) {
    expected = pending.expected
    delete context[key]
  }
  let stage = 'login'
  let current = expected
  const { verification, header, text, tab, issue, ready, visible, point, click, observe, account, activate, readPage, dayCell } =
    pageControls(shop, origin, () => stage)
  const homeKey = Symbol.for(session + ':home')
  let home = context[homeKey]
  delete context[homeKey]

  // 首页、切店与保存指标都可能触发全店实时响应。每次监听都覆盖旧结果，包括未发出新请求时。
  async function captureRealtime(action) {
    const first = requests[verified.length] ?? preload
    if (first?.preset !== '实时' || first.operateType !== '0') return action()
    let result
    home = await observe(url => matchOverview(url.href, first, origin), async () => {
      result = await action()
    }, { noRequestTimeout: 2600 })
    return result
  }

  async function confirmHeader() {
    await ready()
    const url = new URL(shop.url())
    if (url.origin !== origin || url.pathname !== '/shop') issue('login')
    if (!await text(header, current).isVisible()) issue('changed')
  }

  async function selectShop() {
    if (!auto || !expected || resume || reload) {
      const data = await captureRealtime(() => account('get_account_info', () => shop.goto(origin + '/shop', {
        waitUntil: 'domcontentloaded', timeout: 25000,
      })))
      current = checkedShop(data, shopIds)
      if (!current) issue('outside')
      if (expected && current !== expected) issue('changed')
      expected = current
    }
    await visible(text(header, current))
    await confirmHeader()
    if (!target || current === target) return

    stage = 'switch'
    const data = await account('get_login_subject', async () => {
      const trigger = text(header, current)
      await point(trigger)
      await trigger.hover({ timeout: 18000 })
      await click(text(shop, '切换数据视角'))
    })
    if (!checkedShop(data?.login_subject_list, shopIds, target)) issue('denied')
    await visible(text(shop, '请选择店铺'))
    const next = await captureRealtime(() => account('get_account_info', async () => {
      await click(text(shop.locator('[class*="roleList"]'), target))
      expected = target
    }))
    current = checkedShop(next, shopIds)
    if (current !== target) issue('changed')
    await visible(text(header, target))
    await confirmHeader()
  }

  async function configure() {
    stage = 'configure'
    await confirmHeader()
    stage = 'panel'
    await click(text(shop, '指标配置'))
    const drawer = shop.locator('.cp-index-config-drawer:visible')
    const groups = drawer.locator('.aurora-checkbox-group')
    const items = groups.locator('input[type="checkbox"]')
    const checkAll = text(drawer, '全选')
    await visible(groups.first())
    stage = 'configure'
    const names = await items.evaluateAll(list => list.map(node => ({
      value: node.value, label: node.closest('label')?.innerText.replace(/\s+/g, ''),
    })))
    // 只有面板明确是已知的 48 项才允许保存，避免平台新增指标时一并选入。
    if (names.length !== Object.keys(metrics).length || await groups.count() !== 4 ||
        await checkAll.count() !== 4 || !Object.entries(metrics).every(([id, label]) =>
          names.some(item => item.value === id || item.label === label))) issue('configure')
    let changed = false
    for (let i = 0; i < 4; i++) {
      const missing = groups.nth(i).locator('input[type="checkbox"]:not(:checked)')
      if (!await missing.count()) continue
      await click(checkAll.nth(i))
      await missing.first().waitFor({ state: 'detached', timeout: 3000 })
      changed = true
    }
    await confirmHeader()
    if (await groups.locator('input:checked').count() !== names.length) issue('configure')
    const closeDrawer = async () => {
      await click(text(drawer, changed ? '确定' : '取消'))
      await drawer.waitFor({ state: 'hidden', timeout: 20000 })
    }
    if (changed) await captureRealtime(closeDrawer)
    else await closeDrawer()
    return changed
  }

  // 页面有多组同名快捷按钮。第一组是顶部经营概况，其余属于下方的流量等模块。
  const shortcut = name => tab(name).first()
  const active = control => control.evaluate(n => !!n.closest('.aurora-tabs-tab-active'))

  function matchPeriod(url, selection) {
    const range = publishedRange(selection, url)
    const info = matchOverview(url.href, range, origin)
    return info && { ...info, from: range.from, to: range.to }
  }

  async function fallback(selection) {
    const days = selection.preset === '近1天' ? 7 : 1
    const alternate = { ...selection, ...recentDays(days), preset: '近' + days + '天' }
    const { response, info } = await observe(url => matchPeriod(url, alternate),
      () => click(shortcut(alternate.preset)))
    if (!response.ok() || (await response.json())?.st !== 0) issue('response')
    await confirmHeader()
    if (!Object.keys(metrics).every(id => info.selectedKeys.includes(id))) issue('incomplete')
    const url = new URL(response.request().url())
    const range = publishedRange(selection, url)
    for (const [key, value] of Object.entries(dateFields(range))) url.searchParams.set(key, value)
    const match = matchPeriod(url, range)
    if (!match) issue('response')
    const data = await readPage(url)
    return { ...data, ...match, fallback: alternate.preset }
  }

  async function readOverview() {
    const configured = await configure()
    let dateChosen = false
    for (const selection of requests.slice(verified.length)) {
      stage = 'scope'
      await confirmHeader()
      const scope = tab(selection.scope)
      const match = url => matchPeriod(url, selection)
      const primary = action => observe(match, action, { noRequestTimeout: 2600 })
      let answer
      if (selection.preset) {
        const button = shortcut(selection.preset)
        await visible(scope)
        await visible(button)
        if ((home || configured) && selection.preset === '实时' && selection.operateType === '0' &&
            await active(scope) && await active(button)) {
          answer = home
        } else {
          answer = await primary(async () => {
            if (!await active(scope)) await click(scope)
            stage = 'date'
            if (!await active(button)) await click(button)
            stage = 'response'
          })
        }
        home = undefined
      } else if (!dateChosen) {
        await visible(scope)
        if (!await active(scope)) await click(scope)
        stage = 'date'
        await click(tab('自定义'))
        await click(await dayCell(selection.from))
        const end = await dayCell(selection.to)
        stage = 'response'
        answer = await primary(() => click(end))
        if (await shop.locator('.aurora-picker-panel:visible').count()) {
          await ready()
          await shop.keyboard.press('Escape')
        }
        dateChosen = true
      } else {
        stage = 'response'
        answer = await primary(() => click(scope))
      }
      let result
      if (answer) {
        const { info, response } = answer
        await ready()
        if (!Object.keys(metrics).every(id => info.selectedKeys.includes(id))) issue('incomplete')
        result = { ...info, status: response.status(), body: await response.text() }
      } else {
        // 只有未出现匹配请求才切换周期，补取后下一种销售类型重新走正常选择流程。
        stage = 'response'
        result = await fallback(selection)
        dateChosen = false
      }
      await confirmHeader()
      verified.push(result)
      if (result.status !== 200) break
    }
    return { shop: current, responses: verified, configured }
  }

  try {
    await activate()
    await selectShop()
    if (!requests.length) {
      if (auto && preload && home) context[homeKey] = home
      return { shop: current, responses: [] }
    }
    return await readOverview()
  } catch (error) {
    if (shop.isClosed()) return { error: 'closed' }
    if (error.message === 'verification' || await verification.isVisible()) {
      context[key] = { shop, auto, expected, verified }
      return { error: 'verification' }
    }
    const known = ['outside', 'changed', 'denied', 'login', 'incomplete', 'configure', 'date']
    return { error: known.includes(error.message) ? error.message : stage }
  } finally {
    if (!auto && !context[key]) await shop.close()
  }
}

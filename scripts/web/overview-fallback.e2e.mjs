// 独立浏览器和离线站点，复现页面缓存、补选指标后的实时响应与慢请求。
import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '../../playwright-cli/node_modules/playwright-core/index.mjs'
import { recentDays } from '../compass/console.mjs'
import { labels } from '../compass/metrics.mjs'
import { queryPage } from '../compass/page.mjs'
import { buildRequests, presetRange, readMetrics } from '../compass/report.mjs'

const origin = 'https://overview.invalid'
const endpoint = '/compass_api/shop/common/homepage/core_index_v3'
const shop = '离线测试店'
const keys = Object.keys(labels).reverse()
const query = buildRequests('2024-02-28', '2024-02-29', '自营')
const today = presetRange('实时').from
const liveQuery = buildRequests(today, today, '全店', '实时')
const target = {
  date_type: '999', begin_date: '2024/02/28 00:00:00', end_date: '2024/02/29 00:00:00',
  activity_id: '', operate_type: '1', index_selected: keys.join(','),
}

function fixture({ cacheHit, refill }) {
  const buttons = list => list.map((name, i) => '<button class="aurora-tabs-tab' +
    (i ? '' : ' aurora-tabs-tab-active') + '"><span>' + name + '</span></button>').join('')
  const groups = Array.from({ length: 4 }, (_, i) =>
    '<label>全选</label><div class="aurora-checkbox-group">' + keys.slice(i * 12, i * 12 + 12)
      .map(key => '<label><input type="checkbox" checked value="' + key + '">' + labels[key] + '</label>').join('') + '</div>')
  const day = recentDays(1).from.replaceAll('-', '/') + ' 00:00:00'
  return `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">
    <header id="compass-shop-header"><div class="ecom-dropdown-trigger"><span id="shop"></span></div></header>
    <button id="config">指标配置</button>
    <div class="cp-index-config-drawer" hidden>${groups.join('')}<button id="cancel">取消</button><button id="save">确定</button></div>
    <section id="scope">${buttons(['全店', '自营', '合作'])}</section>
    <section id="date">${buttons(['实时', '近1天', '近7天', '自定义'])}</section>
    <table class="aurora-picker-panel" hidden><tr>
      <td class="aurora-picker-cell-in-view" title="2024-02-28">28</td>
      <td class="aurora-picker-cell-in-view" title="2024-02-29">29</td>
    </tr></table>
    <script>
      fetch('/ecomauth/loginv1/get_account_info').then(r => r.json()).then(({data}) => {
        document.querySelector('#shop').textContent = data.account_name
      })
      const drawer = document.querySelector('.cp-index-config-drawer')
      document.querySelector('#config').onclick = () => { drawer.hidden = false }
      document.querySelector('#cancel').onclick = () => { drawer.hidden = true }
      const panel = document.querySelector('table')
      const yesterday = { date_type: '20', begin_date: '${day}', end_date: '${day}' }
      const send = params => fetch('${endpoint}?' + new URLSearchParams({
        ...${JSON.stringify(target)}, operate_type: scope, ...params,
      }), { headers: { 'x-fixture': 'ui' } })
      let scope = '0'
      window.actions = []
      if (${!!refill}) {
        const now = '${today.replaceAll('-', '/')} 00:00:00'
        const refresh = () => send({
          date_type: '1', begin_date: now, end_date: now,
          index_selected: [...drawer.querySelectorAll('input:checked')].map(input => input.value).join(','),
        })
        drawer.querySelector('input').checked = false
        refresh()
        drawer.querySelector('label').onclick = () => {
          drawer.querySelector('input').checked = true
          actions.push('全选')
        }
        document.querySelector('#save').onclick = () => {
          drawer.hidden = true
          actions.push('确定')
          if (${refill === 'refresh'}) refresh()
        }
      }
      for (const button of document.querySelectorAll('section button')) button.onclick = async event => {
        if (!event.isTrusted) return
        const section = button.parentElement
        const name = button.textContent
        actions.push(name)
        section.querySelector('.aurora-tabs-tab-active').classList.remove('aurora-tabs-tab-active')
        button.classList.add('aurora-tabs-tab-active')
        if (section.id === 'scope') { scope = String([...section.children].indexOf(button)); return }
        panel.hidden = name !== '自定义'
        if (name !== '近1天') return
        await send({ ...yesterday, operate_type: '2', fixture: 'PRIVATE-wrong-scope' })
        await send({ ...yesterday, activity_id: 'promo', fixture: 'PRIVATE-wrong-activity' })
        await send({ ...yesterday, fixture: 'PRIVATE-source' })
      }
      for (const cell of document.querySelectorAll('td')) cell.onclick = event => {
        if (!event.isTrusted) return
        actions.push(cell.title)
        if (cell.textContent !== '29') return
        panel.hidden = true
        if (!${cacheHit}) send({ fixture: 'PRIVATE-original' })
      }
    </script>`
}

async function run(t, { cacheHit = true, refill } = {}) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  const requests = [], errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin === origin && req.method() === 'GET') {
      if (url.pathname === '/shop') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture({ cacheHit, refill }) })
      if (url.pathname === '/ecomauth/loginv1/get_account_info') {
        return route.fulfill({ json: { st: 0, data: { account_name: shop, account_id: '101' } } })
      }
      if (url.pathname === endpoint) {
        const ui = req.headers()['x-fixture'] === 'ui'
        requests.push({ ui, params: Object.fromEntries(url.searchParams) })
        if (url.searchParams.size !== new Set(url.searchParams.keys()).size) errors.push('重复参数')
        // 匹配请求已发出，故意延迟至缓存判定窗口结束后才返回错误。
        if (!cacheHit) await delay(3500)
        const selected = url.searchParams.get('index_selected').split(',')
        const row = Object.fromEntries(selected.map(key => [key, { index_value: { value: { unit: 5, value: ui ? 0 : 91 } } }]))
        return route.fulfill({ status: cacheHit ? 200 : 403, json: { st: 0, data: { module_data: {
          homepage_core_index: { compass_general_multi_index_card_value: { data: [row] } },
        } } } })
      }
    }
    errors.push('意外的请求')
    return route.abort()
  })
  const result = await queryPage(page, {
    origin, auto: true, shopIds: { [shop]: '101' }, target: shop, requests: refill ? liveQuery : query,
    session: 'offline', metrics: labels,
  })
  const actions = await page.evaluate(() => window.actions)
  assert.deepEqual(errors, [])
  if (!refill) assert.deepEqual(actions.slice(0, 4), ['自营', '自定义', '2024-02-28', '2024-02-29'])
  assert.equal(result.error, undefined, actions.join(' → '))
  assert.equal(result.responses.length, 1)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/)
  for (const event of ['request', 'response']) assert.equal(page.listenerCount(event), 0)
  return { actions, requests, response: result.responses[0] }
}

test('经营概况全店实时补选后直接采用保存触发的 48 项响应，不切换周期', async t => {
  const { actions, requests, response } = await run(t, { refill: 'refresh' })
  assert.deepEqual(actions, ['全选', '确定'])
  assert.deepEqual(requests.map(r => [r.ui, r.params.date_type, r.params.index_selected.split(',').length]),
    [[true, '1', 47], [true, '1', 48]])
  assert.equal(response.fallback, undefined)
  assert.equal(Object.keys(readMetrics(response).values).length, 48)
})

test('经营概况全店实时补选后没有新请求，丢弃首页的 47 项响应再补取', async t => {
  const { actions, response } = await run(t, { refill: 'cached' })
  assert.deepEqual(actions, ['全选', '确定', '近1天'])
  assert.equal(response.fallback, '近1天')
  assert.equal(new URL(response.request.url).searchParams.get('date_type'), '1')
  assert.equal(Object.keys(readMetrics(response).values).length, 48)
})

test('经营概况自定义区间无请求，才从同一销售类型的快捷周期 GET 补取原区间', async t => {
  const { actions, requests, response } = await run(t)
  assert.equal(actions.length, 5)
  assert.equal(actions[4], '近1天')
  assert.deepEqual(requests.map(r => r.ui), [true, true, true, false])
  assert.deepEqual(requests[3].params, { ...target, fixture: 'PRIVATE-source' })
  assert.deepEqual(Object.fromEntries(new URL(response.request.url).searchParams), target)
  assert.deepEqual(response.selectedKeys, keys)
  const { values } = readMetrics(response)
  assert.equal(Object.keys(values).length, 48)
  assert.equal(values.income_amt, '91')
})

test('经营概况已发出匹配请求，慢响应返回 HTTP 403 时保留失败并且不触发备用周期', async t => {
  const { actions, requests, response } = await run(t, { cacheHit: false })
  assert.equal(actions.length, 4)
  assert.deepEqual(requests, [{ ui: true, params: { ...target, fixture: 'PRIVATE-original' } }])
  assert.equal(response.status, 403)
})

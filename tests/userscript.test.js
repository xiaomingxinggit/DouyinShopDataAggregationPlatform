const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { webcrypto } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')
const { test } = require('node:test')
const { runInNewContext } = require('node:vm')

const origin = 'https://compass.jinritemai.com'
const accountPath = '/ecomauth/loginv1/get_account_info'
const metricPath = '/compass_api/shop/common/homepage/core_index_v3'
const productPage = '/shop/commodity/product-list'
const productPath = '/compass_api/shop/product/product/product_list'
const dataRangePath = '/compass_api/config_center/data_range_v2'
const productConfigPath = '/compass_api/config_center/shop/index_config'
const source = readFileSync(join(__dirname, '../frontend/src/compass_collector.user.js'), 'utf8')
const firstShop = { id: '10001', name: '测试店' }

function jsonResponse(value) {
  return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
}

function realm(path, parent) {
  const messages = []
  const timers = []
  const state = { shop: firstShop, payCount: 0, nextMetric: null }
  const rootAttributes = new Map()
  const window = {
    location: new URL(path, origin),
    document: {
      documentElement: {
        getAttribute: key => rootAttributes.get(key) ?? null,
        setAttribute: (key, value) => rootAttributes.set(key, value),
      },
      addEventListener() {},
      querySelector: selector => selector.includes('userName-')
        ? { textContent: state.shop.name, getClientRects: () => [1] } : null,
    },
    setInterval(callback) { timers.push(callback) },
    addEventListener(type, callback) { if (type === 'message') messages.push(callback) },
    fetch(address) {
      const route = new URL(address, origin).pathname
      if (route === accountPath) {
        return Promise.resolve(jsonResponse({ data: {
          account_id: state.shop.id, account_name: state.shop.name, token: 'test-account-material',
        } }))
      }
      const deferred = state.nextMetric
      state.nextMetric = null
      return deferred ?? Promise.resolve(jsonResponse({ data: { pay_cnt: state.payCount, access_token: 'test-response-material' } }))
    },
  }
  window.top = parent?.window ?? window
  window.self = window
  return { window, messages, timers, state }
}

function install(window, post, storage, clock = Date) {
  runInNewContext(source, {
    window, unsafeWindow: window, GM_xmlhttpRequest: post,
    Date: clock, URL, URLSearchParams, AbortSignal, TextEncoder, TextDecoder, crypto: webcrypto, console,
    setTimeout, clearTimeout, setInterval: window.setInterval,
    ...(storage && {
      GM_getValue: (key, fallback) => storage.get(key) ?? fallback,
      GM_setValue: (key, value) => storage.set(key, value),
      GM_listValues: () => [...storage.keys()],
      GM_deleteValue: key => storage.delete(key),
    }),
  })
}

async function until(check, attempts = 60) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (check()) return
    await wait(5)
  }
  assert.fail('Timed out waiting for the userscript to publish its queued response')
}

function recordUploads(window) {
  const uploads = []
  install(window, request => {
    assert.equal(request.anonymous, true)
    assert.equal(request.headers['X-Compass-Collector'], '1')
    uploads.push(JSON.parse(request.data))
    queueMicrotask(() => request.onload({ status: 200, finalUrl: request.url, responseText: '{"status":"ok"}' }))
  })
  return uploads
}

test('reports only scoped business responses from same-origin frames and shop subpages', async () => {
  const top = realm('/shop')
  const child = realm('/embedded-metrics', top)
  top.window.postMessage = (data, target) => {
    assert.equal(target, origin)
    for (const deliver of top.messages) deliver({ origin, source: child.window, data })
  }
  const uploads = recordUploads(top.window)
  install(child.window, () => assert.fail('A child frame must use the queue in the top script'))

  const indexSelected = Array.from({ length: 48 }, (_, index) => `compass_metric_fixture_${index}`).join(',')
  const query = new URLSearchParams({ date_type: '20', begin_date: '2026/12/10 00:00:00', index_selected: indexSelected, msToken: 'test-request-material' })
  const response = await child.window.fetch(`${metricPath}?${query}`)
  assert.equal((await response.json()).data.pay_cnt, 0)
  await wait(10)
  assert.equal(uploads.length, 0)

  await top.window.fetch(accountPath)
  const events = () => uploads.flatMap(batch => batch.events ?? [])
  await until(() => events().some(event => event.path === metricPath))
  assert.deepEqual(uploads.find(batch => batch.events?.some(event => event.path === metricPath)).shop, firstShop)
  const captured = events().find(event => event.path === metricPath)
  assert.deepEqual(captured.data, { data: { pay_cnt: 0 } })
  assert.deepEqual(captured.queryKeys.sort(), ['begin_date', 'date_type', 'index_selected'])
  assert.deepEqual(captured.query, { date_type: '20', begin_date: '2026/12/10 00:00:00', index_selected: indexSelected })
  assert.doesNotMatch(JSON.stringify(uploads), /test-(?:account|response|request)-material/)

  const oldFetch = child.window.fetch
  child.window.fetch = (...args) => oldFetch(...args)
  for (const refresh of child.timers) refresh()
  await child.window.fetch(metricPath)
  await until(() => events().filter(event => event.path === metricPath).length === 2)

  top.window.location.pathname = '/shop/other'
  await child.window.fetch(metricPath)
  await until(() => events().filter(event => event.path === metricPath).length === 3)

  const trail = '/compass_api/shop/common/homepage/core_trend_v3'
  const series = 'x'.repeat(256 * 1024)
  child.state.nextMetric = Promise.resolve(jsonResponse({ data: { series } }))
  await child.window.fetch(metricPath)
  await until(() => events().some(event => event.data?.data?.series))
  assert.equal(events().find(event => event.data?.data?.series).data.data.series, series)

  await child.window.fetch(trail)
  await child.window.fetch('/compass_api/config_center/pc/common_libra')
  top.window.location.pathname = '/shopper'
  await child.window.fetch(metricPath)
  await wait(15)
  assert.equal(events().length, 4)
})

test('captures passive product-list fetch and XHR only in the product page scope', async () => {
  const top = realm(productPage)
  const child = realm('/embedded-products', top)
  top.window.postMessage = (data, target) => {
    assert.equal(target, origin)
    for (const deliver of top.messages) deliver({ origin, source: child.window, data })
  }
  top.window.XMLHttpRequest = class extends EventTarget {
    open(_method, url) { this.responseURL = new URL(url, origin).href }
    send() {
      this.readyState = 4
      this.status = 200
      this.responseText = JSON.stringify({ data: { index_group_list: [] } })
      this.dispatchEvent(new Event('loadend'))
    }
  }
  const uploads = recordUploads(top.window)
  install(child.window, () => assert.fail('A child frame must use the top queue'))
  await top.window.fetch(accountPath)

  const query = {
    begin_date: '2026/12/10', end_date: '2026/12/10', page_no: '2', page_size: '10',
    sale_type: '1', content_type: '2', product_tab: '0', index_selected: 'pay_amt',
  }
  const request = `${productPath}?${new URLSearchParams({
    ...query, shop_id: firstShop.id, msToken: 'fixture-secret', key_word: 'fixture-private-search',
  })}`
  const row = { cell_info: { product_info: { product_id_value: { value: { value: '123456789012345678' } } },
    pay_amt: { index_values: { value: { value: 0, unit: 3 } } } } }
  child.state.nextMetric = Promise.resolve(jsonResponse({ data: [{ ...row, access_token: 'fixture-secret' }], page_result: { total: 12 } }))
  const response = await child.window.fetch(request)
  assert.equal((await response.json()).data[0].access_token, 'fixture-secret')
  await top.window.fetch(`${dataRangePath}?${new URLSearchParams({ data_type: 'shop_product_list', path: productPage })}`)
  const xhr = new top.window.XMLHttpRequest()
  xhr.open('GET', `${productConfigPath}?scene_identity=shop_product_list_index_with_ad`)
  xhr.send()

  const events = () => uploads.flatMap(batch => batch.events ?? [])
  await until(() => events().length >= 3)
  assert.deepEqual(events().map(event => event.path).sort(), [productPath, dataRangePath, productConfigPath].sort())
  assert.ok(uploads.every(batch => batch.shop.id === firstShop.id))
  const product = events().find(event => event.path === productPath)
  assert.deepEqual(product.query, query)
  assert.deepEqual(product.data, { data: [row], page_result: { total: 12 } })
  assert.deepEqual(events().find(event => event.path === dataRangePath).query, { data_type: 'shop_product_list', path: productPage })
  assert.equal(events().find(event => event.path === productConfigPath).transport, 'xhr')
  assert.doesNotMatch(JSON.stringify(uploads), /fixture-secret|fixture-private-search/)

  await child.window.fetch(`https://example.org${request}`)
  await child.window.fetch(request, { method: 'POST' })
  await top.window.fetch(`${dataRangePath}?data_type=another_list`)
  await top.window.fetch(`${productConfigPath}?scene_identity=another_scene`)
  top.window.location.pathname = '/shop/commodity/other'
  await child.window.fetch(request)
  await wait(15)
  assert.equal(events().length, 3)
})

test('never archives a late store response under the next shop identity', async () => {
  const top = realm('/shop')
  const uploads = recordUploads(top.window)
  const counts = shop => uploads.filter(batch => batch.shop?.id === shop.id)
    .flatMap(batch => batch.events.filter(event => event.path === metricPath))
    .map(event => event.data.data.pay_cnt)

  await top.window.fetch(accountPath)
  await top.window.fetch(metricPath)
  await until(() => counts(firstShop).includes(0))

  let finishOld
  top.state.nextMetric = new Promise(resolve => { finishOld = resolve })
  const oldRequest = top.window.fetch(metricPath)

  const nextShop = { id: '10002', name: '第二家测试店' }
  top.state.shop = nextShop
  top.state.payCount = 22
  await top.window.fetch(accountPath)
  await top.window.fetch(metricPath)
  await until(() => counts(nextShop).includes(22))

  finishOld(jsonResponse({ data: { pay_cnt: 91 } }))
  await oldRequest
  await wait(20)
  assert.deepEqual(counts(nextShop), [22])
})

test('submits a resumed three-shop summary only after the selected captures are synchronized', async () => {
  const jobKey = 'compass-collector-shop-job'
  const modeKey = 'compass-collector-sync-mode'
  const runId = webcrypto.randomUUID()
  const summaryKey = 'compass-collector-summary:' + runId
  const shops = [firstShop, { id: '10002', name: '第二家测试店' }, { id: '10003', name: '第三家测试店' }]
  const period = { date_type: '999', begin_date: '2026/01/01 00:00:00', end_date: '2026/01/03 00:00:00' }
  const storage = new Map([[modeKey, 'manual']])
  const previousCaptures = shops.slice(0, 2).map(shop => {
    const event = {
      id: webcrypto.randomUUID(), path: metricPath, host: new URL(origin).hostname, method: 'GET',
      recordedAt: new Date().toISOString(), transport: 'fetch', status: 200, query: period, data: { data: { pay_cnt: 0 } },
    }
    storage.set('compass-collector-core-event:' + event.id, { shop, json: JSON.stringify(event) })
    return { shopId: shop.id, eventId: event.id }
  })
  const session = new Map([[jobKey, JSON.stringify({
    id: runId, range: 'custom', period, targets: shops, index: 2, navigation: 'previous-document',
    expiresAt: Date.now() + 60_000, incomplete: [], captures: previousCaptures,
  })]])

  const manual = realm('/shop')
  manual.window.sessionStorage = {
    getItem: key => session.get(key), setItem: (key, value) => session.set(key, value), removeItem: key => session.delete(key),
  }
  manual.state.shop = shops[2]
  manual.state.nextMetric = Promise.resolve(jsonResponse({ data: { module_data: { homepage_core_index: {
    compass_general_multi_index_card_value: { data: [{ pay_cnt: { value: 0 } }] },
  } } } }))
  const manualUploads = []
  install(manual.window, request => manualUploads.push(request.url), storage)
  await manual.window.fetch(accountPath)
  await until(() => storage.has(summaryKey), 500)
  assert.deepEqual(manualUploads, [])
  assert.equal(session.has(jobKey), false)
  const cachedSummary = JSON.parse(JSON.stringify(storage.get(summaryKey)))
  assert.equal(cachedSummary.id, runId)
  assert.equal(cachedSummary.range, '自定义')
  assert.deepEqual(cachedSummary.captures.slice(0, 2), previousCaptures)

  storage.set(modeKey, 'auto')
  const uploads = []
  function startPage(summaryStatus) {
    const page = realm('/shop')
    install(page.window, request => {
      const endpoint = new URL(request.url).pathname.split('/').at(-1)
      uploads.push({ endpoint, body: JSON.parse(request.data) })
      queueMicrotask(() => request.onload({
        status: endpoint === 'summary' ? summaryStatus : 200, finalUrl: request.url, responseText: '{"status":"ok"}',
      }))
    }, storage)
    for (const tick of page.timers) tick()
  }

  startPage(503)
  await until(() => uploads.length === 4)
  assert.deepEqual(uploads.map(upload => upload.endpoint), ['events', 'events', 'events', 'summary'])
  assert.deepEqual(uploads[3].body, cachedSummary)
  assert.deepEqual(cachedSummary.captures, uploads.slice(0, 3).map(({ body }) => ({
    shopId: body.shop.id, eventId: body.events[0].id,
  })))
  assert.equal(storage.has(summaryKey), true)

  startPage(200)
  await until(() => !storage.has(summaryKey))
  assert.deepEqual(uploads.slice(4), [{ endpoint: 'summary', body: cachedSummary }])
})

test('runs an overdue timed capture once after reload and leaves an active capture alone', async () => {
  const scheduleKey = 'compass-collector-schedule'
  const jobKey = 'compass-collector-shop-job'
  const minutes = 2
  const interval = minutes * 60_000
  let now = Date.UTC(2026, 11, 11, 2)
  const nextAt = now + interval
  const clock = class extends Date { static now() { return now } }
  const testShops = [firstShop.name, '测试乙店', '测试丙店']
  const modal = '#ecom-login-account-modal'

  async function openOverview(session) {
    const page = realm('/shop')
    const { document, location } = page.window
    const querySelector = document.querySelector
    const visible = () => [1]
    document.querySelector = selector => selector === modal ? { getClientRects: visible } : querySelector(selector)
    document.querySelectorAll = selector => selector.startsWith(modal + ' ')
      ? testShops.map(name => ({ getClientRects: visible, querySelector: () => ({ textContent: name }) })) : []
    page.window.sessionStorage = {
      getItem: key => session.get(key), setItem: (key, value) => session.set(key, value), removeItem: key => session.delete(key),
    }
    let reloads = 0
    location.reload = () => { reloads++ }
    install(page.window, () => {}, new Map(), clock)
    await page.window.fetch(accountPath)
    await wait(10)
    return { tick: () => page.timers.forEach(callback => callback()), reloads: () => reloads }
  }

  const session = new Map([[scheduleKey, JSON.stringify({ minutes, nextAt })]])
  const opening = await openOverview(session)
  opening.tick()
  await wait(10)
  assert.equal(session.has(jobKey), false)
  assert.equal(JSON.parse(session.get(scheduleKey)).nextAt, nextAt)

  const reloaded = await openOverview(session)
  now = nextAt + 3 * interval + 10
  await until(() => {
    reloaded.tick()
    return reloaded.reloads() === 1
  })
  const job = JSON.parse(session.get(jobKey))
  const nextDeadline = now + interval
  assert.deepEqual(job.targets.map(shop => shop.name), testShops)
  assert.equal(JSON.parse(session.get(scheduleKey)).nextAt, nextDeadline)

  now = nextDeadline + 1
  reloaded.tick()
  await wait(10)
  assert.equal(reloaded.reloads(), 1)
  assert.equal(JSON.parse(session.get(jobKey)).id, job.id)
  assert.equal(JSON.parse(session.get(scheduleKey)).nextAt, nextDeadline)

  const disabled = new Map([[scheduleKey, JSON.stringify({ minutes, nextAt: null })]])
  const inactive = await openOverview(disabled)
  inactive.tick()
  await wait(10)
  assert.equal(inactive.reloads(), 0)
  assert.equal(disabled.has(jobKey), false)
  assert.equal(JSON.parse(disabled.get(scheduleKey)).nextAt, null)
})

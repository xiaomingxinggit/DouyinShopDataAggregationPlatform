const assert = require('node:assert/strict')
const { once } = require('node:events')
const { mkdir, mkdtemp, rm, rmdir, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { TextDecoder } = require('node:util')
const { test } = require('node:test')
const { createCollectorServer } = require('../backend/src/collector/server')

const shop = { id: '10001', name: '测试店' }
const secondShop = { id: '10002', name: '第二家店' }
const thirdShop = { id: '10003', name: '第三家店' }

function event(overrides = {}) {
  return {
    id: randomUUID(),
    recordedAt: '2026-12-11T08:00:00.000Z',
    transport: 'fetch',
    method: 'GET',
    host: 'compass.jinritemai.com',
    path: '/compass_api/shop/common/homepage/core_index_v3',
    status: 200,
    ...overrides,
  }
}

async function listen(databasePath, webDirectory) {
  const collector = createCollectorServer({ databasePath, webDirectory })
  collector.server.listen(0, '127.0.0.1')
  await once(collector.server, 'listening')
  return { ...collector, origin: `http://127.0.0.1:${collector.server.address().port}` }
}

function post(origin, events, options = {}) {
  return postJson(origin, 'events', { shop: options.shop ?? shop, events }, options.headers)
}

function postJson(origin, route, payload, headers = {}) {
  return fetch(`${origin}/api/compass/${route}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Compass-Collector': '1',
      Origin: 'https://compass.jinritemai.com',
      ...headers,
    },
    body: JSON.stringify(payload),
  })
}

async function subscribe(origin) {
  const response = await fetch(`${origin}/api/compass/stream`, { signal: AbortSignal.timeout(5000) })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /^text\/event-stream/)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  return async function readStatus() {
    while (!buffer.includes('\n\n')) {
      const { value, done } = await reader.read()
      assert.equal(done, false)
      buffer += decoder.decode(value, { stream: true })
    }
    const boundary = buffer.indexOf('\n\n')
    const message = buffer.slice(0, boundary)
    buffer = buffer.slice(boundary + 2)
    assert.match(message, /^event: status\n/)
    return JSON.parse(message.split('\n').find(line => line.startsWith('data: ')).slice(6))
  }
}

test('archives core overview JSON for 3 shops across restarts and batch retries', async () => {
  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'compass-collector-'))
  const databasePath = join(temporaryDirectory, 'compass.sqlite')
  const assets = join(temporaryDirectory, 'assets')
  const htmlFile = join(temporaryDirectory, 'index.html')
  const assetFile = join(assets, 'index-test.js')
  let collector
  try {
    await mkdir(assets)
    await writeFile(htmlFile, '<title>罗盘采集总控</title><script type="module" src="/assets/index-test.js"></script>')
    await writeFile(assetFile, 'export const fixture = true')
    collector = await listen(databasePath, temporaryDirectory)
    const indexSelected = Array.from({ length: 48 }, (_, index) => `compass_metric_fixture_${index}`).join(',')
    assert.ok(indexSelected.length > 1024)
    const metric = event({
      query: { begin_date: '2026/12/10 00:00:00', end_date: '2026/12/10 00:00:00', date_type: '20', operate_type: '0', index_selected: indexSelected, msToken: 'test-material' },
      data: { st: 0, data: { pay_cnt: 0, access_token: 'example-token' } },
    })
    const largeCore = event({ recordedAt: '2026-12-11T07:00:00.000Z', data: { data: { sample: 'x'.repeat(256 * 1024) } } })
    const olderCore = event({
      recordedAt: '2026-12-11T06:00:00.000Z',
      query: { date_type: '100', begin_date: '2026/12/05 00:00:00', end_date: '2026/12/10 00:00:00', activity_id: '12345678901234' },
      data: { data: { pay_cnt: 1 } },
    })
    const trend = event({ path: '/compass_api/shop/common/homepage/core_trend_v3', data: { data: { series: [] } } })
    const summary = event({ path: '/compass_api/shop/common/homepage/summary_core_index_v3', data: { data: { cost_amt: 300 } } })
    const metricConfig = event({ path: '/compass_api/config_center/shop/metric_config', data: { units: { pay_cnt: 'count' } } })
    const account = event({ path: '/ecomauth/loginv1/get_account_info', data: { ignored: 'example-account' } })
    const script = event({ transport: 'resource', host: 'example.org', path: '/main.js', status: null, data: { ignored: true } })
    const batch = [metric, largeCore, account, script, trend, summary, metricConfig, olderCore]
    const readStatus = await subscribe(collector.origin)
    assert.deepEqual(await readStatus(), { shop: null, shops: [], total: 0, withData: 0, businessCount: 0 })

    const rejected = await post(collector.origin, batch, { headers: { Origin: 'https://example.org' } })
    assert.equal(rejected.status, 403)
    const authorizedShops = [shop, secondShop, thirdShop]
    const enrolled = await postJson(collector.origin, 'shops', { shops: authorizedShops })
    assert.deepEqual(await enrolled.json(), { status: 'ok', applied: 3 })
    assert.deepEqual((await readStatus()).shops.map(({ id, businessCount }) => [id, businessCount]),
      authorizedShops.map(({ id }) => [id, 0]))

    const first = await post(collector.origin, batch)
    assert.equal(first.status, 200)
    assert.deepEqual(await first.json(), { status: 'ok', received: 8, applied: 3, ignored: 5 })
    assert.equal((await readStatus()).businessCount, 3)
    const duplicate = await post(collector.origin, batch)
    assert.deepEqual(await duplicate.json(), { status: 'ok', received: 8, applied: 0, ignored: 5 })
    for (const [target, orderCount] of [[secondShop, 20], [thirdShop, 30]]) {
      const response = await post(collector.origin, [event({ data: { data: { pay_cnt: orderCount } } })], { shop: target })
      assert.equal(response.status, 200)
      assert.equal((await response.json()).applied, 1)
    }
    await collector.close()
    collector = await listen(databasePath, temporaryDirectory)
    const status = await (await fetch(`${collector.origin}/api/compass/status`)).json()
    assert.deepEqual(status.shops, [
      { ...shop, total: 3, withData: 3, businessCount: 3 },
      { ...secondShop, total: 1, withData: 1, businessCount: 1 },
      { ...thirdShop, total: 1, withData: 1, businessCount: 1 },
    ])
    const { events } = await (await fetch(`${collector.origin}/api/compass/events`)).json()
    const saved = events.find(record => record.id === metric.id)
    assert.deepEqual(saved.data, { st: 0, data: { pay_cnt: 0 } })
    assert.deepEqual(saved.query, { begin_date: '2026/12/10 00:00:00', end_date: '2026/12/10 00:00:00', date_type: '20', operate_type: '0', index_selected: indexSelected })
    assert.deepEqual(events.filter(record => record.shopId === shop.id).map(record => record.id), [olderCore.id, largeCore.id, metric.id])
    assert.deepEqual(events.find(record => record.id === largeCore.id).data, largeCore.data)
    assert.deepEqual(events.find(record => record.id === olderCore.id).query, olderCore.query)

    const operations = await (await fetch(`${collector.origin}/api/compass/operation-status`)).json()
    assert.equal(operations.shop, null)
    assert.deepEqual(operations.latestCore.map(({ shopId, data }) => [shopId, data.pay_cnt]),
      [[shop.id, 0], [secondShop.id, 20], [thirdShop.id, 30]])
    assert.deepEqual(operations.latestCore[0].query, saved.query)
    const recent = await (await fetch(`${collector.origin}/api/compass/operation-status?shopId=${shop.id}&limit=2`)).json()
    assert.deepEqual(recent.shop, shop)
    assert.deepEqual(recent.latestCore.map(record => record.shopId), [shop.id])
    assert.deepEqual(recent.events.map(record => record.id), [olderCore.id, largeCore.id])
    assert.match(recent.nextBefore, /^\d+$/)
    const older = await (await fetch(`${collector.origin}/api/compass/operation-status?shopId=${shop.id}&limit=2&before=${recent.nextBefore}`)).json()
    assert.deepEqual(older.events.map(record => record.id), [metric.id])
    assert.equal(older.nextBefore, null)
    const external = await fetch(`${collector.origin}/api/compass/operation-status`, { headers: { Origin: 'https://example.org' } })
    assert.equal(external.status, 403)

    const dashboard = await fetch(collector.origin)
    assert.equal(dashboard.status, 200)
    assert.equal(dashboard.headers.get('x-compass-service'), 'douyin-shop-data-aggregation-platform')
    const html = await dashboard.text()
    assert.match(html, /罗盘采集总控/)
    const asset = await fetch(`${collector.origin}/assets/index-test.js`)
    assert.equal(asset.status, 200)
    assert.match(asset.headers.get('content-type'), /^text\/javascript/)
    assert.equal(await asset.text(), 'export const fixture = true')

    const install = await fetch(`${collector.origin}/compass_collector.user.js`)
    assert.equal(install.status, 200)
    assert.match(await install.text(), /@run-at\s+document-start/)
  } finally {
    await collector?.close()
    for (const suffix of ['', '-shm', '-wal']) await rm(databasePath + suffix, { force: true })
    for (const file of [htmlFile, assetFile]) await rm(file, { force: true })
    await rmdir(assets)
    await rmdir(temporaryDirectory)
  }
})

test('archives product-list responses by shop without changing operation summaries', async () => {
  const collector = await listen(':memory:')
  const productPath = '/compass_api/shop/product/product/product_list'
  const dataRangePath = '/compass_api/config_center/data_range_v2'
  const configPath = '/compass_api/config_center/shop/index_config'
  const core = event({ data: { data: { pay_cnt: 7 } } })
  const query = {
    begin_date: '2026/12/10', end_date: '2026/12/10', page_no: '2', page_size: '10',
    sale_type: '1', content_type: '2', product_tab: '0', index_selected: 'pay_amt',
  }
  const cellInfo = { product_info: { product_id_value: { value: { value: '123456789012345678' } } },
    pay_amt: { index_values: { value: { value: 0, unit: 3 } } } }
  const listed = event({ path: productPath, recordedAt: '2026-12-11T09:00:00.000Z',
    query: { ...query, key_word: 'fixture-private-search', msToken: 'fixture-secret' },
    data: { data: [{ cell_info: { ...cellInfo, cookie: 'fixture-secret' } }], page_result: { total: 12 } } })
  const dates = event({ path: dataRangePath, query: { data_type: 'shop_product_list', path: '/shop/commodity/product-list' }, data: { data: {} } })
  const config = event({ path: configPath, query: { scene_identity: 'shop_product_list_index_with_ad' },
    data: { data: { index_group_list: [] } } })
  const otherShopList = event({ path: productPath, data: { data: [], page_result: { total: 0 } } })

  async function read(route) {
    const response = await fetch(`${collector.origin}/api/compass/${route}`)
    assert.equal(response.status, 200)
    return response.json()
  }

  try {
    const accepted = await post(collector.origin, [core, listed, dates, config,
      event({ path: productPath, method: 'POST', data: { data: [] } }),
      event({ path: productPath, host: 'example.org', data: { data: [] } }),
      event({ path: dataRangePath, query: { data_type: 'another_list' }, data: { data: {} } }),
      event({ path: configPath, query: { scene_identity: 'another_scene' }, data: { data: {} } }),
    ])
    assert.deepEqual(await accepted.json(), { status: 'ok', received: 8, applied: 4, ignored: 4 })
    assert.equal((await (await post(collector.origin, [otherShopList], { shop: secondShop })).json()).applied, 1)

    const all = await read('events')
    assert.equal(all.events.length, 5)
    const status = await read('status')
    assert.equal(status.total, 5)
    assert.equal(status.withData, 5)
    assert.equal(status.businessCount, 1)
    const first = await read(`events?kind=products&shopId=${shop.id}&limit=1`)
    assert.deepEqual(first.events.map(record => record.id), [config.id])
    assert.match(first.nextBefore, /^\d+$/)
    const rest = await read(`events?kind=products&shopId=${shop.id}&before=${first.nextBefore}`)
    assert.deepEqual(rest.events.map(record => record.id), [dates.id, listed.id])
    assert.equal(rest.nextBefore, null)
    assert.deepEqual(rest.events.find(record => record.id === dates.id).query, dates.query)
    const saved = rest.events.find(record => record.id === listed.id)
    assert.equal(saved.shopId, shop.id)
    assert.deepEqual(saved.query, query)
    assert.deepEqual(saved.data, { data: [{ cell_info: cellInfo }], page_result: { total: 12 } })
    assert.doesNotMatch(JSON.stringify(all), /fixture-secret|fixture-private-search/)

    const overview = await read('events?kind=overview')
    assert.deepEqual(overview.events.map(record => record.id), [core.id])
    const operations = await read('operation-status')
    assert.deepEqual(operations.events.map(record => record.id), [core.id])
    assert.deepEqual(operations.latestCore.map(({ shopId, data }) => [shopId, data.pay_cnt]), [[shop.id, 7]])
    const push = await read('summary/manual')
    assert.equal(push.preview, null)
    const invalid = await fetch(`${collector.origin}/api/compass/events?kind=unsupported`)
    assert.equal(invalid.status, 400)
  } finally {
    await collector.close()
  }
})

test('shows each shop’s latest successful product-list page in the product dashboard', async () => {
  const collector = await listen(':memory:')
  const productPath = '/compass_api/shop/product/product/product_list'
  const older = event({ path: productPath, data: { data: [], page_result: { total: 0 } } })
  const newest = event({ path: productPath, recordedAt: '2026-12-11T09:00:00.000Z',
    query: { page_no: '2', page_size: '10' },
    data: { st: '0', data: [{ cell_info: { pay_cnt: { index_values: { value: { value: 0, unit: 5 } } } } }],
      page_result: { page_no: 2, page_size: 10, total: 11 } } })
  const empty = event({ path: productPath, recordedAt: '2026-12-11T10:00:00.000Z',
    data: { data: [], page_result: { total: 0 } } })
  const rejectedAt = '2026-12-11T11:00:00.000Z'
  const invalidProductList = [
    event({ path: productPath, recordedAt: rejectedAt, status: 500, data: empty.data }),
    event({ path: productPath, recordedAt: rejectedAt, data: { ...empty.data, st: 1 } }),
    event({ path: productPath, recordedAt: rejectedAt, data: { ...empty.data, page_result: [] } }),
    event({ path: '/compass_api/config_center/shop/index_config', recordedAt: rejectedAt,
      query: { scene_identity: 'shop_product_list_index_with_ad' }, data: { data: { index_group_list: [] } } }),
  ]

  try {
    assert.equal((await postJson(collector.origin, 'shops', { shops: [shop, secondShop, thirdShop] })).status, 200)
    assert.equal((await post(collector.origin, [newest, older, ...invalidProductList])).status, 200)
    assert.equal((await post(collector.origin, [event({ ...newest, id: randomUUID() }), empty], { shop: secondShop })).status, 200)

    const url = `${collector.origin}/api/compass/products`
    const response = await fetch(url)
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.deepEqual(result.shops.map(({ id, name }) => ({ id, name })), [shop, secondShop, thirdShop])
    assert.deepEqual(result.latestProducts, [
      { shopId: shop.id, recordedAt: newest.recordedAt, query: newest.query, data: newest.data },
      { shopId: secondShop.id, recordedAt: empty.recordedAt, data: empty.data },
    ])
    assert.deepEqual(result.events, [])
    assert.equal(result.nextBefore, null)
    assert.deepEqual((await (await fetch(`${url}?shopId=${secondShop.id}`)).json()).latestProducts, [result.latestProducts[1]])
    assert.deepEqual((await (await fetch(`${url}?shopId=${thirdShop.id}`)).json()).latestProducts, [])
    assert.equal((await fetch(`${url}?shopId=invalid`)).status, 400)
    assert.equal((await fetch(url, { headers: { Origin: 'https://example.org' } })).status, 403)
  } finally {
    await collector.close()
  }
})

test('migrates legacy archive events to the bound shop without showing unrelated captures as business data', async () => {
  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'compass-legacy-'))
  const databasePath = join(temporaryDirectory, 'compass.sqlite')
  let collector
  try {
    const legacy = new DatabaseSync(databasePath)
    try {
      legacy.exec(`
        CREATE TABLE shop_binding (slot INTEGER PRIMARY KEY, id TEXT NOT NULL, name TEXT NOT NULL);
        CREATE TABLE capture_events (sequence INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, event_json TEXT NOT NULL, has_data INTEGER NOT NULL);
      `)
      legacy.prepare('INSERT INTO shop_binding VALUES (1, ?, ?)').run(shop.id, shop.name)
      const metric = event({ data: { data: { pay_cnt: 12 } } })
      const resource = event({ path: '/index.js', host: 'example.org', transport: 'resource', status: null })
      const trend = event({ path: '/compass_api/shop/common/homepage/core_trend_v3', data: { data: { series: [1, 2] } } })
      const insert = legacy.prepare('INSERT INTO capture_events VALUES (?, ?, ?, ?)')
      insert.run(3, metric.id, JSON.stringify(metric), 1)
      insert.run(7, resource.id, JSON.stringify(resource), 0)
      insert.run(6, trend.id, JSON.stringify(trend), 1)
    } finally {
      legacy.close()
    }

    collector = await listen(databasePath)
    const history = await (await fetch(`${collector.origin}/api/compass/events?limit=1`)).json()
    assert.equal(history.nextBefore, '7')
    assert.equal(history.events[0].shopId, shop.id)
    assert.equal(history.events[0].path, '/index.js')
    const operations = await (await fetch(`${collector.origin}/api/compass/operation-status`)).json()
    assert.deepEqual(operations.shops, [{ ...shop, total: 3, withData: 2, businessCount: 1 }])
    assert.equal(operations.events.length, 1)
    assert.equal(operations.events[0].shopId, shop.id)
    assert.equal(operations.latestCore[0].data.pay_cnt, 12)
    await collector.close()

    collector = await listen(databasePath)
    const restarted = await (await fetch(`${collector.origin}/api/compass/status`)).json()
    assert.equal(restarted.total, 3)
  } finally {
    await collector?.close()
    for (const suffix of ['', '-shm', '-wal']) await rm(databasePath + suffix, { force: true })
    await rmdir(temporaryDirectory)
  }
})

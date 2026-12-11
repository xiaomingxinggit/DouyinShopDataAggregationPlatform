const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { EventEmitter, once } = require('node:events')
const { mkdtemp, rm, rmdir } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { test } = require('node:test')
const { setTimeout: wait } = require('node:timers/promises')
const { createCollectorServer } = require('../backend/src/collector/server')

const shops = [
  { id: '10001', name: '汇总测试甲店' },
  { id: '10002', name: '汇总测试乙店' },
  { id: '10003', name: '汇总测试丙店' },
]

function capture(orderCount, recordedAt = '2026-12-11T08:00:00.000Z') {
  const metrics = {
    pay_cnt: { index_value: { value: { value: orderCount, unit: 5 } } },
    settlement_amt_pay_time: { index_value: { value: { value: 12345, unit: 3 } } },
    refund_amt_rate: { index_value: { value: { value: 0.25, unit: 4 } } },
    product_show_ucnt: { index_value: { value: { value: 73, unit: 5 } } },
  }
  return {
    id: randomUUID(),
    recordedAt,
    transport: 'fetch',
    method: 'GET',
    host: 'compass.jinritemai.com',
    path: '/compass_api/shop/common/homepage/core_index_v3',
    status: 200,
    query: { date_type: '21', begin_date: '2026/12/04 00:00:00', end_date: '2026/12/10 00:00:00', operate_type: '0' },
    data: { st: 0, data: { module_data: {
      homepage_core_index: { compass_general_multi_index_card_value: { data: [metrics] } },
    } } },
  }
}

function productRow(name, id = '1234567890123456789') {
  return { cell_info: {
    product_info: {
      product_id_value: { value: { value: id } },
      product_name_value: { value: { value_str: name } },
    },
    pay_cnt: { index_values: { value: { value: 0, unit: 5 } } },
    pay_amt: { pay_amt_index_values: { index_values: { value: { value: 12345, unit: 3 } } } },
  } }
}

function productCapture(rows, recordedAt) {
  return {
    ...capture(0, recordedAt),
    path: '/compass_api/shop/product/product/product_list',
    query: { date_type: '2', begin_date: '2026/12/09 00:00:00', end_date: '2026/12/09 00:00:00', page_no: '1' },
    data: { st: '0', data: rows, page_result: { page_no: 1, total: rows.length } },
  }
}

async function listen(databasePath, sendSummary) {
  const collector = createCollectorServer({ databasePath, sendSummary })
  collector.server.listen(0, '127.0.0.1')
  await once(collector.server, 'listening')
  return { ...collector, origin: `http://127.0.0.1:${collector.server.address().port}` }
}

async function post(collector, route, payload, origin = 'https://compass.jinritemai.com') {
  const response = await fetch(`${collector.origin}/api/compass/${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Compass-Collector': '1', Origin: origin },
    body: JSON.stringify(payload),
  })
  await response.json()
  return response.status
}

function manualRequest(collector, { id, payload, origin = collector.origin, authorize = true } = {}) {
  const url = new URL('/api/compass/summary/manual', collector.origin)
  if (id) url.searchParams.set('id', id)
  const headers = { Origin: origin }
  if (payload) {
    headers['Content-Type'] = 'application/json'
    if (authorize) headers['X-Compass-Dashboard'] = '1'
  }
  return fetch(url, {
    method: payload ? 'POST' : 'GET', headers,
    body: payload && JSON.stringify(payload), signal: AbortSignal.timeout(3000),
  })
}

test('queues one DingTalk summary for the exact three archived shop captures', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'compass-summary-'))
  const databasePath = join(directory, 'compass.sqlite')
  const delivery = new EventEmitter()
  const messages = []
  const sendSummary = async content => {
    messages.push(content)
    delivery.emit('sent', content)
  }
  let collector
  try {
    collector = await listen(databasePath, sendSummary)
    const events = [0, 29, 41].map(count => capture(count))
    const job = {
      id: randomUUID(),
      range: '近7天',
      captures: shops.map((shop, index) => ({ shopId: shop.id, eventId: events[index].id })),
    }
    const [first, second, third] = job.captures
    for (const index of [0, 1]) {
      assert.equal(await post(collector, 'events', { shop: shops[index], events: [events[index]] }), 200)
    }
    assert.equal(await post(collector, 'summary', job), 409)
    const newer = capture(567, '2026-12-11T09:00:00.000Z')
    const otherPeriod = capture(890)
    otherPeriod.query.date_type = '23'
    otherPeriod.query.begin_date = '2026/11/11 00:00:00'
    assert.equal(await post(collector, 'events', { shop: shops[0], events: [newer] }), 200)
    assert.equal(await post(collector, 'events', { shop: shops[2], events: [events[2], otherPeriod] }), 200)
    assert.deepEqual(messages, [])

    const mismatched = [first, { ...second, eventId: third.eventId }, { ...third, eventId: second.eventId }]
    assert.equal(await post(collector, 'summary', { ...job, captures: mismatched }), 409)
    assert.equal(await post(collector, 'summary', { ...job, captures: [first, second, { ...third, shopId: first.shopId }] }), 400)
    assert.equal(await post(collector, 'summary', { ...job, captures: [first, second, { ...third, eventId: first.eventId }] }), 400)
    assert.equal(await post(collector, 'summary', { ...job, captures: [first, second, { ...third, eventId: otherPeriod.id }] }), 422)
    assert.equal(await post(collector, 'summary', job, 'https://example.org'), 403)
    assert.deepEqual(messages, [])

    const [[content], firstStatus, duplicateStatus] = await Promise.all([
      once(delivery, 'sent', { signal: AbortSignal.timeout(3000) }),
      post(collector, 'summary', job),
      post(collector, 'summary', job),
    ])
    assert.equal(firstStatus, 200)
    assert.equal(duplicateStatus, 200)
    assert.equal(await post(collector, 'summary', { ...job, captures: [{ ...first, eventId: newer.id }, second, third] }), 422)
    assert.match(content, /近7天/)
    assert.doesNotMatch(content, /567/)
    for (const [index, orderCount] of [0, 29, 41].entries()) {
      const section = content.split(`【${shops[index].name}】`)[1]?.split(/\n【/)[0]
      assert.ok(section, `报告缺少 ${shops[index].name}`)
      assert.match(section, new RegExp(`成交订单数[^\\n\\d]*${orderCount}(?:\\D|$)`))
      assert.match(section, /结算金额[^\n\d]*123\.45/)
      assert.match(section, /退款率（支付时间）[^\n\d]*25%/)
      assert.match(section, /商品曝光人数[^\n\d]*73(?:\D|$)/)
    }

    await collector.close()
    assert.deepEqual(messages, [content])
    collector = await listen(databasePath, sendSummary)
    assert.equal(await post(collector, 'summary', job), 200)
    assert.equal(await post(collector, 'summary', { ...job, id: randomUUID(), captures: [...job.captures].reverse() }), 200)
    await collector.close()
    assert.deepEqual(messages, [content])
  } finally {
    await collector?.close()
    for (const suffix of ['', '-shm', '-wal']) await rm(databasePath + suffix, { force: true })
    await rmdir(directory)
  }
})

test('requires an archived product list for every shop when the automatic summary supplies product references', async () => {
  const messages = []
  const delivery = new EventEmitter()
  const collector = await listen(':memory:', async content => {
    messages.push(content)
    delivery.emit('sent')
  })
  try {
    const coreEvents = shops.map((_, index) => capture(index))
    const productEvents = [productCapture([productRow('本轮甲店商品')]), productCapture([]), productCapture([])]
    const job = {
      id: randomUUID(), range: '近7天',
      captures: shops.map((shop, index) => ({ shopId: shop.id, eventId: coreEvents[index].id })),
      products: shops.map((shop, index) => ({ shopId: shop.id, eventId: productEvents[index].id })),
    }
    for (const [index, shop] of shops.entries()) {
      const events = index < 2 ? [coreEvents[index], productEvents[index]] : [coreEvents[index]]
      assert.equal(await post(collector, 'events', { shop, events }), 200)
    }

    const [first, second, third] = job.products
    assert.equal(await post(collector, 'summary', { ...job, products: [first, second] }), 400)
    assert.equal(await post(collector, 'summary', { ...job, products: [first, second, { ...third, shopId: '10004' }] }), 422)
    assert.equal(await post(collector, 'summary', job), 409)

    const product = productEvents[2]
    const wrongEvidence = [
      { ...product, status: 500 },
      { ...product, data: { ...product.data, st: 1 } },
      { ...product, data: { ...product.data, data: {} } },
      { ...product, data: { ...product.data, page_result: [] } },
      { ...product, path: '/compass_api/config_center/shop/index_config',
        query: { scene_identity: 'shop_product_list_index_with_ad' } },
    ].map(event => ({ ...event, id: randomUUID() }))
    assert.equal(await post(collector, 'events', { shop: shops[2], events: wrongEvidence }), 200)
    for (const event of wrongEvidence) {
      assert.equal(await post(collector, 'summary', { ...job, products: [first, second, { ...third, eventId: event.id }] }), 409)
    }
    assert.deepEqual(messages, [])

    assert.equal(await post(collector, 'events', { shop: shops[2], events: [product] }), 200)
    const newer = productCapture([productRow('后来的商品页')], '2026-12-11T09:00:00.000Z')
    assert.equal(await post(collector, 'events', { shop: shops[0], events: [newer] }), 200)
    assert.equal(await post(collector, 'summary', { ...job, products: [
      { ...first, eventId: second.eventId }, { ...second, eventId: first.eventId }, third,
    ] }), 409)
    await Promise.all([
      once(delivery, 'sent', { signal: AbortSignal.timeout(3000) }),
      post(collector, 'summary', job).then(status => assert.equal(status, 200)),
    ])
    assert.equal(await post(collector, 'summary', job), 200)
    assert.equal(messages.length, 1)
    assert.match(messages[0], /本轮甲店商品/)
    assert.match(messages[0], /1234567890123456789/)
    assert.match(messages[0], /123\.45/)
    assert.doesNotMatch(messages[0], /后来的商品页/)
  } finally {
    await collector.close()
  }
})

test('previews a complete archive and sends a manual copy once per request', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'compass-manual-summary-'))
  const databasePath = join(directory, 'compass.sqlite')
  const delivery = new EventEmitter()
  const manualSend = Promise.withResolvers()
  const messages = []
  const sendSummary = async content => {
    messages.push(content)
    delivery.emit('sending')
    if (messages.length === 2) await manualSend.promise
  }
  let collector
  try {
    collector = await listen(databasePath, sendSummary)
    const recent = capture(90, '2026-12-11T10:00:00.000Z')
    recent.query.date_type = '23'
    recent.query.begin_date = '2026/11/11 00:00:00'
    const events = [11, 22, 33].map(count => capture(count))
    for (const [index, event] of [events[0], events[1], recent].entries()) {
      assert.equal(await post(collector, 'events', { shop: shops[index], events: [event] }), 200)
    }
    const incomplete = await manualRequest(collector)
    assert.equal(incomplete.status, 200)
    assert.deepEqual(await incomplete.json(), { configured: true, preview: null })

    const latest = capture(77, '2026-12-11T09:00:00.000Z')
    const previewProduct = productCapture([productRow('手动预览里的商品')])
    assert.equal(await post(collector, 'events', { shop: shops[0], events: [latest, previewProduct] }), 200)
    assert.equal(await post(collector, 'events', { shop: shops[2], events: [events[2]] }), 200)
    const previewResponse = await manualRequest(collector)
    assert.equal(previewResponse.status, 200)
    const { configured, preview } = await previewResponse.json()
    assert.equal(configured, true)
    assert.equal(preview.range, '近7天')
    assert.equal(preview.query.begin_date, events[2].query.begin_date)
    assert.equal(preview.query.end_date, events[2].query.end_date)
    assert.deepEqual([...preview.captures].sort((a, b) => a.shopId.localeCompare(b.shopId)),
      shops.map((shop, index) => {
        const event = index === 0 ? latest : events[index]
        return { shopId: shop.id, shopName: shop.name, eventId: event.id, recordedAt: event.recordedAt, metricCount: 4 }
      }))
    assert.deepEqual(preview.products.map(({ shopId, eventId, productCount, pageNo }) => ({ shopId, eventId, productCount, pageNo })),
      [{ shopId: shops[0].id, eventId: previewProduct.id, productCount: 1, pageNo: 1 }])
    assert.equal(messages.length, 0)

    const job = {
      id: randomUUID(), range: preview.range,
      captures: preview.captures.map(({ shopId, eventId }) => ({ shopId, eventId })),
      products: preview.products.map(({ shopId, eventId }) => ({ shopId, eventId })),
    }
    assert.equal((await manualRequest(collector, { id: job.id })).status, 404)
    assert.equal((await manualRequest(collector, { payload: job, authorize: false })).status, 403)
    for (const origin of ['https://compass.jinritemai.com', `chrome-extension://${'a'.repeat(32)}`]) {
      assert.equal((await manualRequest(collector, { origin })).status, 403)
      assert.equal((await manualRequest(collector, { origin, payload: job })).status, 403)
    }
    assert.equal(messages.length, 0)

    const newerProduct = productCapture([productRow('预览之后的商品')], '2026-12-11T11:00:00.000Z')
    assert.equal(await post(collector, 'events', { shop: shops[0], events: [newerProduct] }), 200)

    await Promise.all([
      once(delivery, 'sending', { signal: AbortSignal.timeout(3000) }),
      post(collector, 'summary', { id: randomUUID(), range: job.range, captures: job.captures }).then(status => assert.equal(status, 200)),
    ])
    const [, first, retry] = await Promise.all([
      once(delivery, 'sending', { signal: AbortSignal.timeout(3000) }),
      manualRequest(collector, { payload: job }),
      manualRequest(collector, { payload: job }),
    ])
    for (const response of [first, retry, await manualRequest(collector, { id: job.id })]) {
      assert.equal(response.status, 200)
      assert.equal((await response.json()).status, 'queued')
    }
    assert.equal(messages.length, 2)
    assert.match(messages[1], /成交订单数[^\n\d]*77/)
    assert.doesNotMatch(messages[1], /成交订单数[^\n\d]*90/)
    assert.match(messages[1], /手动预览里的商品/)
    assert.doesNotMatch(messages[1], /预览之后的商品/)

    manualSend.resolve()
    await collector.close()
    collector = await listen(databasePath, sendSummary)
    for (const response of [await manualRequest(collector, { id: job.id }), await manualRequest(collector, { payload: job })]) {
      assert.equal(response.status, 200)
      assert.equal((await response.json()).status, 'sent')
    }
    await collector.close()
    assert.equal(messages.length, 2)
  } finally {
    manualSend.resolve()
    await collector?.close()
    for (const suffix of ['', '-shm', '-wal']) await rm(databasePath + suffix, { force: true })
    await rmdir(directory)
  }
})

test('resumes a split product report after a failed part without repeating acknowledged messages', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'compass-product-delivery-'))
  const databasePath = join(directory, 'compass.sqlite')
  const failed = Promise.withResolvers()
  const attempts = []
  let collector
  try {
    collector = await listen(databasePath, async content => {
      attempts.push(content)
      if (attempts.length === 2) {
        failed.resolve()
        throw new Error('stub transient failure')
      }
    })
    const job = { id: randomUUID(), range: '近7天', captures: [], products: [] }
    const productIds = []
    for (const [index, shop] of shops.entries()) {
      const core = capture(index)
      const rows = Array.from({ length: 24 }, (_, item) => {
        const id = `${shop.id}${String(item + 1).padStart(14, '0')}`
        productIds.push(id)
        return productRow(`商品 ${index + 1}-${item + 1} ${'型号规格'.repeat(26)}`, id)
      })
      const products = productCapture(rows)
      assert.equal(await post(collector, 'events', { shop, events: [core, products] }), 200)
      job.captures.push({ shopId: shop.id, eventId: core.id })
      job.products.push({ shopId: shop.id, eventId: products.id })
    }
    const first = await manualRequest(collector, { payload: job })
    assert.equal(first.status, 200)
    await Promise.race([failed.promise, wait(3000, undefined, { ref: false }).then(() => assert.fail('Split report did not reach the second part'))])
    assert.deepEqual(await (await manualRequest(collector, { id: job.id })).json(), { status: 'queued' })
    await collector.close()

    // Make the reserved failed part eligible immediately in this isolated database.
    const database = new DatabaseSync(databasePath)
    try {
      database.prepare('UPDATE capture_summaries SET available_at = 0 WHERE id = ?').run(job.id)
    } finally {
      database.close()
    }
    const resumed = []
    collector = await listen(databasePath, async content => { resumed.push(content) })
    for (let attempt = 0; attempt < 30; attempt++) {
      const response = await manualRequest(collector, { id: job.id })
      if ((await response.json()).status === 'sent') break
      await wait(10)
    }
    assert.deepEqual(await (await manualRequest(collector, { id: job.id })).json(), { status: 'sent' })
    assert.equal(resumed[0], attempts[1])
    assert.ok(resumed.every(message => message !== attempts[0]))
    assert.ok([attempts[0], ...resumed].every(message => message.length <= 3950))
    const delivered = [attempts[0], ...resumed].join('\n')
    for (const id of productIds) assert.equal(delivered.split(id).length, 2)
  } finally {
    await collector?.close()
    for (const suffix of ['', '-shm', '-wal']) await rm(databasePath + suffix, { force: true })
    await rmdir(directory)
  }
})

const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { EventEmitter, once } = require('node:events')
const { mkdtemp, rm, rmdir } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')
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

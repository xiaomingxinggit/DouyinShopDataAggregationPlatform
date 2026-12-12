import assert from 'node:assert/strict'
import test from 'node:test'
import { buildRequests, readMetrics, toCsv } from './report.mjs'

import { labels } from './metrics.mjs'

test('单日输出三个页面选择目标，不生成业务请求 URL', () => {
  assert.deepEqual(buildRequests('2026-12-10'), ['全店', '自营', '合作'].map((scope, i) => ({
    from: '2026-12-10', to: '2026-12-10', scope, operateType: String(i),
  })))
})

test('允许跨月 31 天和闰日，可以单独查询合作', () => {
  assert.deepEqual(buildRequests('2024-02-29', '2024-03-30', '合作'), [
    { from: '2024-02-29', to: '2024-03-30', scope: '合作', operateType: '2' },
  ])
})

test('请求前拒绝无效日期、倒序、超过 31 天、今日以及未知类型', () => {
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
  for (const args of [
    ['2026-02-29'], ['2026/12/10'], ['2026-12-10', '2026-12-09'],
    ['2026-11-09', '2026-12-10'], [today], ['2099-01-01'], ['2026-12-10', undefined, '全部商品'],
  ]) assert.throws(() => buildRequests(...args))
})

function example() {
  const keys = Object.keys(labels)
  const metrics = Object.fromEntries(keys.map(key => [key, { index_value: { value: { unit: 5, value: 0 } } }]))
  metrics.income_amt.index_value = { value: { unit: 3, value: 12345 }, last_value: { unit: 3, value: 888 } }
  metrics.refund_amt_rate.index_value.value = { unit: 4, value: 0.123456 }
  metrics.gpm.index_value.value = { unit: 3 }
  const card = { data: [metrics] }
  const response = { st: 0, data: { module_data: { homepage_core_index: { compass_general_multi_index_card_value: card } } } }
  return { metrics, response }
}

test('拒绝登录异常、错误业务状态、数据结构变化和指标丢失', () => {
  const { response, metrics } = example()
  for (const raw of ['<html>登录</html>', '{"st":-1}', '{"st":0}']) {
    assert.throws(() => readMetrics({ status: 200, body: raw }))
  }
  assert.throws(() => readMetrics({ status: 403, body: JSON.stringify(response) }), /403/)
  delete metrics.pay_cnt
  assert.throws(() => readMetrics({ status: 200, body: JSON.stringify(response) }), /pay_cnt/)
})

test('实时未出数的 unit 6 留空，不复用上期值或误记为零', () => {
  const { response, metrics } = example()
  metrics.received_refund_amt_rate_pay_time.index_value = {
    value: { unit: 6 }, last_value: { unit: 4, value: 0.075 },
  }
  metrics.settlement_amt_pay_time_7d.index_value.value = { unit: 6 }
  const report = readMetrics({ status: 200, body: JSON.stringify(response) })
  assert.equal(report.values.received_refund_amt_rate_pay_time, '')
  assert.equal(report.values.settlement_amt_pay_time_7d, '')
  assert.equal(report.values.pay_cnt, '0')
  assert.equal(Object.keys(report.values).length, 48)
  assert.ok(toCsv([{ scope: '全店', ...report }]).includes(',settlement_amt_pay_time_7d,\r\n'))
})

test('缺失值容器、错误结构和未知单位不能作为有效空值导出', () => {
  const { response, metrics } = example()
  for (const cell of [
    {}, { error: 'permission denied' }, { index_value: { value: 123 } },
    { index_value: { value: {} } }, { index_value: { value: { unit: 99 } } },
    { index_value: { value: { unit: 6, value: 0 } } },
    { index_value: { value: { unit: 5, value: 'unknown' } } },
  ]) {
    metrics.pay_cnt = cell
    assert.throws(() => readMetrics({ status: 200, body: JSON.stringify(response) }), /pay_cnt/)
  }
})

test('CSV 按列比较范围，区分元、百分比、零值与空值，JSON 保留上期字段', () => {
  const { response, metrics } = example()
  const shop = readMetrics({ status: 200, body: JSON.stringify(response) })
  metrics.income_amt.index_value.value.value = 100
  const partner = readMetrics({ status: 200, body: JSON.stringify(response) })
  assert.deepEqual(shop.response, example().response)
  const csv = toCsv([{ scope: '全店', ...shop }, { scope: '合作', ...partner }])
  const lines = csv.trimEnd().split('\r\n')
  assert.equal(lines.length, 49)
  assert.equal(lines[0], '\uFEFF指标,字段,全店,合作')
  assert.ok(lines.includes('成交金额,income_amt,123.45,1.00'))
  assert.ok(lines.includes('成交订单数,pay_cnt,0,0'))
  assert.ok(lines.includes('退款率（支付时间）,refund_amt_rate,12.35%,12.35%'))
  assert.ok(lines.includes('千次曝光用户支付金额,gpm,,'))
})

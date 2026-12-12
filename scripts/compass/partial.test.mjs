import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { parseReport } from './preview.mjs'
import { readMetrics, toCsv } from './report.mjs'
import { databasePath, listReports, readReportFiles, saveReport } from './storage.mjs'

const row = {
  income_amt: { index_value: { value: { unit: 3, value: 321 } } },
  pay_cnt: { index_value: { value: { unit: 5, value: 0 } } },
  refund_amt_rate: { index_value: { value: { unit: 4, value: 0.1234 } } },
  gpm: { index_value: { value: { unit: 3 } } },
  pay_amt: { index_value: { value: { unit: 99 } } },
  unknown: { raw: 'private' },
}
const body = JSON.stringify({ st: 0, data: { module_data: { homepage_core_index: {
  compass_general_multi_index_card_value: { data: [row] },
} } } })

test('按指标表顺序只解析页面已选的已知指标，保留空值与原始响应', () => {
  const selectedKeys = ['gpm', 'unknown', 'refund_amt_rate', 'income_amt', 'income_amt']
  const { response, values } = readMetrics({ status: 200, body, selectedKeys })
  assert.deepEqual(Object.entries(values), [['income_amt', '3.21'], ['refund_amt_rate', '12.34%'], ['gpm', '']])
  assert.deepEqual(response, JSON.parse(body))
})

test('已选指标缺失或单位异常时失败，没有选择信息时维持全量校验', () => {
  const read = selectedKeys => readMetrics({ status: 200, body, selectedKeys })
  assert.throws(() => read(['income_amt', 'net_pay_cnt']), /net_pay_cnt/)
  assert.throws(() => read(['pay_amt']), /pay_amt/)
  assert.throws(() => read(), /pay_amt/)
})

const metadata = {
  from: '2024-02-29', to: '2024-02-29', fetchedAt: '2024-03-01T01:02:03.456Z', shop: 'chikoku官方旗舰店',
}
const reports = [
  { scope: '合作', selectedKeys: ['unknown', 'pay_cnt', 'income_amt'], values: { income_amt: '3.21', pay_cnt: '0', gpm: 'private' } },
  { scope: '全店', selectedKeys: ['gpm', 'pay_cnt'], values: { pay_cnt: '12', gpm: '' } },
]
const csv = '\uFEFF店铺,指标,字段,合作,全店\r\n' +
  'chikoku官方旗舰店,成交金额,income_amt,3.21,\r\n' +
  'chikoku官方旗舰店,成交订单数,pay_cnt,0,12\r\n' +
  'chikoku官方旗舰店,千次曝光用户支付金额,gpm,,\r\n'

test('预览与 CSV 同序展示各销售类型已选指标的并集，未选单元格始终留空', () => {
  assert.equal(toCsv(reports, metadata.shop), csv)
  assert.deepEqual(parseReport({ ...metadata, reports }), {
    ...metadata, scopes: ['合作', '全店'], metricCount: 3,
    rows: [
      { label: '成交金额', values: ['3.21', ''] },
      { label: '成交订单数', values: ['0', '12'] },
      { label: '千次曝光用户支付金额', values: ['', ''] },
    ],
  })
})

test('拒绝无已知指标、非字符串数组和缺失的已选值，错误不包含原文', () => {
  const safe = error => error.message.includes('指标') && !error.message.includes('private')
  for (const selectedKeys of [[], null, 'pay_cnt', ['private', '__proto__'], ['pay_cnt', 1]]) {
    const invalid = [{ ...reports[0], selectedKeys }]
    assert.throws(() => readMetrics({ status: 200, body, selectedKeys }), safe)
    assert.throws(() => parseReport({ ...metadata, reports: invalid }), safe)
    assert.throws(() => toCsv(invalid), safe)
  }
  for (const values of [{}, { pay_cnt: '=private' }]) {
    const invalid = [{ scope: '全店', selectedKeys: ['pay_cnt'], values }]
    assert.throws(() => parseReport({ ...metadata, reports: invalid }), safe)
    assert.throws(() => toCsv(invalid), safe)
  }
})

test('历史摘要使用去重后的行数，下载保留未选空值，拒绝被篡改为缺失值的已选指标', async t => {
  const root = await mkdtemp(join(tmpdir(), 'compass-partial-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const id = '2024-02-29_2024-03-01T01-02-03.456Z_1'
  assert.equal(await saveReport(root, { ...metadata, reports }), id)
  assert.deepEqual(await listReports(root), [{ id, ...metadata, scopes: ['合作', '全店'], metricCount: 3 }])
  assert.equal((await readReportFiles(root, id)).csv, csv)
  const changed = structuredClone(reports)
  changed[1].selectedKeys.push('income_amt')
  const db = new DatabaseSync(databasePath(root))
  try {
    const update = db.prepare('UPDATE compass_reports SET report_json = ? WHERE id = ?')
    assert.equal(update.run(JSON.stringify({ ...metadata, reports: changed }), id).changes, 1)
  } finally {
    db.close()
  }
  await assert.rejects(readReportFiles(root, id))
  assert.deepEqual(await listReports(root), [])
})

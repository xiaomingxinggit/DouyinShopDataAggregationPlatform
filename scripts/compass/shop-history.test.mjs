import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { labels } from './metrics.mjs'
import { parseReport } from './preview.mjs'
import { reportId, toCsv } from './report.mjs'
import { databasePath, listReports, readReportFiles, saveReport } from './storage.mjs'

const shops = ['chikoku官方旗舰店', 'chikoku鞋类旗舰店', 'chikoku女鞋旗舰店']
const metadata = { from: '2024-02-29', to: '2024-03-01', fetchedAt: '2024-03-02T01:02:03.456Z' }
const legacyId = '2024-02-29_2024-03-01_2024-03-02T01-02-03.456Z'
const values = Object.fromEntries(Object.keys(labels).map(key => [key, '0']))
const reports = [{ scope: '全店', values }, { scope: '自营', values: { ...values, income_amt: '2.00' } }]

test('报表编号保留旧日期和时间格式，同一毫秒不同店铺按固定顺序加后缀', () => {
  assert.equal(reportId(metadata), legacyId)
  const day = { ...metadata, to: metadata.from }
  assert.equal(reportId(day), '2024-02-29_2024-03-02T01-02-03.456Z')
  assert.equal(reportId({ ...day, shop: shops[2] }), '2024-02-29_2024-03-02T01-02-03.456Z_3')
  assert.deepEqual(shops.map(shop => reportId({ ...metadata, shop })), [
    legacyId + '_1', legacyId + '_2', legacyId + '_3',
  ])
})

test('新报表在预览和 CSV 各行标明所属店铺，旧报表不补写店铺', () => {
  assert.ok(!Object.hasOwn(parseReport({ ...metadata, reports }), 'shop'))
  const legacy = toCsv(reports)
  assert.ok(legacy.startsWith('\uFEFF指标,字段,全店,自营\r\n成交金额,income_amt,0,2.00\r\n'))
  assert.ok(legacy.endsWith('千次曝光用户支付金额,gpm,0,0\r\n'))
  for (const shop of shops) {
    assert.equal(parseReport({ ...metadata, reports, shop }).shop, shop)
    const lines = toCsv(reports, shop).trimEnd().split('\r\n')
    assert.equal(lines.length, 49)
    assert.equal(lines[0], '\uFEFF店铺,指标,字段,全店,自营')
    assert.equal(lines[1], shop + ',成交金额,income_amt,0,2.00')
    assert.ok(lines.slice(1).every(line => line.startsWith(shop + ',')))
  }
})

test('拒绝非白名单店铺，不回显输入或把店名当作 CSV 内容', () => {
  const safe = error => error.message.includes('店铺') && !error.message.includes('private')
  for (const shop of [null, '', 1, [shops[0]], ' ' + shops[1], '=private', 'private']) {
    assert.throws(() => parseReport({ ...metadata, reports, shop }), safe)
    assert.throws(() => toCsv(reports, shop), safe)
    assert.throws(() => reportId({ ...metadata, shop }), safe)
  }
})

async function sandbox(t) {
  const root = await mkdtemp(join(tmpdir(), 'compass-shop-history-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('同一时刻采集的三家店与旧报表可并存，历史摘要、详情和下载对应同一家店', async t => {
  const root = await sandbox(t)
  assert.equal(await saveReport(root, { ...metadata, reports }), legacyId)
  for (const [i, shop] of shops.entries()) {
    const id = legacyId + '_' + (i + 1)
    assert.equal(await saveReport(root, { ...metadata, shop, reports }), id)
    const { detail, csv } = await readReportFiles(root, id)
    assert.equal(detail.shop, shop)
    assert.ok(csv.includes(shop + ',成交金额,income_amt,0,2.00'))
  }
  const list = await listReports(root)
  assert.equal(list.length, 4)
  assert.deepEqual(list.find(item => item.id === legacyId), { id: legacyId, ...metadata, scopes: ['全店', '自营'] })
  for (const [i, shop] of shops.entries()) {
    assert.equal(list.find(item => item.id === legacyId + '_' + (i + 1)).shop, shop)
  }
})

test('报表编号与入库内容中的店铺不一致时拒绝展示或下载', async t => {
  const root = await sandbox(t)
  const id = await saveReport(root, { ...metadata, shop: shops[0], reports })
  const db = new DatabaseSync(databasePath(root))
  try {
    const update = db.prepare('UPDATE compass_reports SET report_json = ? WHERE id = ?')
    for (const shop of [shops[1], undefined, '=private']) {
      assert.equal(update.run(JSON.stringify({ ...metadata, shop, reports }), id).changes, 1)
      await assert.rejects(readReportFiles(root, id), error => !error.message.includes('private'))
      assert.deepEqual(await listReports(root), [])
    }
    assert.equal(update.run(JSON.stringify({ ...metadata, shop: shops[0], reports }), id).changes, 1)
    assert.equal((await readReportFiles(root, id)).detail.shop, shops[0])
    assert.equal(db.prepare('UPDATE compass_reports SET shop_id = ? WHERE id = ?').run('private', id).changes, 1)
    await assert.rejects(readReportFiles(root, id), error => !error.message.includes('private'))
    assert.deepEqual(await listReports(root), [])
  } finally {
    db.close()
  }
})

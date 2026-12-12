import assert from 'node:assert/strict'
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { labels } from './metrics.mjs'
import { maxReportBytes, parseReport } from './preview.mjs'
import { toCsv } from './report.mjs'
import { databasePath, listReports, readReport, readReportFiles, reportDirectory, saveReport } from './storage.mjs'

const metadata = { from: '2024-02-29', to: '2024-03-01', fetchedAt: '2024-03-02T01:02:03.456Z' }

function sample(scopes = ['合作']) {
  return {
    ...metadata,
    reports: scopes.map((scope, i) => {
      const values = Object.fromEntries(Object.keys(labels).reverse().map(key => [key, '0']))
      Object.assign(values, { income_amt: i ? '42.00' : '-1.20', refund_amt_rate: '12.35%', gpm: '', extra: 'private' })
      return { scope, values, request: { url: 'private' }, response: { raw: 'private' } }
    }),
  }
}

test('仅预览固定顺序的 48 个指标，按报表范围排列各列，保留空值与零值', () => {
  const { rows, ...summary } = parseReport({ ...sample(['自营', '合作', '全店']), id: 'private' })
  assert.deepEqual(summary, { ...metadata, scopes: ['自营', '合作', '全店'] })
  assert.equal(rows.length, 48)
  assert.deepEqual(rows[0], { label: '成交金额', values: ['-1.20', '42.00', '42.00'] })
  assert.deepEqual(rows[3], { label: '成交订单数', values: ['0', '0', '0'] })
  assert.deepEqual(rows[10], { label: '退款率（支付时间）', values: ['12.35%', '12.35%', '12.35%'] })
  assert.deepEqual(rows.at(-1), { label: '千次曝光用户支付金额', values: ['', '', ''] })
  assert.doesNotMatch(JSON.stringify(rows), /private/)
})

test('拒绝无效日期、错误范围和不完整的指标，不回显原始内容', () => {
  for (const data of [
    null, {}, { ...sample(), from: '2024-02-30' }, { ...sample(), to: '2024-02-28' },
    { ...sample(), to: '2024-03-31' }, { ...sample(), fetchedAt: '2024-02-30T01:02:03.456Z' },
    { ...sample(), fetchedAt: 'private' }, sample([]), sample(['合作', '合作']), sample(['private']),
    { ...sample(), reports: [{ scope: '自营', values: {} }] },
  ]) assert.throws(() => parseReport(data), error => !error.message.includes('private'))
  for (const value of [undefined, null, 12, {}, ['1'], '1,000', 'private', '=1+1', ' 1', '3%%']) {
    const data = sample()
    data.reports[0].values.gpm = value
    assert.throws(() => parseReport(data), error => !error.message.includes('private'))
  }
})

const rangeId = '2024-02-29_2024-03-01_2024-03-02T01-02-03.456Z'
const dayId = '2024-01-03_2024-03-03T08-09-10.789Z'

async function sandbox(t) {
  const root = await mkdtemp(join(tmpdir(), 'compass-history-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('未生成报表时列表为空，单日与区间报表按采集时间倒序，只在读取详情时提供指标', async t => {
  const root = await sandbox(t)
  assert.deepEqual(await listReports(root), [])
  const range = sample(['全店', '自营', '合作'])
  const day = { ...sample(), from: '2024-01-03', to: '2024-01-03', fetchedAt: '2024-03-03T08:09:10.789Z' }
  assert.equal(await saveReport(root, day), dayId)
  assert.equal(await saveReport(root, range), rangeId)
  assert.deepEqual(await listReports(root), [
    { id: dayId, from: '2024-01-03', to: '2024-01-03', fetchedAt: '2024-03-03T08:09:10.789Z', scopes: ['合作'] },
    { id: rangeId, ...metadata, scopes: ['全店', '自营', '合作'] },
  ])
  assert.deepEqual(await readReport(root, rangeId), { id: rangeId, ...parseReport(range) })
  const dir = await reportDirectory(root, rangeId)
  assert.equal(dir, join(root, 'output', 'compass', rangeId))
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')), range)
  assert.equal(await readFile(join(dir, 'metrics.csv'), 'utf8'), toCsv(range.reports))
})

test('按任务查询历史时只解析摘要，库外改写后重新校验内容', async t => {
  const root = await sandbox(t)
  const data = sample()
  data.reports[0].response.raw = 'x'.repeat(64000)
  const id = await saveReport(root, data)
  assert.deepEqual(await listReports(root, 'merchant'), [])
  assert.deepEqual(await listReports(root, 'product'), [])
  const parse = t.mock.method(JSON, 'parse')
  const list = await listReports(root, 'overview')
  assert.deepEqual(list, [{ id, ...metadata, scopes: ['合作'] }])
  assert.ok(parse.mock.calls.every(call => call.arguments[0].length < 1024))
  parse.mock.restore()
  const db = new DatabaseSync(databasePath(root))
  try {
    db.prepare('UPDATE compass_reports SET report_json = ? WHERE id = ?').run(JSON.stringify(sample(['全店'])), id)
    assert.deepEqual(await listReports(root, 'overview'), [{ id, ...metadata, scopes: ['全店'] }])
  } finally {
    db.close()
  }
})

test('达到本地预览体积上限的报表导出后仍能打开，超限报表拒绝入库', async t => {
  const root = await sandbox(t)
  const report = sample()
  report.padding = ''
  report.padding = 'x'.repeat(maxReportBytes - Buffer.byteLength(JSON.stringify(report)))
  const id = await saveReport(root, report)
  const file = await readFile(join(await reportDirectory(root, id), 'report.json'))
  assert.equal(file.length, maxReportBytes)
  assert.deepEqual(parseReport(JSON.parse(file)), parseReport(report))
  report.padding += 'x'
  await assert.rejects(saveReport(root, report), /大小限制/)
})

test('跳过编号与日期不符或指标损坏的记录，正常报表仍可读取，错误不暴露原始内容', async t => {
  const root = await sandbox(t)
  const day = { ...sample(), from: '2024-01-03', to: '2024-01-03', fetchedAt: '2024-03-03T08:09:10.789Z' }
  await saveReport(root, day)
  await saveReport(root, sample())
  const invalid = sample()
  invalid.reports[0].values.gpm = '=private'
  const db = new DatabaseSync(databasePath(root))
  try {
    const update = db.prepare('UPDATE compass_reports SET report_json = ? WHERE id = ?')
    assert.throws(() => update.run('{"private": broken', rangeId), /CHECK constraint/)
    assert.equal((await readReport(root, rangeId)).id, rangeId)
    for (const data of [day, invalid]) {
      assert.equal(update.run(JSON.stringify(data), rangeId).changes, 1)
      assert.deepEqual((await listReports(root)).map(item => item.id), [dayId])
      await assert.rejects(readReport(root, rangeId), error => !error.message.includes('private'))
      await assert.rejects(readReportFiles(root, rangeId))
      await assert.rejects(reportDirectory(root, rangeId))
    }
  } finally {
    db.close()
  }
  assert.equal((await readReport(root, dayId)).id, dayId)
})

test('读取和导出拒绝路径形式的编号，导出目录链接无法写入外部位置', async t => {
  const root = await sandbox(t)
  await saveReport(root, sample())
  const target = join(root, 'outside')
  await mkdir(target)
  const parent = join(root, 'output', 'compass')
  await mkdir(parent, { recursive: true })
  await symlink(target, join(parent, rangeId), 'junction')
  for (const id of [null, [rangeId], '..', '../' + rangeId, '..\\' + rangeId, target, dayId]) {
    await assert.rejects(readReport(root, id))
    await assert.rejects(reportDirectory(root, id))
  }
  await assert.rejects(reportDirectory(root, rangeId))
  for (const name of ['report.json', 'metrics.csv']) {
    await assert.rejects(readFile(join(target, name)), { code: 'ENOENT' })
  }
  assert.equal((await readReport(root, rangeId)).id, rangeId)
})

test('已导出文件被换成内容相同的硬链接后，拒绝复用该文件', async t => {
  const root = await sandbox(t)
  await saveReport(root, sample())
  const dir = await reportDirectory(root, rangeId)
  for (const name of ['report.json', 'metrics.csv']) {
    const file = join(dir, name)
    const target = join(root, name)
    const original = await readFile(file)
    await writeFile(target, original)
    await rm(file)
    await link(target, file)
    await assert.rejects(reportDirectory(root, rangeId))
    assert.deepEqual(await readFile(target), original)
    await rm(file)
    assert.equal(await reportDirectory(root, rangeId), dir)
  }
})

test('已导出的 CSV 被修改时保留用户文件，历史下载仍以数据库为准', async t => {
  const root = await sandbox(t)
  await saveReport(root, sample())
  const dir = await reportDirectory(root, rangeId)
  const file = join(dir, 'metrics.csv')
  const csv = await readFile(file, 'utf8')
  const modified = csv.replace('-1.20', '-1.21')
  assert.notEqual(modified, csv)
  await writeFile(file, modified)
  await assert.rejects(reportDirectory(root, rangeId))
  assert.equal(await readFile(file, 'utf8'), modified)
  assert.equal((await readReportFiles(root, rangeId)).csv, csv)
})

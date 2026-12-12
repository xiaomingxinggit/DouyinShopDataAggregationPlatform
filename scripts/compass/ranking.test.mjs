import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { createRunner } from '../../electron/main/runner.mjs'
import { commandFor, validateQuery } from './console.mjs'
import { parseReport } from './preview.mjs'
import { rankingCsv, validateRanking } from './ranking.mjs'
import { databasePath, listReports, readReportFiles, readStoredReport, saveReport } from './storage.mjs'
import { runCompass } from './task.mjs'

const product = { kind: 'product', period: '实时' }
const merchant = { kind: 'merchant', period: '近7天' }
const overview = { from: '2024-02-29', to: '2024-02-29' }

test('CSV 长数字编号按文本写入，避免表格软件按浮点数截断', () => {
  const csv = rankingCsv({ columns: ['商品ID'], rows: [{ label: '1', values: ['9182345678901234567'] }] })
  assert.ok(csv.includes("1,'9182345678901234567"))
})

test('榜单命令只传榜单和周期，实时只开放给商品', () => {
  for (const kind of ['merchant', 'product']) {
    for (const period of ['近1天', '近7天', '近30天']) {
      assert.deepEqual(validateQuery({ kind, period }), { kind, period })
      assert.equal(commandFor({ kind, period }), 'npm run compass -- --kind ' + kind + ' --period ' + period)
    }
  }
  assert.equal(commandFor(product), 'npm run compass -- --kind product --period 实时')
})

test('榜单拒绝混入经营概况、店铺、任意额外参数和未知周期，连接前拦截且不复述输入', async () => {
  let connected = false
  const connect = () => { connected = true }
  const safe = error => !error.message.includes('PRIVATE')
  for (const query of [
    { ...merchant, period: '实时' }, { kind: 'merchant' }, { ...product, period: ['实时'] },
    { ...product, period: '近3天' }, { ...product, period: '实时 & PRIVATE' }, { ...product, extra: 'PRIVATE' },
    { ...product, shop: 'chikoku鞋类旗舰店' }, { ...merchant, shop: undefined }, { ...merchant, scope: '自营' },
    { ...product, ...overview }, { ...overview, kind: 'PRIVATE' }, { ...overview, period: '近7天' },
  ]) {
    assert.throws(() => validateRanking(query), safe)
    assert.throws(() => commandFor(query), safe)
    await assert.rejects(runCompass(query, { connect }), safe)
  }
  assert.equal(connected, false)
})

test('CLI 帮助包含可复制的榜单用法，日期与榜单参数不可混用', () => {
  const cli = (...args) => spawnSync(process.execPath, ['scripts/compass/index.mjs', ...args], { encoding: 'utf8' })
  const help = cli('--help')
  assert.equal(help.status, 0)
  assert.match(help.stdout, /npm run compass -- --kind merchant --period 近7天$/m)
  assert.match(help.stdout, /npm run compass -- --kind product --period 实时$/m)
  const invalid = cli('--kind', 'merchant', '--period', '实时')
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /商家.*周期|商家.*实时/)
  const mixed = cli('2024-02-29', '--kind', 'product', '--period', '近7天')
  assert.equal(mixed.status, 1)
  assert.match(mixed.stderr, /用法|日期/)
})

test('两类任务共用运行锁，榜单的进度和快照只显示单次行业采集信息', async () => {
  const done = Promise.withResolvers()
  const runner = createRunner(() => done.promise, () => {})
  const running = runner.start(merchant)
  const state = runner.snapshot()
  done.resolve('merchant-report')
  await running
  assert.equal(state.status, 'running')
  assert.deepEqual(state.query, merchant)
  assert.match(state.logs[0].message, /商家.*近7天/)
  assert.doesNotMatch(JSON.stringify(state), /全部三店|全部类型|undefined/)
  assert.equal(runner.snapshot().reportId, 'merchant-report')
  const second = runner.start(product)
  await assert.rejects(runner.start(overview), /运行/)
  await second
})

const category = '鞋靴箱包 / 鞋靴 / 女鞋'
const shop = 'chikoku鞋类旗舰店'
const result = {
  ...overview, shop,
  columns: ['商品', '成交金额', '排名变化'],
  rows: [
    { label: '1', values: ['女鞋,"春款"\n新款', '1,200', '+1'] },
    { label: '2', values: ['  =1+1', '', '-1'] },
    { label: '3', values: ['@example', '0', '—'] },
  ],
}
const fetchedAt = '2024-02-29T09:10:11.000Z'
const sample = { ...result, ...product, fetchedAt, category, rowCount: 3 }

test('预览只暴露榜单约定字段，兼容完整 TOP200 以及不足 200 条的连续排名', () => {
  assert.deepEqual(parseReport({ ...sample, response: 'PRIVATE', id: 'PRIVATE' }), sample)
  const rows = Array.from({ length: 200 }, (_, i) => ({ label: String(i + 1), values: ['商家' + i] }))
  const full = { ...sample, ...merchant, from: '2024-02-23', rowCount: 200, columns: ['商家'], rows }
  assert.deepEqual(parseReport(full), full)
  assert.throws(() => parseReport({ ...full, rows: rows.concat({ label: '201', values: ['商家'] }), rowCount: 201 }))
})

test('预览拒绝非固定类目、不允许的店铺、周期与日期不符、排名跳号、列错位和非字符串值', () => {
  for (const invalid of [
    { category: 'PRIVATE' }, { kind: 'PRIVATE' }, { kind: 'merchant' }, { shop: 'PRIVATE' }, { shop: undefined },
    { from: '2024-02-28' }, { period: '近7天' }, { period: '近30天' }, { to: '2024-02-30' }, { rowCount: 2 },
    { rows: [], rowCount: 0 }, { rows: [result.rows[0], result.rows[0], result.rows[2]] },
    { rows: [result.rows[0], result.rows[2]], rowCount: 2 }, { columns: ['排名', '商品', '名称'] },
    { columns: ['商品', '商品', '名称'] }, { columns: ['商品', ' ', '名称'] }, { columns: ['商品'] },
    { rows: [{ label: '1', values: ['商品', 0, { raw: 'PRIVATE' }] }], rowCount: 1 },
  ]) assert.throws(() => parseReport({ ...sample, ...invalid }), error => !error.message.includes('PRIVATE'))
})

async function sandbox(t) {
  const root = await mkdtemp(join(tmpdir(), 'compass-ranking-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('商品榜只走一次账号采集，安全导出 Excel CSV，预览与历史一致且不保存原始响应', async t => {
  const root = await sandbox(t)
  const signal = new AbortController().signal
  const logs = []
  const visits = []
  let connections = 0
  const id = await runCompass(product, {
    root, signal, token: 'PRIVATE', log: line => logs.push(line),
    connect: async (collect, options) => {
      connections++
      assert.equal(options.ranking, true)
      assert.equal(options.signal, signal)
      assert.equal(options.token, 'PRIVATE')
      await collect(async (...args) => {
        visits.push(args)
        return { ...result, response: 'PRIVATE', rows: result.rows.map(row => ({ ...row, url: 'PRIVATE' })) }
      })
    },
  })
  assert.equal(connections, 1)
  assert.deepEqual(visits, [[undefined, [], product]])
  assert.match(id, /^2024-02-29_.*_2_product$/)
  const saved = await readStoredReport(root, id)
  assert.deepEqual(saved, { ...sample, fetchedAt: saved.fetchedAt })
  const { detail, csv } = await readReportFiles(root, id)
  assert.deepEqual(detail, { ...saved, id })
  const { rows, ...summary } = detail
  assert.deepEqual(await listReports(root), [summary])
  assert.equal(csv, '\uFEFF排名,商品,成交金额,排名变化\r\n' +
    '1,"女鞋,""春款""\n新款","1,200",\'+1\r\n' +
    "2,'  =1+1,,'-1\r\n3,'@example,0,—\r\n")
  assert.match(logs.join(' '), /3 条/)
  assert.doesNotMatch(logs.join(' '), /PRIVATE|新款|example|三店|1\/3/)
})

test('榜单内容的类型与编号不符或排名被篡改时拒绝预览与下载', async t => {
  const root = await sandbox(t)
  const id = await saveReport(root, sample)
  const db = new DatabaseSync(databasePath(root))
  try {
    const moved = id.replace('_product', '_merchant')
    const rename = db.prepare('UPDATE compass_reports SET id = ? WHERE id = ?')
    assert.equal(rename.run(moved, id).changes, 1)
    await assert.rejects(readReportFiles(root, moved))
    assert.deepEqual(await listReports(root), [])
    assert.equal(rename.run(id, moved).changes, 1)
    assert.equal((await readReportFiles(root, id)).detail.kind, 'product')
    const update = db.prepare('UPDATE compass_reports SET report_json = ? WHERE id = ?')
    const changed = structuredClone(sample)
    changed.rows[1].label = 'PRIVATE'
    for (const report of [{ ...sample, kind: 'merchant', period: '近1天' }, changed]) {
      assert.equal(update.run(JSON.stringify(report), id).changes, 1)
      assert.deepEqual(await listReports(root), [])
      await assert.rejects(readReportFiles(root, id), error => !error.message.includes('PRIVATE'))
    }
  } finally {
    db.close()
  }
})

test('商家榜不遍历店铺，断开连接失败仍能读取已保存报表', async t => {
  const root = await sandbox(t)
  const visits = []
  const connect = async collect => {
    await collect(async (...args) => {
      visits.push(args)
      return { ...result, from: '2024-02-23' }
    })
    throw new Error('无法断开连接')
  }
  const runner = createRunner((input, log) => runCompass(input, { root, log, connect }), () => {})
  await runner.start(merchant)
  const state = runner.snapshot()
  assert.deepEqual(visits, [[undefined, [], merchant]])
  assert.equal(state.status, 'error')
  assert.match(state.reportId, /_merchant$/)
  assert.match(state.logs.at(-1).message, /无法断开连接/)
  assert.equal((await readReportFiles(root, state.reportId)).detail.kind, 'merchant')
})

test('无法校验当前店铺或榜单时不入库，错误不回显内容或本地路径', async t => {
  const root = await sandbox(t)
  const logs = []
  for (const invalid of [null, { ...result, shop: 'PRIVATE' }, { ...result, rows: [] },
    { ...result, from: 'PRIVATE' }, { ...result, columns: null }, { ...result, rows: [{ label: '1' }] }]) {
    const connect = collect => collect(async () => invalid)
    await assert.rejects(runCompass(product, { root, connect, log: line => logs.push(line) }),
      error => !error.reportId && !error.message.includes('PRIVATE'))
  }
  const connect = async () => { throw Object.assign(new Error('PRIVATE/path'), { code: 'EACCES' }) }
  await assert.rejects(runCompass(product, { root, connect, log: line => logs.push(line) }),
    error => /权限/.test(error.message) && !error.message.includes('PRIVATE'))
  assert.doesNotMatch(logs.join(' '), /PRIVATE/)
  assert.deepEqual(await listReports(root), [])
})

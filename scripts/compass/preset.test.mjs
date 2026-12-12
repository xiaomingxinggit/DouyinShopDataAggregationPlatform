import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { listReports, readReportFiles, readStoredReport } from './storage.mjs'
import { createRunner } from '../../electron/main/runner.mjs'
import { commandFor, presetRange, validateQuery } from './console.mjs'
import { parseReport } from './preview.mjs'
import { buildRequests } from './report.mjs'
import { shopNames } from './shops.mjs'
import { runCompass } from './task.mjs'

const shop = shopNames[1]
const midnight = Date.parse('2024-02-29T16:00:00Z')
const cases = [
  ['实时', '2024-03-01', '2024-03-01'],
  ['近1天', '2024-02-29', '2024-02-29'],
  ['近7天', '2024-02-23', '2024-02-29'],
  ['近30天', '2024-01-31', '2024-02-29'],
]

test('北京时间零点切换快捷周期，实时取今天，其余截止昨天，各销售类型保留原选择', t => {
  t.mock.method(Date, 'now', () => midnight)
  assert.deepEqual(presetRange('实时', midnight - 1), { from: '2024-02-29', to: '2024-02-29' })
  for (const [preset, from, to] of cases) {
    assert.deepEqual(presetRange(preset), { from, to })
    const query = { from, to, preset, shop, scope: '自营' }
    assert.deepEqual(validateQuery(query), query)
    assert.equal(commandFor(query), 'npm run compass -- --preset ' + preset + ' --scope 自营 --shop ' + shop)
    assert.deepEqual(buildRequests(from, to, undefined, preset), ['全店', '自营', '合作'].map((scope, i) =>
      ({ from, to, scope, operateType: String(i), preset })))
  }
  assert.throws(() => buildRequests('2024-03-01'), /昨天/)
  assert.deepEqual(buildRequests('2024-02-29', '2024-02-29', '全店'),
    [{ from: '2024-02-29', to: '2024-02-29', scope: '全店', operateType: '0' }])
})

test('无效快捷周期或日期过期时在连接前拒绝，即使区间天数正确也不例外', async t => {
  t.mock.method(Date, 'now', () => midnight)
  const connect = () => assert.fail('不应连接')
  const day = { from: '2024-02-29', to: '2024-02-29' }
  for (const query of [
    ...['实时', '近7天', 'PRIVATE', ['近1天'], null, ''].map(preset => ({ ...day, preset })),
    { from: '2024-02-22', to: '2024-02-28', preset: '近7天' },
    { from: '2024-03-01', to: '2024-03-01', preset: '近1天' },
  ]) {
    assert.throws(() => buildRequests(query.from, query.to, undefined, query.preset), /周期/)
    await assert.rejects(runCompass(query, { connect }), error => /周期/.test(error.message) && !/PRIVATE/.test(error.message))
  }
})

test('CLI 帮助展示无需指定日期的快捷命令，禁止混入自定义日期或榜单参数', () => {
  const cli = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, 'index.mjs'), ...args], { encoding: 'utf8' })
  const help = cli('--help')
  assert.equal(help.status, 0)
  assert.match(help.stdout, /npm run compass -- --preset 实时$/m)
  for (const args of [['--preset', '实时', '2024-01-01'], ['--preset', '实时', '--kind', 'product', '--period', '实时'],
    ['--preset', 'PRIVATE']]) {
    const invalid = cli(...args)
    assert.equal(invalid.status, 1)
    assert.match(invalid.stderr, /周期|用法/)
    assert.doesNotMatch(invalid.stderr, /PRIVATE|Chrome/)
  }
  const preset = cli('--preset', '实时', '--shop', 'PRIVATE')
  assert.match(preset.stderr, /指定的店铺|采集范围内的店铺/)
  assert.doesNotMatch(preset.stderr, /PRIVATE/)
})

test('实时任务的日志、请求和报表均保留周期，跨日后仍可读取历史', async t => {
  let now = midnight
  t.mock.method(Date, 'now', () => now)
  const root = await mkdtemp(join(tmpdir(), 'compass-preset-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const query = { from: '2024-03-01', to: '2024-03-01', preset: '实时', scope: '合作', shop }
  const row = { pay_cnt: { index_value: { value: { unit: 5, value: 13 } } } }
  const body = JSON.stringify({ st: 0, data: { module_data: {
    homepage_core_index: { compass_general_multi_index_card_value: { data: [row] } },
  } } })
  const visited = []
  const connect = collect => collect(async (name, requests) => {
    visited.push(...requests)
    return [{ status: 200, body, selectedKeys: ['pay_cnt'] }]
  })
  const runner = createRunner((input, log) => runCompass(input, { root, connect, log }), () => {})
  await runner.start(query)
  const state = runner.snapshot()
  assert.equal(state.status, 'success')
  assert.match(state.logs[0].message, /实时.*2024-03-01/)
  assert.deepEqual(visited, [{ from: query.from, to: query.to, scope: '合作', operateType: '2', preset: '实时' }])
  now += 86400000
  assert.equal((await listReports(root))[0].preset, '实时')
  const { detail } = await readReportFiles(root, state.reportId)
  assert.equal(detail.preset, '实时')
  const report = await readStoredReport(root, state.reportId)
  for (const [preset, from, to] of cases) assert.equal(parseReport({ ...report, preset, from, to }).preset, preset)
  for (const preset of ['近7天', 'PRIVATE', null]) assert.throws(() => parseReport({ ...report, preset }), /周期/)
})

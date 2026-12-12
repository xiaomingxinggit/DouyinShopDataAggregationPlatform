import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { labels } from './metrics.mjs'
import { commandFor, recentDays } from './console.mjs'
import { listReports, readReportFiles, readStoredReport } from './storage.mjs'
import { runCompass } from './task.mjs'
import { createRunner } from '../../electron/main/runner.mjs'

const query = { from: '2024-02-29', to: '2024-02-29' }

test('日期快捷项以北京时间昨天为截止日，跨月也计入首尾', () => {
  assert.deepEqual(recentDays(1, Date.parse('2024-02-29T16:00:00Z')), query)
  assert.deepEqual(recentDays(7, Date.parse('2024-03-03T15:59:59Z')), {
    from: '2024-02-25', to: '2024-03-02',
  })
})

test('命令复用查询约束，单日和全部类型省略可选参数', () => {
  assert.equal(commandFor(query), 'npm run compass -- 2024-02-29')
  assert.equal(commandFor({ ...query, to: '2024-03-30', scope: '合作' }),
    'npm run compass -- 2024-02-29 2024-03-30 --scope 合作')
  for (const overrides of [{ to: '2024-03-31' }, { scope: '自营 & whoami' }, { from: [query.from] },
    { to: undefined }, { scope: ['合作'] }]) {
    assert.throws(() => commandFor({ ...query, ...overrides }))
  }
})

test('运行期间不能重复启动，失败可重试，主进程独立验证输入', async () => {
  let attempts = 0
  const states = []
  const runner = createRunner(async (input, log) => {
    attempts++
    log('连接中')
    if (attempts === 1) throw new Error('连接失败')
    return 'report-id'
  }, state => states.push(state))
  await assert.rejects(runner.start({ ...query, scope: '任意' }))
  assert.equal(attempts, 0)
  const first = runner.start(query)
  assert.equal(runner.snapshot().status, 'running')
  await assert.rejects(runner.start(query), /运行/)
  await first
  assert.equal(runner.snapshot().status, 'error')
  assert.match(runner.snapshot().logs.at(-1).message, /连接失败/)
  assert.equal(attempts, 1)
  await runner.start(query)
  assert.equal(attempts, 2)
  assert.equal(runner.snapshot().status, 'success')
  assert.equal(runner.snapshot().reportId, 'report-id')
  assert.ok(states.some(state => state.status === 'running' && state.logs.at(-1).message === '连接中'))
  assert.doesNotMatch(JSON.stringify(runner.snapshot()), /连接失败/)
})

test('文件和依赖错误给出操作提示，不展示本机路径', async () => {
  for (const [code, hint] of [['ENOSPC', /空间/], ['EACCES', /权限/], ['ERR_MODULE_NOT_FOUND', /组件/]]) {
    const runner = createRunner(async () => {
      throw Object.assign(new Error('private/path'), { code })
    }, () => {})
    await runner.start(query)
    const { message } = runner.snapshot().logs.at(-1)
    assert.match(message, hint)
    assert.doesNotMatch(message, /private/)
  }
})

const shops = ['chikoku官方旗舰店', 'chikoku鞋类旗舰店', 'chikoku女鞋旗舰店']

async function sandbox(t) {
  const root = await mkdtemp(join(tmpdir(), 'compass-task-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return { root, log: () => {} }
}

function responses(requests, value = 12) {
  const row = Object.fromEntries(Object.keys(labels).map(key => [key, { index_value: { value: { unit: 5, value } } }]))
  const card = { data: [row] }
  const body = JSON.stringify({ st: 0, extra: 'PRIVATE', data: { module_data: {
    homepage_core_index: { compass_general_multi_index_card_value: card },
  } } })
  return requests.map(() => ({ status: 200, body }))
}

test('指定店铺只采集该店，入库报表和 CSV 均标明店名，进度不含原始响应', async t => {
  const options = await sandbox(t)
  const messages = []
  const visited = []
  const id = await runCompass({ ...query, shop: shops[1], scope: '自营' }, {
    ...options, log: message => messages.push(message),
    connect: collect => collect(async (shop, requests) => {
      visited.push(shop)
      return responses(requests)
    }),
  })
  assert.deepEqual(visited, [shops[1]])
  assert.match(id, /^2024-02-29_\d{4}-.*_2$/)
  const report = await readStoredReport(options.root, id)
  assert.equal(report.shop, shops[1])
  assert.equal(report.reports.length, 1)
  assert.equal(report.reports[0].scope, '自营')
  assert.equal(report.reports[0].response.extra, 'PRIVATE')
  assert.match((await readReportFiles(options.root, id)).csv, /店铺,指标,字段,自营\r\nchikoku鞋类旗舰店,/)
  assert.match(messages.join(' '), /1\/1.*chikoku鞋类旗舰店/)
  assert.match(messages.join(' '), /自营.*48/)
  assert.doesNotMatch(messages.join(' '), /PRIVATE/)
})

test('默认三店共用一次连接，每店入库后才查询下一店，返回最后一店的编号', async t => {
  const options = await sandbox(t)
  const { root } = options
  const visited = []
  const messages = []
  let connections = 0
  const id = await runCompass(query, {
    ...options, log: message => messages.push(message), token: 'PRIVATE',
    connect: async (collect, { cwd, token }) => {
      connections++
      assert.equal(cwd, join(root, 'output', 'playwright'))
      assert.equal(token, 'PRIVATE')
      return collect(async (shop, requests) => {
        const previous = await listReports(root)
        assert.equal(previous.length, visited.length)
        visited.push(shop)
        return responses(requests, visited.length)
      })
    },
  })
  assert.equal(connections, 1)
  assert.deepEqual(visited, shops)
  const saved = await listReports(root)
  assert.equal(saved.length, 3)
  for (const [i, shop] of shops.entries()) {
    const report = saved.find(item => item.shop === shop)
    assert.deepEqual(report.scopes, ['全店', '自营', '合作'])
    const { detail, csv } = await readReportFiles(root, report.id)
    assert.deepEqual(detail.rows[0].values, Array(3).fill(String(i + 1)))
    assert.ok(csv.includes(shop + ',成交金额,income_amt,' + (i + 1) + ','))
    assert.ok(messages.some(line => line.includes((i + 1) + '/3') && line.includes(shop) && line.includes('已保存')))
  }
  assert.equal(id, saved.find(item => item.shop === shops[2]).id)
  assert.doesNotMatch(messages.join(' '), /PRIVATE/)
})

test('一店返回错误时继续其余店，失败状态携带最后成功的报表和失败原因', async t => {
  const options = await sandbox(t)
  const connect = collect => collect(async (shop, requests) => {
    if (shop === shops[1]) return [{ status: 403, body: 'PRIVATE' }]
    return responses(requests)
  })
  const runner = createRunner((input, log) => runCompass(input, { ...options, connect, log }), () => {})
  await runner.start(query)
  const state = runner.snapshot()
  assert.equal(state.status, 'error')
  assert.ok(!state.stopped)
  const { root } = options
  assert.equal((await listReports(root)).length, 2)
  assert.equal((await readReportFiles(root, state.reportId)).detail.shop, shops[2])
  assert.match(state.logs.at(-1).message, /chikoku鞋类旗舰店.*403/)
  assert.ok(state.logs.some(({ message }) => /2\/3.*chikoku鞋类旗舰店.*失败/.test(message)))
  assert.doesNotMatch(JSON.stringify(state), /PRIVATE/)
})

test('身份异常立即停止后续店铺，收尾异常不能覆盖已保存编号和失败店名', async t => {
  const options = await sandbox(t)
  const visited = []
  const connect = async collect => {
    await collect(async (shop, requests) => {
      visited.push(shop)
      if (shop === shops[1]) throw Object.assign(new Error('身份异常'), { fatal: true })
      return responses(requests)
    })
    throw new Error('恢复原店失败')
  }
  await assert.rejects(runCompass(query, { ...options, connect }), error => {
    assert.match(error.message, /chikoku鞋类旗舰店.*身份异常/)
    assert.match(error.message, /chikoku女鞋旗舰店/)
    assert.match(error.message, /恢复原店失败/)
    assert.match(error.reportId, /_1$/)
    return true
  })
  assert.deepEqual(visited, shops.slice(0, 2))
})

test('全部失败时不返回报表，错误信息隐藏本机路径', async t => {
  const options = await sandbox(t)
  const messages = []
  const connect = collect => collect(async () => {
    throw Object.assign(new Error('PRIVATE/path'), { code: 'EACCES' })
  })
  await assert.rejects(runCompass(query, { ...options, connect, log: line => messages.push(line) }), error => {
    assert.equal(error.reportId, undefined)
    assert.match(error.message, /权限/)
    assert.doesNotMatch(error.message + messages.join(' '), /PRIVATE/)
    return true
  })
  assert.deepEqual(await listReports(options.root), [])
})

test('主动停止等待会中止本批并保留已保存报表，日志不将停止当成采集失败', async t => {
  const options = await sandbox(t)
  const visited = []
  const controller = new AbortController()
  const messages = []
  const connect = (collect, { signal, log }) => collect(async (shop, requests) => {
    visited.push(shop)
    if (shop === shops[1]) {
      log('等待平台验证', { waitingForVerification: true })
      controller.abort()
      if (signal?.aborted) throw Object.assign(new Error('已停止等待验证'), { fatal: true })
    }
    return responses(requests)
  })
  await assert.rejects(runCompass(query, {
    ...options, connect, signal: controller.signal, log: line => messages.push(line),
  }), error => {
    assert.match(error.message, /已停止等待验证/)
    assert.doesNotMatch(error.message + messages.join(' '), /采集失败|重试|PRIVATE/)
    assert.match(error.reportId, /_1$/)
    return true
  })
  assert.deepEqual(visited, shops.slice(0, 2))
  const saved = await listReports(options.root)
  assert.deepEqual(saved.map(item => item.shop), [shops[0]])
})

test('越界店铺在连接前拒绝，错误中不复述输入', async t => {
  const options = await sandbox(t)
  const connect = () => assert.fail('不应连接')
  await assert.rejects(runCompass({ ...query, shop: 'PRIVATE' }, { ...options, connect }),
    error => error.message.includes('店铺') && !error.message.includes('PRIVATE'))
})

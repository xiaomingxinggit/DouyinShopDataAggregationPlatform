import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runCompass } from './task.mjs'
import { shopNames } from './shops.mjs'
import { listReports, readReport } from './storage.mjs'
import { withChrome } from './chrome.mjs'
import { sectionPlan } from './sources.mjs'

const now = { from: '2026-07-11', to: '2026-07-17' }
const input = { kind: 'income', period: '近7天' }
function fixture(name, query) {
  const source = sectionPlan(query).sources[0]
  return { ...now, shop: name, done: true, parts: [{
    path: source.path, title: source.title, page: 1, pages: 1, variant: {}, data: [{ name: '指标', value: 80 }],
  }] }
}

async function temp(t) {
  const root = await mkdtemp(join(tmpdir(), 'compass-task-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('新业务按三店逐店保存，失败一店后继续，禁止串店写入', async t => {
  const root = await temp(t)
  const calls = []
  const connect = async collect => collect(async (target, _, query) => {
    calls.push(target)
    if (target === shopNames[1]) return fixture(shopNames[0], query)
    return fixture(target, query)
  })
  await assert.rejects(runCompass(input, { root, connect, log() {} }), /2\/3/)
  assert.deepEqual(calls, shopNames)
  assert.equal((await listReports(root, 'income')).length, 2)
})

test('行业榜单一次采集，只使用当前店进行归档，不生成三份重复结果', async t => {
  let visits = 0
  const root = await temp(t)
  const connect = async collect => collect(async (target, _, query) => {
    visits++
    assert.equal(target, undefined)
    return fixture(shopNames[2], query)
  })
  const id = await runCompass({ kind: 'creatorRank' }, { root, connect, log() {} })
  assert.equal(visits, 1)
  const report = await readReport(root, id)
  assert.equal(report.shop, shopNames[2])
  assert.equal(report.filters.type, '短视频带货榜')
  assert.equal(report.category, '鞋靴箱包 / 鞋靴 / 女鞋')
})

test('序列化的采集代码可独立运行，多批分页经过验证后不重采并恢复原店', async t => {
  const cwd = await temp(t)
  const [first, next] = shopNames
  const events = []
  const responses = [{ shop: first, responses: [] }, { shop: next, responses: [] }, { error: 'verification' },
    { waiting: false }, { ...fixture(next, input), done: false }, { ...fixture(next, input), done: true }, { shop: first, responses: [] }]
  const run = async args => {
    if (!args.includes('run-code')) return
    const source = args.at(-1)
    assert.doesNotMatch(source, /PRIVATE/)
    assert.equal(typeof Function('return (' + source + ')')(), 'function')
    const options = JSON.parse(source.slice(source.lastIndexOf('(page,') + 6, source.lastIndexOf(')')))
    events.push(options)
    return responses.shift()
  }
  const result = await withChrome(visit => visit(next, [], input), { run, token: 'PRIVATE', cwd })
  assert.equal(result.shop, next)
  assert.equal(result.parts.length, 2)
  assert.equal(events[2].plan.kind, input.kind)
  assert.equal(events[4].resume, true)
  assert.equal(events[5].next, true)
  assert.equal(events.at(-1).target, first)
  assert.equal(responses.length, 0)
})

test('Chrome 连接中断后不再切店或沿用旧临时页，仍释放当前会话', async t => {
  const root = await temp(t)
  const [first, next] = shopNames
  const calls = []
  const run = async args => {
    if (!args.includes('run-code')) { calls.push(args.includes('attach') ? 'attach' : 'detach'); return }
    calls.push('page')
    if (calls.length === 2) return { shop: next, responses: [] }
    if (calls.length === 3) return { shop: first, responses: [] }
    throw new Error('连接丢失')
  }
  const connect = (visit, options) => withChrome(visit, { ...options, run, token: 'PRIVATE' })
  await assert.rejects(runCompass(input, { root, connect, log() {} }), /连接丢失.+任务已中止/)
  assert.deepEqual(calls, ['attach', 'page', 'page', 'page', 'detach'])
})

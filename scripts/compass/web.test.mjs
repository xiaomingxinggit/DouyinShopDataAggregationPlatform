import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { compassApi } from '../web/compass.mjs'
import { createTokenStore } from '../web/token.mjs'
import { labels } from './metrics.mjs'
import { toCsv } from './report.mjs'
import { saveReport } from './storage.mjs'

const query = { from: '2024-02-29', to: '2024-02-29', scope: '自营' }

async function fixture(t, execute) {
  const root = await mkdtemp(join(tmpdir(), 'compass-web-'))
  const file = join(root, 'test.dpapi')
  const api = compassApi(root, execute, createTokenStore(file, ''))
  const server = createServer((req, res) => api(req, res, () => res.writeHead(404).end()))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    server.closeAllConnections()
    await rm(root, { recursive: true, force: true })
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  function request(path, body, headers = {}) {
    return fetch(origin + '/api/compass/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    })
  }
  async function snapshot() {
    const response = await request('events')
    assert.match(response.headers.get('content-type'), /text\/event-stream/)
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    const { value } = await reader.read()
    await reader.cancel()
    return JSON.parse(value.split('\n')[0].replace(/^data: /, ''))
  }
  return { root, file, request, snapshot }
}

test('连接设置拒绝跨站和空值，错误与状态不回显输入', async t => {
  const { request } = await fixture(t, async () => {})
  const input = { action: 'save', token: 'private invalid' }
  assert.equal((await request('token', input, { origin: 'https://example.org' })).status, 403)
  for (const token of [null, '', 'private invalid', 'PLAYWRIGHT_MCP_EXTENSION_TOKEN=', 'abc\nprivate']) {
    const res = await request('token', { ...input, token })
    assert.equal(res.status, 400)
    assert.doesNotMatch(await res.text(), /private/)
  }
  assert.deepEqual(await (await request('token', { action: 'status' })).json(), { source: 'manual' })
})

test('Windows 保存后重启可读取，只有服务端执行时取值，替换和清除即时生效', {
  skip: process.platform !== 'win32',
}, async t => {
  const fake = 'A_b-'.repeat(10) + 'xyz'
  const received = []
  const { request, file, snapshot } = await fixture(t, async (query, log, token) => {
    received.push(token)
    return 'report-id'
  })
  const save = async token => {
    const res = await request('token', { action: 'save', token })
    assert.deepEqual(await res.json(), { source: 'saved' })
  }
  await save(' PLAYWRIGHT_MCP_EXTENSION_TOKEN=' + fake + ' ')
  assert.ok(!(await readFile(file)).includes(fake))
  const restarted = createTokenStore(file, 'environment-only')
  assert.equal(await restarted.read(), fake)
  assert.deepEqual(await (await request('token', { action: 'status' })).json(), { source: 'saved' })
  await request('start', query)
  assert.deepEqual(received, [fake])
  assert.ok(!JSON.stringify(await snapshot()).includes(fake))
  await save(fake + '2')
  assert.equal(await restarted.read(), fake + '2')
  assert.deepEqual(await (await request('token', { action: 'clear' })).json(), { source: 'manual' })
  assert.equal(await restarted.read(), 'environment-only')
  assert.equal(await restarted.source(), 'environment')
  await assert.rejects(readFile(file), { code: 'ENOENT' })
})

test('本地接口只接受同源请求和合法业务参数', async t => {
  let calls = 0
  const { request } = await fixture(t, async () => { calls++ })
  assert.equal((await request('start')).status, 405)
  assert.equal((await request('start', query, { origin: 'http://localhost:8080' })).status, 403)
  assert.equal((await request('events', undefined, { origin: 'null' })).status, 403)
  assert.equal((await request('start', query, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await request('start', { ...query, from: '2024-02-30' })).status, 400)
  for (const shop of ['其他账号的店铺', '', null, ['chikoku官方旗舰店']]) {
    assert.equal((await request('start', { ...query, shop })).status, 400)
  }
  assert.equal((await request('start', { ...query, scope: 'a'.repeat(5000) })).status, 413)
  assert.equal((await request('report', { id: '../outside' })).status, 404)
  assert.equal(calls, 0)
})

test('页面重连可恢复日志，多个页面共享任务锁，任务完成后返回报表编号', async t => {
  const started = Promise.withResolvers()
  const complete = Promise.withResolvers()
  const { request, snapshot } = await fixture(t, async (input, log) => {
    started.resolve(input)
    log('正在读取')
    return complete.promise
  })
  assert.equal((await snapshot()).status, 'idle')
  const single = { ...query, shop: 'chikoku鞋类旗舰店' }
  const first = request('start', single)
  assert.deepEqual(await started.promise, single)
  const active = await snapshot()
  assert.equal(active.status, 'running')
  assert.equal(active.query.shop, single.shop)
  assert.equal(active.logs.at(-1).message, '正在读取')
  assert.equal((await request('start', query)).status, 409)
  complete.resolve('result')
  assert.ok((await first).ok)
  const done = await snapshot()
  assert.equal(done.status, 'success')
  assert.equal(done.reportId, 'result')
})

test('刷新页面能恢复本次等待，验证通过后旧的停止请求不能中断后续采集', async t => {
  const waiting = Promise.withResolvers()
  const complete = Promise.withResolvers()
  const { request, snapshot } = await fixture(t, async (input, log, token, signal) => {
    log('等待平台验证', { waitingForVerification: true })
    waiting.resolve({ log, signal })
    return complete.promise
  })
  const running = request('start', query)
  const { log, signal } = await waiting.promise
  try {
    const state = await snapshot()
    assert.equal(state.status, 'running')
    assert.ok(state.waitingForVerification)
    assert.match(state.waitId, /^[0-9a-f-]{36}$/)
    assert.equal((await snapshot()).waitId, state.waitId)
    assert.equal((await request('start', query)).status, 409)
    log('验证通过，正在读取')
    const resumed = await snapshot()
    assert.ok(!resumed.waitingForVerification)
    assert.equal(resumed.waitId, undefined)
    assert.equal((await request('stop-waiting', { waitId: state.waitId })).status, 409)
    assert.ok(!signal.aborted)
  } finally {
    complete.resolve('result')
    await running
  }
  assert.equal((await snapshot()).status, 'success')
})

test('同批再次验证仅接受当前等待的同源停止请求，清理完成才允许下一批启动', async t => {
  const waiting = Promise.withResolvers()
  const cleanup = Promise.withResolvers()
  const { request, snapshot } = await fixture(t, async (input, log, token, signal) => {
    if (input.shop) {
      if (signal.aborted) throw new Error('沿用了已停止的任务')
      return 'next'
    }
    log('等待首次验证', { waitingForVerification: true })
    waiting.resolve({ log, signal })
    await cleanup.promise
    throw Object.assign(new Error('已结束等待，本批任务已停止'), { reportId: 'saved-before-stop' })
  })
  const running = request('start', query)
  const { log, signal } = await waiting.promise
  try {
    const first = await snapshot()
    log('验证通过')
    log('等待第二次验证', { waitingForVerification: true })
    const { waitId } = await snapshot()
    assert.notEqual(waitId, first.waitId)
    assert.equal((await request('stop-waiting', { waitId: first.waitId })).status, 409)
    assert.equal((await request('stop-waiting', { waitId }, { origin: 'https://example.org' })).status, 403)
    for (const body of [{}, { waitId: '' }, { waitId: [waitId] }, null]) {
      assert.equal((await request('stop-waiting', body)).status, 400)
    }
    const invalid = await request('stop-waiting', { waitId: 'PRIVATE' })
    assert.equal(invalid.status, 409)
    assert.doesNotMatch(await invalid.text(), /PRIVATE/)
    assert.equal((await snapshot()).waitId, waitId)
    assert.ok(!signal.aborted)
    assert.equal((await request('stop-waiting', { waitId })).status, 200)
    assert.ok(signal.aborted)
    const clearing = await snapshot()
    assert.equal(clearing.status, 'running')
    assert.ok(!clearing.stopped)
    assert.ok(!clearing.waitingForVerification)
    assert.equal(clearing.waitId, undefined)
    assert.equal((await request('stop-waiting', { waitId })).status, 409)
    assert.equal((await request('start', query)).status, 409)
    assert.doesNotMatch(JSON.stringify(clearing.logs), /PRIVATE|[0-9a-f-]{36}/)
  } finally {
    cleanup.resolve()
    await running
  }
  const done = await snapshot()
  assert.equal(done.status, 'error')
  assert.equal(done.stopped, true)
  assert.equal(done.reportId, 'saved-before-stop')
  assert.ok(!done.waitingForVerification)
  assert.equal(done.waitId, undefined)
  assert.ok((await request('start', { ...query, shop: 'chikoku女鞋旗舰店' })).ok)
  const next = await snapshot()
  assert.equal(next.reportId, 'next')
  assert.ok(!next.stopped)
})

test('列表和详情不暴露原始请求及响应，下载与入库报表的 CSV 一致', async t => {
  const { root, request } = await fixture(t, async () => {})
  const id = '2024-02-29_2024-03-01T02-03-04.000Z'
  const values = Object.fromEntries(Object.keys(labels).map(key => [key, '0']))
  const reports = [{ scope: '自营', values, request: 'private', response: 'private' }]
  assert.equal(await saveReport(root, { ...query, fetchedAt: '2024-03-01T02:03:04.000Z', reports }), id)
  const list = await (await request('list', {})).json()
  assert.equal(list[0].id, id)
  assert.equal(list[0].rows, undefined)
  const detail = await (await request('report', { id })).json()
  assert.equal(detail.rows.length, 48)
  assert.doesNotMatch(JSON.stringify([detail, list]), /private/)
  assert.equal((await request('json', { id })).status, 404)
  const csv = await request('csv', { id })
  assert.deepEqual(Buffer.from(await csv.arrayBuffer()), Buffer.from(toCsv(reports)))
})

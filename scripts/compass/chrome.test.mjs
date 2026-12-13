import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { withChrome } from './chrome.mjs'
import { buildRequests } from './report.mjs'
import { shopNames } from './shops.mjs'

const requests = buildRequests('2024-02-29', '2024-03-01')
const responses = requests.map(({ scope }) => ({ status: 200, body: 'private-' + scope, selectedKeys: ['income_amt'] }))
const [official, shoes, women] = shopNames
const restored = { shop: women, responses: [] }
const paused = { error: 'verification' }
const cleared = { waiting: false }

test('Windows 桌面版通过真实 CLI 启动守护进程并到达扩展检测，缺少扩展时不暴露路径',
  { skip: process.platform !== 'win32' }, async t => {
    // 隔离 Chrome 默认配置。不打开已登录浏览器，也无需在测试机安装扩展。
    const root = await mkdtemp(join(tmpdir(), 'compass desktop-'))
    t.after(() => rm(root, { recursive: true, force: true, maxRetries: 4 }))
    const daemon = join(root, 'daemon')
    const electron = createRequire(import.meta.url)('electron')
    const entry = new URL('chrome.mjs', import.meta.url)
    const result = spawnSync(electron, ['--input-type=module', '-e', `
      import { withChrome } from ${JSON.stringify(entry.href)}
      await withChrome(() => process.exit(2), { cwd: process.cwd(), token: '', log() {} })
        .catch(error => console.log(error.message))
    `], {
      cwd: root, encoding: 'utf8', timeout: 20000, windowsHide: true,
      env: { ...process.env, APPDATA: root, LOCALAPPDATA: root, USERPROFILE: root, ELECTRON_RUN_AS_NODE: '1',
        PWTEST_DAEMON_SESSION_DIR: daemon, PLAYWRIGHT_MCP_EXTENSION_TOKEN: '' },
    })
    assert.equal(result.status, 0, result.stderr)
    const logs = (await readdir(daemon, { recursive: true })).filter(file => file.endsWith('.err'))
    assert.equal(logs.length, 1)
    const log = await readFile(join(daemon, logs[0]), 'utf8')
    assert.doesNotMatch(log, /too many arguments/)
    assert.match(result.stdout, /Chrome 默认配置中未找到 Playwright 扩展/)
    assert.ok(!result.stdout.includes(root))
  })

// 只替代 CLI 边界，逐次返回页面事件，记录每次调用收到的业务参数。
function fixture(...events) {
  const steps = []
  const messages = []
  const commands = []
  function log(text, options) {
    messages.push({ text, ...options })
  }
  async function run(args) {
    commands.push(args)
    if (!args.includes('run-code')) return
    const code = args.at(-1)
    const options = JSON.parse(code.slice(code.lastIndexOf('(page,') + '(page,'.length, code.lastIndexOf(')')))
    const action = code.includes('function checkVerification')
      ? (options.cancel ? 'cancel' : 'check') : (options.resume ? 'resume' : 'visit')
    steps.push({ action, ...options })
    assert.ok(events.length, '意外的页面调用 ' + action)
    const event = events.shift()
    return typeof event === 'function' ? event() : event
  }
  return { run, log, steps, commands, messages, token: '' }
}

test('依次传递每店日期和销售类型，返回各店响应，结束时仅切回原店', async () => {
  const state = fixture({ shop: women }, { shop: official, responses, configured: true },
    { shop: shoes, responses: responses.slice(1) }, restored)
  await withChrome(async query => {
    assert.deepEqual(await query(official, requests), responses)
    assert.deepEqual(await query(shoes, requests.slice(1)), responses.slice(1))
  }, { ...state, token: 'test' })
  assert.deepEqual(state.steps.map(step => step.target), [undefined, official, shoes, women])
  assert.deepEqual(state.steps.map(step => step.requests), [[], requests, requests.slice(1), []])
  assert.deepEqual(state.steps.map(step => step.expected), [undefined, women, official, shoes])
  assert.equal(Object.keys(state.steps[1].metrics).length, 48)
  assert.ok(state.messages.some(m => m.text.includes(official) && /补选.*48/.test(m.text)))
  assert.ok(state.messages.some(m => m.text.includes(shoes) && /核对.*48/.test(m.text)))
  assert.doesNotMatch(JSON.stringify(state.messages), /private/)
})

test('初始身份越界或登录失效时不进入采集', async () => {
  for (const [error, hint] of [['outside', /范围/], ['login', /登录/]]) {
    const state = fixture({ error })
    await assert.rejects(withChrome(() => assert.fail('不应采集'), state), hint)
    assert.deepEqual(state.steps.map(step => step.target), [undefined])
  }
})

test('授权或切店失败允许单店处理，身份变化及店铺错配必须中止且不返回指标', async () => {
  for (const [result, hint, fatal] of [
    [{ error: 'denied' }, /授权/, false],
    [{ error: 'switch' }, /切换/, false],
    [{ error: 'changed', responses }, /变化/, true],
    [{ shop: official, responses }, /店铺|登录/, true],
  ]) {
    const state = fixture({ shop: women }, result, restored)
    await assert.rejects(withChrome(query => query(shoes, requests), state),
      error => error.fatal === fatal && hint.test(error.message) && !error.message.includes('private'))
    if (fatal) assert.deepEqual(state.steps.map(step => step.target), [undefined, shoes])
  }
})

test('保存报表失败时仍恢复原店，并保留原始错误', async () => {
  const state = fixture({ shop: women }, { shop: shoes, responses }, restored)
  await assert.rejects(withChrome(async query => {
    await query(shoes, requests)
    throw new Error('写入失败')
  }, state), /写入失败/)
  assert.deepEqual(state.steps.map(step => step.target), [undefined, shoes, women])
})

test('页面操作失败时指出具体步骤，不回显接口响应或页面信息', async () => {
  for (const [error, hint] of [
    ['configure', /指标配置/], ['scope', /类型/], ['date', /日期/],
    ['response', /响应/], ['incomplete', /48/],
  ]) {
    const state = fixture({ shop: women }, { error, responses, message: 'private' }, restored)
    await assert.rejects(withChrome(query => query(shoes, requests), state),
      issue => !issue.fatal && hint.test(issue.message) && !issue.message.includes('private'))
    assert.equal(state.steps.at(-1).target, women)
    assert.doesNotMatch(JSON.stringify(state.messages), /private/)
  }
})

test('长时间验证只发一次提醒，期间只检查验证状态，恢复时沿用原条件和会话', async () => {
  const state = fixture({ shop: women }, paused, ...Array(35).fill({ waiting: true }), cleared,
    { shop: official, responses }, restored)
  const result = await withChrome(query => query(official, requests), { ...state, token: 'test' })
  assert.deepEqual(result, responses)
  assert.deepEqual(state.steps.map(step => step.action), ['visit', 'visit', ...Array(36).fill('check'), 'resume', 'visit'])
  const resume = state.steps.at(-2)
  assert.equal(resume.target, official)
  assert.deepEqual(resume.requests, requests)
  assert.ok(resume.session && state.steps.every(step => step.session === resume.session))
  assert.equal(state.messages.filter(m => m.waitingForVerification).length, 1)
  assert.ok(state.messages.some(m => m.waitingForVerification && /滑块验证码/.test(m.text)))
  assert.ok(state.messages.some(m => /消失.*核对/.test(m.text)))
})

test('采集和恢复原店时都能独立暂停并继续', async () => {
  const state = fixture({ shop: women }, paused, cleared, { shop: official, responses }, paused, cleared, restored)
  await withChrome(query => query(official, requests), { ...state, token: 'test' })
  const resumed = state.steps.filter(step => step.action === 'resume')
  assert.deepEqual(resumed.map(step => step.target), [official, women])
  assert.deepEqual(resumed.map(step => step.requests), [requests, []])
  assert.equal(state.messages.filter(m => m.waitingForVerification).length, 2)
})

test('等待期间更换账号或关闭标签时中止，不继续访问其他店铺', async () => {
  const changed = fixture({ shop: women }, paused, cleared, { error: 'outside' })
  await assert.rejects(withChrome(query => query(shoes, requests), { ...changed, token: 'test' }), /范围/)
  assert.deepEqual(changed.steps.map(step => step.action), ['visit', 'visit', 'check', 'resume'])
  const closed = fixture({ shop: women }, paused, { error: 'closed' })
  await assert.rejects(withChrome(query => query(shoes, requests), { ...closed, token: 'test' }), /标签/)
  assert.deepEqual(closed.steps.map(step => step.action), ['visit', 'visit', 'check'])
})

test('手动配对停止等待时只清理本次临时标签，禁止继续采集或关闭用户其他标签', async () => {
  const controller = new AbortController()
  const state = fixture({ shop: women }, paused, () => {
    controller.abort()
    return { waiting: true }
  }, { stopped: true })
  const running = withChrome(query => query(official, requests), { ...state, signal: controller.signal })
  await assert.rejects(running, error => error.fatal && /停止|结束/.test(error.message))
  assert.equal(state.messages.filter(m => m.waitingForVerification).length, 1)
  assert.deepEqual(state.steps.map(step => step.action), ['visit', 'visit', 'check', 'cancel'])
  assert.equal(state.steps.at(-1).session, state.steps[0].session)
  assert.ok(state.commands.at(-1).includes('detach'))
  assert.ok(!state.commands.at(-1).includes('--close-tabs'))
})

test('独立会话在成功、请求失败和连接异常后均清理，只在 attach 传递令牌', async () => {
  const sessions = new Set()
  const original = process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN
  const token = 'test-app-token'
  for (const failure of [null, 'run-code', 'attach']) {
    const state = fixture({ shop: women }, { shop: shoes, responses }, restored)
    const calls = []
    const logs = []
    const result = await withChrome(async query => {
      await query(shoes, requests)
      return 'ok'
    }, {
      token, log: value => logs.push(value),
      run: async (args, message, cwd, secret) => {
        calls.push({ args, secret })
        if (failure && args.includes(failure)) throw new Error(failure)
        return state.run(args)
      },
    }).catch(error => error.message)
    assert.equal(result, failure || 'ok')
    const name = calls[0].args.find(arg => arg.startsWith('--session=')).split('=')[1]
    assert.match(name, /^compass-.+/)
    sessions.add(name)
    const detach = calls.at(-1).args
    assert.ok(detach.includes('-s=' + name) && detach.includes('detach') && detach.includes('--close-tabs'))
    assert.equal(calls[0].secret, token)
    assert.ok(calls.slice(1).every(c => c.secret === undefined))
    assert.doesNotMatch(JSON.stringify([logs, calls.map(c => c.args)]), /test-app-token|确认连接/)
  }
  assert.equal(process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN, original)
  assert.equal(sessions.size, 3)
})

test('访问失败且清理失败时同时提示两个问题', async () => {
  await assert.rejects(withChrome(async () => {}, { run: async (args, message) => {
    if (args.includes('attach')) return {}
    throw new Error(message)
  } }), /访问罗盘失败.*无法清理/)
})

test('采集只清理本次 CLI 的临时日志，出错时也保留其他会话和历史文件', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'compass-log-'))
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 4 }))
  const previous = join(cwd, '.playwright-cli', 'console-existing.log')
  await mkdir(join(cwd, '.playwright-cli'))
  await writeFile(previous, 'existing')
  for (const failure of [null, 'attach', 'run-code', 'detach']) {
    const commands = []
    async function run(args, message, dir) {
      commands.push(dir)
      const log = join(dir, '.playwright-cli', 'console-sample.log')
      if (args.includes('attach')) {
        await mkdir(join(dir, '.playwright-cli'), { recursive: true })
        await writeFile(log, 'https://example.invalid/?token=TEST')
      }
      if (args.includes('detach')) assert.match(await readFile(log, 'utf8'), /token=TEST/)
      if (failure && args.includes(failure)) throw new Error(failure)
      return { shop: official }
    }
    const result = await withChrome(() => 'ok', { cwd, run, token: 'test' }).catch(error => error.message)
    assert.equal(result, failure || 'ok')
    assert.equal(new Set(commands).size, 1)
    assert.notEqual(commands[0], cwd)
    assert.deepEqual(await readdir(cwd), ['.playwright-cli'])
    assert.deepEqual(await readdir(join(cwd, '.playwright-cli')), ['console-existing.log'])
    assert.equal(await readFile(previous, 'utf8'), 'existing')
  }
})

test('命令入口在访问 Chrome 前拦截无效参数，不向输出回显敏感参数', () => {
  const entry = new URL('index.mjs', import.meta.url)
  for (const args of [['--password=SECRET'], ['2026-12-25', '2026-11-09'], ['2024-01-01', '--shop', 'SECRET'], []]) {
    const result = spawnSync(process.execPath, [fileURLToPath(entry), ...args], { encoding: 'utf8' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /用法|日期|店铺/)
    assert.doesNotMatch(result.stderr, /SECRET|node:internal/)
  }
})

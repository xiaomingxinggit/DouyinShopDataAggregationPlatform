// 使用独立 Chrome 和临时目录。只替换浏览器采集结果，保留总控台、任务锁和报表读写。
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { createServer } from 'vite'
import { chromium } from '../../playwright-cli/node_modules/playwright-core/index.mjs'
import { runCompass } from '../compass/task.mjs'
import { compassApi } from './compass.mjs'
import { assertNoReportFiles, storedReports, testServerFs } from './storage.e2e.mjs'

const root = resolve(import.meta.dirname, '../..')
const temp = await mkdtemp(join(tmpdir(), 'compass-rankings-web-'))
const shop = 'chikoku鞋类旗舰店'
const product = { kind: 'product', period: '实时' }
const merchant = { kind: 'merchant', period: '近30天' }
const samples = {
  product: {
    shop, from: '2024-02-29', to: '2024-02-29', columns: ['商品名称', '成交金额'],
    rows: Array.from({ length: 200 }, (_, i) => ({ label: String(i + 1), values: ['示例女鞋' + (i + 1), '1,200'] })),
  },
  merchant: {
    shop, from: '2024-01-31', to: '2024-02-29', columns: ['商家名称', '排名变化'],
    rows: [{ label: '1', values: ['示例商家甲', '+2'] }, { label: '2', values: ['示例商家乙', '—'] }],
  },
}
const visits = []
const errors = []
const resume = Promise.withResolvers()
let browser, vite, web

function execute(query, log, token, signal) {
  return runCompass(query, {
    root: temp, log, token, signal,
    connect: (collect, options) => collect(async (target, requests, ranking) => {
      visits.push({ target, requests, ranking, single: options.ranking })
      if (ranking?.kind === 'product') await resume.promise
      return samples[ranking?.kind]
    }),
  })
}

const tab = name => web.getByRole('tab', { name, exact: true })
const radio = name => web.getByRole('radio', { name, exact: true })
const button = name => web.getByRole('button', { name, exact: true })
const history = () => web.getByRole('table', { name: '历史报表' }).locator('tbody tr')

async function verifyPeriods(names, selected) {
  assert.equal(await web.locator('input[type=date], input[name=shop], input[name=scope]').count(), 0)
  assert.equal(await web.getByRole('radio').count(), names.length)
  for (const name of names) assert.equal(await radio(name).isChecked(), name === selected)
  assert.ok(await web.getByText('鞋靴箱包 / 鞋靴 / 女鞋', { exact: true }).isVisible())
}

async function verifyEmpty() {
  await web.getByText('还没有报表，首次采集完成后会显示在这里。').waitFor()
  assert.equal(await history().count(), 0)
  assert.match(await web.getByRole('log').innerText(), /等待执行任务/)
}

async function runTask(query) {
  const response = web.waitForResponse(res => new URL(res.url()).pathname === '/api/compass/start')
  await button('执行任务').click()
  if (query.kind === 'product') {
    // 采集中切换榜单，不应串入日志、跟随切换执行目标或允许并发操作。
    await web.getByRole('status').filter({ hasText: '运行中' }).waitFor()
    assert.ok(await radio('实时').isDisabled())
    await tab('商家榜单').click()
    assert.ok(await web.locator('button[type=submit]').isDisabled())
    await verifyEmpty()
    await tab('商品榜单').click()
    resume.resolve()
  }
  const res = await response
  assert.equal(res.status(), 200)
  assert.deepEqual(res.request().postDataJSON(), query)
  await web.getByRole('status').filter({ hasText: /已完成|执行失败|部分完成/ }).waitFor()
  const logs = await web.getByRole('log').innerText()
  assert.equal(await web.getByRole('status').innerText(), '已完成', logs)
  assert.ok(logs.includes(query.period))
  assert.doesNotMatch(logs, /示例|全部三店|全部类型|恢复原店/)
}

async function verifyReport(query, name) {
  const { kind, period } = query
  const { columns, rows } = samples[kind]
  const row = history()
  await row.first().waitFor()
  assert.equal(await row.count(), 1)
  assert.equal(await row.getByRole('rowheader').innerText(), shop)
  assert.ok(await row.getByText(period, { exact: true }).isVisible())
  assert.ok(await row.getByText(rows.length + ' 条', { exact: true }).isVisible())
  const open = row.getByRole('button', { name: '查看报表' })
  await open.click()
  const dialog = web.getByRole('dialog', { name: name + '报表' })
  await dialog.waitFor()
  const cells = await dialog.locator('tr').evaluateAll(list => list.map(r => [...r.cells].map(c => c.innerText)))
  assert.deepEqual(cells, [['排名', ...columns], ...rows.map(r => [r.label, ...r.values])])
  await web.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await open.evaluate(node => node === document.activeElement))
  const pending = web.waitForEvent('download')
  await row.getByRole('button', { name: '下载 CSV' }).click()
  const file = await pending
  const stored = storedReports(temp).filter(row => row.id.endsWith('_' + kind))
  assert.equal(stored.length, 1)
  const { id, report_json } = stored[0]
  const report = JSON.parse(report_json)
  assert.deepEqual([report.kind, report.period, report.shop, report.columns, report.rows], [kind, period, shop, columns, rows])
  assert.equal(file.suggestedFilename(), shop + '_' + id + '.csv')
  const csv = await readFile(await file.path(), 'utf8')
  const expected = kind === 'product'
    ? ['排名,商品名称,成交金额', ...Array.from({ length: 200 }, (_, i) => (i + 1) + ',示例女鞋' + (i + 1) + ',"1,200"')]
    : ['排名,商家名称,排名变化', "1,示例商家甲,'+2", '2,示例商家乙,—']
  assert.equal(csv, '\uFEFF' + expected.join('\r\n') + '\r\n')
}

try {
  const tokens = { read: async () => '', source: async () => 'manual' }
  const api = compassApi(temp, execute, tokens)
  vite = await createServer({
    root, configFile: false, envFile: false, cacheDir: join(temp, 'vite'),
    plugins: [react(), { name: 'offline-rankings', configureServer(server) { server.middlewares.use(api) } }],
    optimizeDeps: { entries: ['index.html'] },
    server: {
      host: '127.0.0.1', cors: false, watch: null, hmr: false,
      fs: testServerFs(root, temp),
    },
  })
  // 操作系统分配临时端口，不占用用户开发服务的默认端口。
  vite.httpServer.listen(0, '127.0.0.1')
  await once(vite.httpServer, 'listening')
  const local = 'http://127.0.0.1:' + vite.httpServer.address().port
  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--disable-background-networking'] })
  web = await browser.newPage({ serviceWorkers: 'block', acceptDownloads: true, viewport: { width: 1366, height: 768 } })
  web.setDefaultTimeout(10000)
  web.on('pageerror', error => errors.push(error.message))
  await web.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === local && !url.pathname.includes('/output/') && !url.pathname.includes('/backend/data/')) return route.continue()
    errors.push('已阻止访问测试环境外的资源')
    return route.abort()
  })
  await web.goto(local, { waitUntil: 'domcontentloaded' })
  await verifyEmpty()
  await radio('chikoku女鞋旗舰店').check()
  await radio('合作').check()
  await button('近7天').click()
  await tab('经营概况').press('ArrowRight')
  assert.ok(await tab('行业与竞争').evaluate(node => node === document.activeElement))
  await verifyPeriods(['实时', '近1天', '近7天', '近30天'], '实时')
  await radio('近1天').check()
  await tab('商品榜单').press('ArrowRight')
  await verifyPeriods(['近1天', '近7天', '近30天'], '近7天')
  await radio('近30天').check()
  await tab('商家榜单').press('ArrowLeft')
  assert.ok(await radio('近1天').isChecked())
  await button('重置').click()
  assert.ok(await radio('实时').isChecked())
  assert.deepEqual(visits, [])
  await runTask(product)
  await verifyReport(product, '商品榜单')
  await tab('经营概况').click()
  await verifyEmpty()
  assert.ok(await radio('chikoku女鞋旗舰店').isChecked())
  assert.ok(await radio('合作').isChecked())
  assert.equal(await button('近7天').getAttribute('aria-pressed'), 'true')
  await tab('行业与竞争').click()
  await tab('商家榜单').click()
  await verifyEmpty()
  assert.ok(await radio('近30天').isChecked())
  await runTask(merchant)
  await web.reload({ waitUntil: 'domcontentloaded' })
  await tab('商家榜单').waitFor()
  assert.equal(await tab('商家榜单').getAttribute('aria-selected'), 'true')
  await verifyReport(merchant, '商家榜单')
  assert.deepEqual(visits, [product, merchant].map(ranking => ({ target: undefined, requests: [], ranking, single: true })))
  assert.equal(storedReports(temp).length, 2)
  assertNoReportFiles(temp)
  assert.deepEqual(errors, [])
  console.log('已核对经营概况与两种榜单的独立配置、周期、运行锁、单次采集、历史详情和 CSV 下载')
} finally {
  resume.resolve()
  await browser?.close()
  await vite?.close()
  await rm(temp, { recursive: true, force: true, maxRetries: 3 })
}

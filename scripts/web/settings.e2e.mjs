// 用内存中的测试 Token 和模拟任务验证设置界面，不访问用户的配对文件或远端站点。
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { createServer } from 'vite'
import { chromium } from '../../playwright-cli/node_modules/playwright-core/index.mjs'
import { compassApi } from './compass.mjs'
import { testServerFs } from './storage.e2e.mjs'

const root = resolve(import.meta.dirname, '../..')
const temp = await mkdtemp(join(tmpdir(), 'compass-settings-'))
let saved = '', browser, vite
const tokens = {
  read: async () => saved,
  source: async () => saved ? 'saved' : 'manual',
  save: async token => { saved = token },
  clear: async () => { saved = '' },
}
const api = compassApi(temp, async (_, log) => {
  for (let i = 1; i <= 40; i++) log('测试日志 ' + i)
  return 'test'
}, tokens)

try {
  vite = await createServer({
    root, configFile: false, envFile: false, cacheDir: join(temp, 'vite'),
    plugins: [react(), { name: 'offline-settings', configureServer(server) { server.middlewares.use(api) } }],
    optimizeDeps: { entries: ['index.html'] },
    server: { host: '127.0.0.1', cors: false, watch: null, hmr: false, fs: testServerFs(root, temp) },
  })
  vite.httpServer.listen(0, '127.0.0.1')
  await once(vite.httpServer, 'listening')
  const url = 'http://127.0.0.1:' + vite.httpServer.address().port
  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--disable-background-networking'] })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const button = name => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: '系统设置' })
  const toggle = dialog.getByRole('switch', { name: '自动滚动运行日志' })
  const input = dialog.getByLabel('Playwright 扩展 Token')
  const storeUrl = 'https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm'
  const install = dialog.getByRole('link', { name: '安装 Playwright 扩展', exact: true })
  // Chrome 商店标签页受浏览器保护。拦截导航请求，不连接外网或读取商店内容。
  await page.context().route(storeUrl, route => route.abort('aborted'))
  const terminal = page.getByRole('log')
  const open = () => button('系统设置').click()
  await page.goto(url)
  await page.getByText('等待执行任务', { exact: false }).waitFor()
  assert.equal(await page.locator('.topbar').getByText('连接设置').count(), 0)
  await open()
  assert.ok(await toggle.isChecked())
  assert.equal(await install.count(), 0)
  await toggle.uncheck()
  await button('连接设置').click()
  assert.equal(await input.getAttribute('type'), 'password')
  await input.fill('invalid')
  assert.equal(await install.getAttribute('href'), storeUrl)
  assert.equal(await install.getAttribute('target'), '_blank')
  assert.equal(await install.getAttribute('rel'), 'noopener noreferrer')
  const [request] = await Promise.all([
    page.context().waitForEvent('request', { predicate: req => req.url() === storeUrl, timeout: 5000 }),
    install.click(),
  ])
  assert.ok(request.isNavigationRequest())
  assert.equal(request.headers().referer, undefined)
  assert.equal(page.url(), url + '/')
  assert.ok(await dialog.isVisible())
  assert.equal(await input.inputValue(), 'invalid')
  assert.equal(await dialog.locator('.pairing p').count(), 0)
  assert.equal(await page.locator('.console .hint').count(), 0)
  await button('保存设置').click()
  await dialog.getByText(/Token 格式无效/).waitFor()
  assert.equal(saved, '')
  for (const token of ['a'.repeat(43), 'b'.repeat(43)]) {
    await input.fill('PLAYWRIGHT_MCP_EXTENSION_TOKEN=' + token)
    await button('保存设置').click()
    await dialog.getByText('已保存', { exact: true }).waitFor()
    assert.equal(saved, token)
    assert.equal(await input.inputValue(), '')
    assert.ok(!await page.evaluate(value => [localStorage, sessionStorage].some(store =>
      JSON.stringify(store).includes(value)), token))
  }
  await button('清除 Token').click()
  await button('取消清除').click()
  await button('推送配置').click()
  assert.equal(await install.count(), 0)
  assert.equal(await dialog.locator('input:visible, form:visible').count(), 0)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await button('系统设置').evaluate(node => node === document.activeElement))
  await page.reload()
  await open()
  assert.ok(!await toggle.isChecked())
  await button('连接设置').click()
  await dialog.getByText('已保存 Token', { exact: true }).waitFor()
  assert.equal(await input.inputValue(), '')
  await button('清除 Token').click()
  await button('确认清除').click()
  await dialog.getByText('已清除', { exact: true }).waitFor()
  assert.equal(saved, '')
  await button('完成').click()
  await button('执行任务').click()
  await page.getByText('已完成', { exact: true }).waitFor()
  assert.ok(await terminal.evaluate(node => node.scrollTop === 0 && node.scrollHeight > node.clientHeight))
  await open()
  await toggle.check()
  await button('关闭').click()
  assert.ok(await terminal.evaluate(node => node.scrollHeight - node.scrollTop - node.clientHeight < 2))
  await page.setViewportSize({ width: 320, height: 460 })
  await open()
  for (const name of ['基本设置', '连接设置', '推送配置']) {
    await button(name).click()
    assert.equal(await install.isVisible(), name === '连接设置')
    assert.equal(await dialog.locator('#settings-content small, #settings-content p').count(), 0)
    assert.ok(await dialog.evaluate(node => [node, ...node.querySelectorAll('nav, section, form')].every(
      el => el.scrollWidth <= el.clientWidth + 1)))
  }
  assert.deepEqual(errors, [])
  console.log('扩展商店跳转、设置保留、自动滚动、Token 配对、焦点恢复和窄屏均通过')
} finally {
  await browser?.close()
  await vite?.close()
  await rm(temp, { recursive: true, force: true, maxRetries: 3 })
}

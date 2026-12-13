import { once } from 'node:events'
import { join, resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { createServer } from 'vite'
import { chromium } from '../../playwright-cli/node_modules/playwright-core/index.mjs'
import { compassApi } from './compass.mjs'
import { testServerFs } from './storage.e2e.mjs'

const root = resolve(import.meta.dirname, '../..')

// 只允许访问临时数据目录对应的本地测试服务。真实浏览器配置和登录态不参与测试。
export async function offlineConsole(temp, execute, errors) {
  let browser, vite, web
  async function close() {
    await browser?.close()
    await vite?.close()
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
    return { web, close }
  } catch (error) {
    await close()
    throw error
  }
}

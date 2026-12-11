import { app, BrowserWindow, dialog, shell } from 'electron'
import { once } from 'node:events'
import type { Server } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

type Collector = { server: Server; close: () => Promise<void> }

const require = createRequire(import.meta.url)
const root = app.getAppPath()
const { createCollectorServer, HOST, DEFAULT_PORT } = require(join(root, 'backend/src/collector/server.js')) as {
  createCollectorServer: (options: { sendSummary?: (content: string) => Promise<void> }) => Collector
  HOST: string
  DEFAULT_PORT: number
}
const { configuredDingTalkSender } = require(join(root, 'backend/src/notifications/dingtalk.js')) as {
  configuredDingTalkSender: () => ((content: string) => Promise<void>) | undefined
}
const serviceMarker = 'douyin-shop-data-aggregation-platform'

let mainWindow: BrowserWindow | null = null
let collector: Collector | null = null
let localOrigin: string
let shuttingDown = false

async function hasCollector(origin: string) {
  try {
    const response = await fetch(`${origin}/api/compass/status`, {
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    })
    const recognized = response.ok && response.headers.get('X-Compass-Service') === serviceMarker
    await response.body?.cancel()
    if (!recognized) throw new Error('本机采集端口已被其他服务占用。')
    return true
  } catch (error) {
    if ((error as { cause?: { code?: string } }).cause?.code === 'ECONNREFUSED') return false
    throw error
  }
}

async function startCollector() {
  const port = Number(process.env.PORT ?? DEFAULT_PORT)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 须为 1 到 65535。')
  const origin = `http://${HOST}:${port}`
  if (await hasCollector(origin)) return origin

  const local = createCollectorServer({ sendSummary: configuredDingTalkSender() })
  try {
    local.server.listen(port, HOST)
    await once(local.server, 'listening')
  } catch (error) {
    await local.close()
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE' && await hasCollector(origin)) return origin
    throw error
  }
  collector = local
  return origin
}

async function openWindow() {
  const win = new BrowserWindow({
    title: '罗盘采集总控',
    width: 1440,
    height: 920,
    webPreferences: {
      preload: fileURLToPath(new URL('../preload/index.cjs', import.meta.url)),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  })
  mainWindow = win
  win.on('closed', () => { mainWindow = null })

  const installUrl = `${localOrigin}/compass_collector.user.js`
  function openInstaller(url: string) {
    if (url === installUrl) void shell.openExternal(url).catch(console.error)
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    openInstaller(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (url === `${localOrigin}/`) return
    event.preventDefault()
    openInstaller(url)
  })
  win.webContents.on('will-redirect', event => event.preventDefault())

  await win.loadURL(`${localOrigin}/`)
}

function showStartupError(error: unknown) {
  dialog.showErrorBox('罗盘采集总控启动失败', error instanceof Error ? error.message : String(error))
  app.quit()
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (mainWindow?.isMinimized()) mainWindow.restore()
    mainWindow?.focus()
  })
  app.whenReady().then(async () => {
    localOrigin = await startCollector()
    await openWindow()
    app.on('activate', () => { if (!mainWindow) void openWindow().catch(showStartupError) })
  }).catch(showStartupError)

  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
  app.on('before-quit', event => {
    if (!collector) return
    event.preventDefault()
    if (shuttingDown) return
    shuttingDown = true
    void collector.close().catch(console.error).finally(() => {
      collector = null
      app.quit()
    })
  })
} else {
  app.quit()
}

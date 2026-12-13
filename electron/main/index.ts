import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRunner } from './runner.mjs'
import { listReports, readReport, reportDirectory } from '../../scripts/compass/storage.mjs'
import { playwrightExtensionUrl, type Query, type TaskKind } from '../../src/runtime'

const preload = fileURLToPath(new URL('../preload/index.cjs', import.meta.url))
const renderer = fileURLToPath(new URL('../../dist/desktop/index.html', import.meta.url))
const devServer = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL
const root = app.isPackaged ? process.resourcesPath : app.getAppPath()
const reports = app.isPackaged ? app.getPath('userData') : root

// 保留外置脚本的相对路径和 queryPage.toString()，避免打包器改写浏览器执行的函数。
const runner = createRunner(async (query, log) => {
  const entry = pathToFileURL(join(root, 'scripts/compass/task.mjs')).href
  const { runCompass } = await import(/* @vite-ignore */ entry)
  return runCompass(query, { root: reports, log })
}, state => {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('compass:change', state)
  if (state.status !== 'running' && !BrowserWindow.getAllWindows().length && process.platform !== 'darwin') {
    app.quit()
  }
})

function registerHandlers() {
  function handle<T>(channel: string, action: (input: T) => unknown) {
    ipcMain.handle(channel, (event, input: T) => {
      const frame = event.senderFrame
      if (!frame || frame !== event.sender.mainFrame ||
          new URL(frame.url).href !== new URL(devServer || pathToFileURL(renderer)).href) {
        throw new Error('无法从此页面操作任务')
      }
      return action(input)
    })
  }
  handle('compass:start', (input: Query) => runner.start(input))
  handle('compass:state', runner.snapshot)
  handle('compass:list', (kind: TaskKind) => listReports(reports, kind))
  handle('compass:read', (id: string) => readReport(reports, id))
  handle('compass:folder', async (id: string) => {
    const error = await shell.openPath(await reportDirectory(reports, id))
    if (error) throw new Error('无法打开报表文件夹')
  })
}

async function createWindow() {
  const window = new BrowserWindow({
    width: 1160,
    height: 880,
    minWidth: 360,
    minHeight: 440,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#f5f6fa',
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  window.once('ready-to-show', () => window.show())
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url === playwrightExtensionUrl) {
      void shell.openExternal(playwrightExtensionUrl).catch(() => {
        dialog.showErrorBox('无法打开 Chrome 应用商店', '请检查系统默认浏览器设置。')
      })
    }
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())

  if (devServer) {
    await window.loadURL(devServer)
  } else {
    await window.loadFile(renderer)
  }
}

function openWindow() {
  void createWindow().catch((error: unknown) => {
    console.error('Unable to load the app window.', error)
    app.quit()
  })
}

function restoreWindow() {
  const [win] = BrowserWindow.getAllWindows()
  if (!win) return openWindow()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', restoreWindow)
  void app.whenReady().then(() => {
    registerHandlers()
    openWindow()
    app.on('activate', restoreWindow)
  })
}

app.on('window-all-closed', () => {
  // 让正在执行的查询完成入库，并在 finally 中断开自己的 Chrome 会话。
  if (process.platform !== 'darwin' && runner.snapshot().status !== 'running') app.quit()
})

// Electron 的 Node 模式仍报告 versions.electron。Playwright 使用的 Commander
// 会据此只跳过 EXE，把 cliDaemon.js 误当成会话名。仅在守护进程中让它跳过脚本路径。
if (process.versions.electron && process.env.ELECTRON_RUN_AS_NODE === '1' &&
    /[\\/]playwright-core[\\/]lib[\\/]entry[\\/]cliDaemon\.js$/.test(process.argv[1])) {
  process.defaultApp = true
  delete process.env.NODE_OPTIONS
}

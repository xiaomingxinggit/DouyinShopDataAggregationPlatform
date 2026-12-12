import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const tokenPath = process.platform === 'win32' && process.env.LOCALAPPDATA
  ? join(process.env.LOCALAPPDATA, 'DouyinShopDataAggregationPlatform', 'playwright-token.dpapi')
  : undefined

export function normalizeToken(value) {
  if (typeof value !== 'string') return ''
  const token = value.trim().replace(/^PLAYWRIGHT_MCP_EXTENSION_TOKEN\s*=\s*/, '')
  return /^[A-Za-z0-9_-]{32,256}={0,2}$/.test(token) ? token : ''
}

// Windows DPAPI 绑定当前用户。数据仅经标准输入输出传递，不拼入命令。
function crypt(input, decrypt) {
  const exe = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $data = [Convert]::FromBase64String([Console]::In.ReadToEnd())
    $result = [System.Security.Cryptography.ProtectedData]::${decrypt ? 'Unprotect' : 'Protect'}(
      $data, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Out.Write([Convert]::ToBase64String($result))
  `
  return new Promise((resolve, reject) => {
    const child = execFile(exe, ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 10000 }, (error, stdout) => {
        if (error || !stdout) reject(new Error('无法使用 Windows 账户加密存储'))
        else resolve(Buffer.from(stdout, 'base64'))
      })
    child.stdin.on('error', reject)
    child.stdin.end(input.toString('base64'))
  })
}

export function createTokenStore(file = tokenPath, fallback = process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN) {
  async function source() {
    if (file && process.platform === 'win32') {
      try {
        await access(file)
        return 'saved'
      } catch (error) {
        if (error.code !== 'ENOENT') throw new Error('无法访问连接设置')
      }
    }
    return fallback ? 'environment' : 'manual'
  }

  async function read() {
    if (await source() !== 'saved') return fallback
    try {
      const token = normalizeToken((await crypt(await readFile(file), true)).toString('utf8'))
      if (token) return token
    } catch {
      // 不将解密错误、文件路径或密文传给任务日志。
    }
    throw new Error('无法读取已保存的 Token，请在连接设置中重新保存或清除。')
  }

  async function save(value) {
    const token = normalizeToken(value)
    if (!token || !file || process.platform !== 'win32') throw new Error('无法保存连接设置')
    const sealed = await crypt(Buffer.from(token), false)
    await mkdir(dirname(file), { recursive: true })
    const temp = file + '.' + randomUUID()
    try {
      await writeFile(temp, sealed, { flag: 'wx', mode: 0o600 })
      await rename(temp, file)
    } finally {
      await rm(temp, { force: true })
    }
  }

  return { source, read, save, clear: async () => { if (file) await rm(file, { force: true }) } }
}

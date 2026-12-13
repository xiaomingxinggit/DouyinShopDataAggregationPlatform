import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { listReports, readReport, readReportFiles, readStoredReport } from '../compass/storage.mjs'
import { isSection } from '../compass/sections.mjs'
import { createRunner } from '../../electron/main/runner.mjs'
import { createTokenStore, normalizeToken } from './token.mjs'

const prefix = '/api/compass/'

function sameOrigin(req) {
  const { host, origin } = req.headers
  if (req.socket.remoteAddress !== '127.0.0.1' || !/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return false
  if (origin) return origin === 'http://' + host
  return req.headers['sec-fetch-site'] === 'same-origin'
}

export function compassApi(root, execute, tokens = createTokenStore()) {
  const clients = new Set()
  const event = state => 'data: ' + JSON.stringify(state) + '\n\n'
  const runner = createRunner(async (query, log, signal) => execute(query, log, await tokens.read(), signal), state => {
    for (const client of clients) client.write(event(state))
  })

  return async function handle(req, res, next) {
    if (!req.url.startsWith(prefix)) return next()
    const action = req.url.slice(prefix.length)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    const send = (status, data) => res.writeHead(status).end(JSON.stringify(data))
    if (!sameOrigin(req)) return send(403, '仅允许本机同源访问')
    if (action === 'events' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      clients.add(res)
      res.on('close', () => clients.delete(res))
      res.write(event(runner.snapshot()))
      return
    }
    if (req.method !== 'POST') return send(405, '请求方法无效')
    if (req.headers['content-type'] !== 'application/json') return send(415, '仅接受 JSON')

    let input
    try {
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 1024) return send(413, '请求过大')
        chunks.push(chunk)
      }
      input = JSON.parse(Buffer.concat(chunks).toString())
    } catch {
      return send(400, '请求格式无效')
    }
    if (action === 'token') {
      try {
        if (input?.action === 'save') {
          const token = normalizeToken(input.token)
          if (!token) return send(400, 'Token 格式无效')
          await tokens.save(token)
        } else if (input?.action === 'clear') {
          await tokens.clear()
        } else if (input?.action !== 'status') {
          return send(400, '操作无效')
        }
        return send(200, { source: await tokens.source() })
      } catch {
        return send(500, '无法读写本机连接设置')
      }
    }
    if (action === 'stop-waiting') {
      if (typeof input?.waitId !== 'string' || !input.waitId) return send(400, '缺少有效的等待编号')
      if (!runner.stopWaiting(input.waitId)) return send(409, '本次等待已结束')
      return send(200, null)
    }
    if (action === 'start') {
      if (runner.snapshot().status === 'running') return send(409, '任务正在运行')
      try {
        await runner.start(input)
        return send(200, null)
      } catch {
        return send(400, '采集任务或筛选条件无效')
      }
    }
    try {
      if (action === 'list') return send(200, await listReports(root, input?.kind))
      if (action === 'report') return send(200, await readReport(root, input?.id))
      if (action === 'json') {
        // 新分区在采集页已清洗，旧经营报表可能带原始请求，仅开放已有的 CSV 导出。
        const report = await readStoredReport(root, input?.id)
        if (!isSection(report.kind)) return send(404, '该报表不支持下载 JSON')
        return send(200, report)
      }
      if (action === 'csv') {
        const { csv } = await readReportFiles(root, input?.id)
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8' })
        return res.end(csv)
      }
    } catch {
      return send(404, '无法读取报表，请检查数据库和报表编号')
    }
    return send(404, '接口不存在')
  }
}

/** @returns {import('vite').Plugin} */
export function compassPlugin() {
  return {
    name: 'local-compass',
    configureServer(server) {
      const root = server.config.root
      // 原生加载脚本，保留 Playwright 执行的 queryPage.toString() 和 CLI 相对路径。
      const entry = pathToFileURL(join(root, 'scripts/compass/task.mjs')).href
      server.middlewares.use(compassApi(root, async (query, log, token, signal) => {
        const { runCompass } = await import(entry)
        return runCompass(query, { root, log, token, signal })
      }))
    },
  }
}

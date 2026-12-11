const { createCollectorServer, HOST, DEFAULT_PORT } = require('./collector/server.js')
const { configuredDingTalkSender } = require('./notifications/dingtalk.js')

const port = Number(process.env.PORT ?? DEFAULT_PORT)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('PORT 须为 1 到 65535。')
  process.exit(1)
}

const { server, close } = createCollectorServer({ sendSummary: configuredDingTalkSender() })
server.once('error', async error => {
  console.error(`罗盘采集服务无法启动 (${error.code ?? 'unknown'})。`)
  await close().catch(() => {})
  process.exitCode = 1
})

server.listen(port, HOST, () => console.log(`罗盘采集服务 http://${HOST}:${port}`))

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => void close().catch(() => { process.exitCode = 1 }))
}

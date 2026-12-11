const { createHmac } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { parseEnv } = require('node:util')

function readDingTalkConfig() {
  let fileConfig = {}
  try {
    fileConfig = parseEnv(readFileSync(resolve(__dirname, '../../../.env'), 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('无法读取项目的 .env 配置。')
  }
  return {
    webhook: process.env.DINGTALK_WEBHOOK_URL ?? fileConfig.DINGTALK_WEBHOOK_URL,
    secret: process.env.DINGTALK_SECRET ?? fileConfig.DINGTALK_SECRET,
  }
}

function configuredDingTalkSender() {
  const config = readDingTalkConfig()
  if (!config.webhook?.trim() || !config.secret?.trim()) return undefined
  return content => sendDingTalkText(content, config)
}

async function sendDingTalkText(content, { webhook, secret } = {}) {
  if (typeof content !== 'string' || !content.trim()) throw new Error('钉钉消息不能为空。')
  if (!webhook?.trim() || !secret?.trim()) {
    throw new Error('请配置 DINGTALK_WEBHOOK_URL 和 DINGTALK_SECRET。')
  }

  const url = URL.parse(webhook.trim())
  if (!url || url.origin !== 'https://oapi.dingtalk.com' || url.pathname !== '/robot/send'
    || url.username || url.password || url.hash || !url.searchParams.get('access_token')?.trim()) {
    throw new Error('DINGTALK_WEBHOOK_URL 须为包含 access_token 的钉钉机器人地址。')
  }

  const timestamp = String(Date.now())
  const signingKey = secret.trim()
  const sign = createHmac('sha256', signingKey).update(`${timestamp}\n${signingKey}`).digest('base64')
  url.searchParams.set('timestamp', timestamp)
  url.searchParams.set('sign', sign)

  let response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ msgtype: 'text', text: { content } }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    })
  } catch (error) {
    throw new Error(error.name === 'TimeoutError' ? '请求钉钉超时。' : '无法连接钉钉 Webhook。')
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`钉钉 Webhook 返回 HTTP ${response.status}。`)
  }

  const result = await response.json().catch(() => null)
  if (!Number.isInteger(result?.errcode)) throw new Error('钉钉 Webhook 返回了无效响应。')
  if (result.errcode !== 0) throw new Error(`钉钉拒绝发送消息（errcode ${result.errcode}）。`)
}

module.exports = { configuredDingTalkSender, sendDingTalkText }

if (require.main === module) {
  const args = process.argv.slice(2)
  const content = args.length ? args.join(' ') : '【罗盘采集总控】钉钉机器人 Webhook 试发消息。'
  sendDingTalkText(content, readDingTalkConfig()).then(() => console.log('钉钉已接受消息。')).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}

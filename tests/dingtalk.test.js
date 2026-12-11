const assert = require('node:assert/strict')
const { test } = require('node:test')
const { sendDingTalkText } = require('../backend/src/notifications/dingtalk.js')

const endpoint = 'https://oapi.dingtalk.com/robot/send'
const config = { webhook: `${endpoint}?access_token=fake-token`, secret: 'local-test-secret' }

test('sends a signed DingTalk text message', async t => {
  t.mock.method(Date, 'now', () => 1700000000001)
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ errcode: 0 }))
  const content = '罗盘采集总控钉钉机器人测试'

  assert.equal(await sendDingTalkText(content, config), undefined)
  assert.equal(request.mock.callCount(), 1)
  const [address, options] = request.mock.calls[0].arguments
  const url = new URL(address)
  assert.equal(`${url.origin}${url.pathname}`, endpoint)
  assert.equal(url.searchParams.get('access_token'), 'fake-token')
  assert.equal(url.searchParams.get('timestamp'), '1700000000001')
  assert.match(url.search, /[?&]sign=If%2Fa83jvMKqTfQ3ObjnqTvjJ08u7Mbop1NNZnT%2Blbdc%3D(?:&|$)/)
  assert.equal(options.method, 'POST')
  assert.match(new Headers(options.headers).get('content-type'), /^application\/json\b/i)
  assert.deepEqual(JSON.parse(options.body), { msgtype: 'text', text: { content } })
})

test('rejects a DingTalk API error returned with HTTP 200', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ errcode: 310000, errmsg: 'invalid sign' }))

  await assert.rejects(sendDingTalkText('测试', config), /310000/)
})

test('rejects other webhook destinations or missing access tokens before sending', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ errcode: 0 }))

  const invalidWebhooks = [
    'http://oapi.dingtalk.com/robot/send?access_token=fake-token',
    'https://oapi.dingtalk.com.example.test/robot/send?access_token=fake-token',
    'https://oapi.dingtalk.com/robot/other?access_token=fake-token',
    endpoint,
  ]
  for (const webhook of invalidWebhooks) {
    await assert.rejects(sendDingTalkText('测试', { ...config, webhook }))
  }
  assert.equal(request.mock.callCount(), 0)
})

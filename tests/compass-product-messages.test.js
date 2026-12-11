const assert = require('node:assert/strict')
const test = require('node:test')
const { formatCompassMessages, formatCompassSummary } = require('../backend/src/notifications/compass-summary.js')

const shops = [1, 2, 3].map(id => ({ id: String(id), name: `样例店铺${id}` }))
const captures = shops.map(shop => ({ shop, event: { recordedAt: '2026-12-11T08:00:00.000Z', data: { data: { pay_cnt: 5 } } } }))

function row(id, name) {
  return { cell_info: {
    product_info: { product_id_value: { value: { value: id } }, product_name_value: { value: { value_str: name } } },
    pay_amt: { pay_amt_index_values: { index_values: { value: { value: 12345, unit: 3 } } } },
    pay_cnt: { index_values: { value: { value: 0, unit: 5 } } },
    product_show_ucnt: { index_values: { value: { value: 31, unit: 5 } } },
    product_click_ucnt: { index_values: { value: { value: 10, unit: 5 } } },
  } }
}

function productArchive(shop, rows) {
  return { shop, event: {
    recordedAt: '2026-12-11T08:01:00.000Z',
    query: { begin_date: '2026/12/10 00:00:00', end_date: '2026/12/10 00:00:00', page_no: '2' },
    data: { data: rows, page_result: { total: rows.length } },
  } }
}

test('combines overview and product metrics by shop while distinguishing missing and empty product archives', () => {
  const overview = formatCompassSummary('近1天', captures)
  assert.deepEqual(formatCompassMessages('近1天', captures), [overview])
  const messages = formatCompassMessages('近1天', captures, [productArchive(shops[2], []),
    productArchive(shops[0], [row('1234567890123456789', '测试\n商品')])])

  assert.equal(messages.length, 1)
  const [message] = messages
  assert.ok(message.startsWith(overview))
  assert.match(message, /【样例店铺1 · 商品列表】\n2026-12-10[^\n]*第 2 页[^\n]*本页 1 件/)
  assert.match(message, /测试 商品 · ID 1234567890123456789 · 用户支付金额 [¥￥]123\.45 · 成交订单数 0 · 商品曝光人数 31 · 商品点击人数 10/)
  assert.match(message, /【样例店铺2 · 商品列表】\n暂无商品列表归档/)
  assert.match(message, /【样例店铺3 · 商品列表】\n[^\n]*本页 0 件[^\n]*\n本页没有商品/)
})

test('packs long product details without losing rows or cutting UTF-16 characters', () => {
  const ids = Array.from({ length: 30 }, (_, index) => `123456789012345${String(index).padStart(4, '0')}`)
  const products = [productArchive(shops[0], ids.map(id => row(id, '超长示例商品🌟'.repeat(30))))]
  const messages = formatCompassMessages('近1天', captures, products)

  assert.ok(messages.length > 2)
  assert.equal(messages[0], formatCompassSummary('近1天', captures))
  for (const message of messages.slice(1)) {
    assert.ok(message.length <= 3950)
    assert.equal(message, message.toWellFormed())
    assert.match(message, /^罗盘商品明细/)
  }
  const detail = messages.slice(1).join('\n')
  for (const id of ids) assert.equal(detail.split(`ID ${id}`).length, 2)
  assert.match(detail, /【样例店铺1 · 商品列表】/)
  assert.match(detail, /【样例店铺3 · 商品列表】\n暂无商品列表归档/)
})

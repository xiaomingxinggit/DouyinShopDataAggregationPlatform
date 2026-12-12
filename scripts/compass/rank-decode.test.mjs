import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeRankPage } from './rank-decode.mjs'

function productPage() {
  const card = {
    product_info: { id: '9182345678901234567', name: '女鞋', price_bin: '¥237.4-¥309', qr_code: 'PRIVATE' },
    shop_info: { shop_id: '001', shop_name: '鞋店', url: 'https://PRIVATE' },
    rank: 1, promote: { unit: 'number', value: 12 }, newly_on_ranking: false,
    pay_amt: { value_range: [{ unit: 'price', value: 75000000 }, { unit: 'price', value: 100000000 }] },
    pay_cnt: { value_range: [{ unit: 'number', value: 0 }, { unit: 'number', value: 100 }] },
    click_pay_rate: { value_range: [{ unit: 'ratio', value: 0.07 }, { unit: 'ratio', value: 0.0825 }] },
    product_click_cnt: {},
  }
  const data_head = [
    { index_display: '用户支付金额', index_name: 'pay_amt' },
    { index_display: '商品点击次数', index_name: 'product_click_cnt' },
    { index_display: '成交订单数', index_name: 'pay_cnt' },
    { index_display: '点击支付率', index_name: 'click_pay_rate' },
  ]
  return { st: 0, data: { card_list: [card], data_head, page_result: { page_no: 1, page_size: 10, total: 1 } } }
}

test('商品按表头排列指标，换算分和比率，区分零和缺失，保留长 ID 并丢弃链接', () => {
  const body = productPage()
  assert.deepEqual(decodeRankPage('product', body, 1, 10), {
    columns: ['商品名称', '商品ID', '店铺名称', '店铺ID', '价格带', '排名变化',
      '用户支付金额', '商品点击次数', '成交订单数', '点击支付率'],
    rows: [{ label: '1', values: ['女鞋', '9182345678901234567', '鞋店', '001', '¥237.4-¥309',
      '+12', '¥750000-¥1000000', '', '0-100', '7%-8.25%'] }],
    total: 1,
  })
  body.data.data_head.push({ index_display: '商品曝光次数', index_name: 'show_cnt' },
    { index_display: '成交件数', index_name: 'pay_combo_cnt' })
  const card = body.data.card_list[0]
  card.newly_on_ranking = true
  card.promote = { unit: 'nan' }
  card.show_cnt = { value_range: [{ unit: 'number', value: 9 }, { unit: 'number', value: 10 }] }
  const { columns, rows } = decodeRankPage('product', body, 1, 10)
  assert.deepEqual(columns.slice(-2), ['商品曝光次数', '成交件数'])
  assert.deepEqual(rows[0].values.slice(-2), ['9-10', ''])
  assert.equal(rows[0].values[5], '新上榜')
})

test('商品榜第 20 页必须逐条匹配第 191 到 200 名，价格或排名变化缺失时留空', () => {
  const body = productPage()
  const sample = body.data.card_list[0]
  body.data.page_result = { page_no: 20, page_size: 10, total: 200 }
  body.data.card_list = Array.from({ length: 10 }, (_, i) => ({
    ...sample, rank: 191 + i, product_info: { id: String(500 + i), name: '商品' + i }, promote: { unit: 'nan' },
  }))
  const { rows } = decodeRankPage('product', body, 20, 10)
  assert.equal(rows.length, 10)
  assert.deepEqual(rows.at(-1).values.slice(0, 6), ['商品9', '509', '鞋店', '001', '', ''])
  assert.equal(rows.at(-1).label, '200')
  body.data.card_list[4].rank = 196
  assert.throws(() => decodeRankPage('product', body, 20, 10), /排名/)
})

test('商家榜剔除置顶本店，按尾页实际名次保存商家、成交商品和六项指标', () => {
  const cells = {
    is_self: { value: { unit: 5, value: 0 } },
    rank: { index_values: { value: { unit: 5, value: 21 }, last_period_change: { unit: 5, value: -2 },
      extra_value: { first_on_rank: { unit: 5, value: 0 } } } },
    shop: { shop: { shop_id: '009', shop_name: '鞋店', image: 'PRIVATE' } },
    product_list: { product_list: [
      { product_id: '56', product_name: '鞋一', qr_code: 'PRIVATE' },
      { product_id: '57', product_name: '鞋二', image: 'PRIVATE' },
    ] },
    pay_amt: { index_values: { extra_value: { lower: { unit: 3, value: 500000000 }, upper: { unit: 3, value: 750000000 } } } },
    pay_cnt: { index_values: { extra_value: { lower: { unit: 5, value: 2 }, upper: { unit: 5, value: 5 } } } },
    product_show_ucnt: {}, pay_user_unit_price: { index_values: { value: { unit: 3, value: 1999 } } },
    product_click_ucnt: { index_values: { value: { unit: 5, value: 0 } } },
    pay_ucnt: { index_values: { value: { unit: 5, value: 2 } } },
  }
  const pinned = { is_self: { value: { unit: 5, value: 1 } }, rank: { index_values: { value: { unit: 5, value: 751 } } } }
  const table = { page_result: { page_no: 2, page_size: 20, total: 21 },
    basic_meta: Object.keys(cells).map(index_name => ({ index_name })),
    data: [{ cell_info: pinned }, { cell_info: cells }] }
  const body = { st: 0, data: { module_data: { search_shop_rank: { compass_general_table_value: table } } } }
  assert.deepEqual(decodeRankPage('merchant', body, 2, 20), {
    columns: ['店铺名称', '店铺ID', '排名变化', '用户支付金额', '成交订单数', '商品曝光人数', '客单价',
      '商品点击人数', '成交人数', 'TOP成交商品', 'TOP成交商品ID'],
    rows: [{ label: '21', values: ['鞋店', '009', '-2', '¥5000000-¥7500000', '2-5', '', '¥19.99',
      '0', '2', '鞋一、鞋二', '56、57'] }],
    total: 21,
  })
  cells.rank.index_values.extra_value.first_on_rank.value = 1
  assert.equal(decodeRankPage('merchant', body, 2, 20).rows[0].values[2], '新上榜')
  table.data.shift()
  assert.equal(decodeRankPage('merchant', body, 2, 20).rows[0].label, '21')
})

test('拒绝错误状态、错页、漏行、排名跳号、重复 ID 和无效列，不回显响应内容', () => {
  for (const mutate of [
    body => { body.st = 1; body.msg = 'PRIVATE' },
    body => { body.data.page_result.page_no = 2 },
    body => { body.data.page_result.page_size = 20 },
    body => { body.data.page_result.total = 2 },
    body => { body.data.page_result.total = 0 },
    body => { body.data.page_result.total = 201 },
    body => { body.data.card_list[0].rank = 2 },
    body => { body.data.card_list[0].product_info.name = '  //PRIVATE/path' },
    body => { body.data.page_result.total = 2; body.data.card_list.push({ ...body.data.card_list[0], rank: 2 }) },
    body => { body.data.data_head[0].index_display = 'https://PRIVATE' },
    body => { body.data.data_head.push(body.data.data_head[0]) },
  ]) {
    const body = productPage()
    mutate(body)
    assert.throws(() => decodeRankPage('product', body, 1, 10), error => !error.message.includes('PRIVATE'))
  }
})

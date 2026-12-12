import assert from 'node:assert/strict'
import test from 'node:test'
import { origin } from './report.mjs'
import { matchRank, rankTarget } from './rank-page.mjs'

const now = Date.parse('2026-12-11T16:10:00Z')
const product = rankTarget({ kind: 'product', period: '实时' }, now)
const merchant = rankTarget({ kind: 'merchant', period: '近7天' }, now)
const base = {
  industry_id: '16', page_size: '10', page_no: '1', date_type: '1', activity_id: '',
  begin_date: '2026/12/12 00:00:00', end_date: '2026/12/12 00:00:00',
}
function url(path, params) {
  return new URL(origin + '/compass_api/shop/mall/' + path + '?' + new URLSearchParams({ ...base, ...params }))
}

test('榜单仅允许页面快捷周期，按北京时间核对，商品实时和昨天不能混用', () => {
  assert.equal(product.from, '2026-12-12')
  assert.equal(product.to, product.from)
  assert.equal(merchant.from, '2026-12-05')
  assert.equal(merchant.to, '2026-12-11')
  assert.equal(rankTarget({ kind: 'product', period: '近30天' }, now).from, '2026-11-12')
  assert.throws(() => rankTarget({ kind: 'merchant', period: '实时' }, now))
})

test('商品卡榜排除错页、错误排序、日期、四级子类及非同源响应', () => {
  const productUrl = patch => url('product_rank/product_card_hot_v2', {
    category_id: '1000000957,1000000961', brand_type: '-1', sort_field: 'pay_amt',
    is_asc: 'false', price_bin: '', search_info: '', rank_data_type: '1', top_myshop: 'false', ...patch,
  })
  const match = value => matchRank(value, origin, product, 1)
  assert.deepEqual(match(productUrl({ token: 'PRIVATE' })), { pageSize: 10 })
  assert.deepEqual(match(productUrl({ price_bin: '不限' })), { pageSize: 10 })
  for (const patch of [{ date_type: '20' }, { industry_id: '15' }, { category_id: '1000000957,1000000961,123' },
    { page_no: '2' }, { sort_field: 'other' }, { is_asc: 'true' }, { price_bin: '0,50' },
    { search_info: 'other' }, { begin_date: '2026/12/11 00:00:00' }]) assert.equal(match(productUrl(patch)), null)
  assert.equal(match(new URL(productUrl().href + '&page_no=1')), null)
  assert.equal(match(new URL(productUrl().href.replace(origin, 'https://example.org'))), null)
})

test('商家总榜只接收商品卡经营载体，条件不限，排除商品榜及其他类目', () => {
  const merchantUrl = patch => url('market/shop_rank', {
    category_id: '1000000961', content_type: '3', rank_type: '0', brand_type: '0',
    begin_date: '2026/12/05 00:00:00', end_date: '2026/12/11 00:00:00', date_type: '21',
    is_activity: 'false', pay_amt_lower: '-1', pay_amt_upper: '-1', page_no: '2', page_size: '20', ...patch,
  })
  const match = value => matchRank(value, origin, merchant, 2)
  assert.deepEqual(match(merchantUrl()), { pageSize: 20 })
  for (const patch of [{ rank_type: '1' }, { category_id: '1000000957' }, { content_type: '0' },
    { brand_type: '1' }, { pay_amt_lower: '100' }]) assert.equal(match(merchantUrl(patch)), null)
})

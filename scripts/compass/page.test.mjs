import test from 'node:test'
import assert from 'node:assert/strict'
import { matchOverview, checkedShop, publishedRange } from './page.mjs'
import { buildRequests, origin } from './report.mjs'
import { shopIds, shopNames } from './shops.mjs'

const [target] = buildRequests('2026-12-10', '2026-12-11', '自营')
const base = origin + '/compass_api/shop/common/homepage/core_index_v3'
const params = {
  begin_date: '2026/12/10 00:00:00', end_date: '2026/12/11 00:00:00',
  date_type: '999', operate_type: '1', activity_id: '', index_selected: 'income_amt,pay_amt',
}
const url = (update = {}) => base + '?' + new URLSearchParams({ ...params, ...update })

test('凌晨快捷周期按罗盘已发布日期对齐，不能缩短周期或影响实时和自定义', () => {
  const expected = { ...target, preset: '近7天', from: '2026-12-06', to: '2026-12-12' }
  const actual = new URL(url({ begin_date: '2026/12/05 00:00:00', date_type: '21' }))
  const adjusted = publishedRange(expected, actual)
  assert.deepEqual(adjusted, { ...expected, from: '2026-12-05', to: '2026-12-11' })
  assert.ok(matchOverview(actual.href, adjusted, origin))
  assert.equal(matchOverview(url({ date_type: '21' }), adjusted, origin), null)
  for (const preset of ['实时', undefined]) {
    const strict = { ...expected, preset }
    assert.equal(publishedRange(strict, actual), strict)
  }
  const old = new URL(url({ end_date: '2026/12/01 00:00:00' }))
  assert.equal(publishedRange(expected, old), expected)
  assert.deepEqual(publishedRange({ period: '近1天', from: expected.to, to: expected.to }, actual),
    { period: '近1天', from: '2026-12-11', to: '2026-12-11' })
})

test('经营概况按官方快捷周期编码匹配，近1天与同日自定义互不混用', () => {
  for (const [preset, date_type] of Object.entries({ 实时: '1', 近1天: '20', 近7天: '21', 近30天: '23' })) {
    const selection = { ...target, preset }
    assert.ok(matchOverview(url({ date_type }), selection, origin))
    assert.equal(matchOverview(url(), selection, origin), null)
  }
})

test('仅采纳本次页面操作的同源日期、售卖类型和经营概况接口，剔除动态参数', () => {
  const match = value => matchOverview(value, target, origin)
  const result = match(url({ token: 'PRIVATE', dynamic: 'PRIVATE' }))
  assert.deepEqual(result.selectedKeys, ['income_amt', 'pay_amt'])
  assert.deepEqual(Object.fromEntries(new URL(result.request.url).searchParams), params)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/)
  for (const input of [
    url({ date_type: '1' }), url({ activity_id: 'promo' }), url({ operate_type: '2' }),
    url({ begin_date: '2026/12/09 00:00:00' }), url({ end_date: '2026/12/12 00:00:00' }),
    url({ index_selected: '' }), url({ index_selected: 'income_amt,income_amt' }),
    url().replace(origin,'https://example.org'), url().replace('core_index_v3','other'), url() + '&operate_type=2',
  ]) assert.equal(match(input), null)
})

test('页面授权按店名和编号同时核对，拒绝无授权、同名及其他账号的店铺', () => {
  const [name] = shopNames
  const store = { account_name: name, account_id: shopIds[name], can_login: true }
  const fake = { ...store, account_id: 'other' }
  assert.equal(checkedShop(store, shopIds), name)
  assert.equal(checkedShop(fake, shopIds), undefined)
  assert.equal(checkedShop({ account_name: '陌生店' }, shopIds), undefined)
  assert.equal(checkedShop([fake,store], shopIds, name), undefined)
  assert.equal(checkedShop([fake], shopIds, name), undefined)
  assert.equal(checkedShop([{...store,can_login:false}], shopIds, name), undefined)
  assert.equal(checkedShop([{account_name:'别的店'},store], shopIds, name), name)
})

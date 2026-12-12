import assert from 'node:assert/strict'
import test from 'node:test'
import { shopNames, selectShops } from './shops.mjs'
import { commandFor, validateQuery } from './console.mjs'

const range = { from: '2024-01-01', to: '2024-01-01' }

test('默认范围固定为视频中的三店，可按完整店名指定单店', () => {
  assert.deepEqual(selectShops(), ['chikoku官方旗舰店', 'chikoku鞋类旗舰店', 'chikoku女鞋旗舰店'])
  for (const shop of shopNames) {
    assert.deepEqual(selectShops(shop), [shop])
    assert.equal(validateQuery({ ...range, shop }).shop, shop)
    assert.equal(commandFor({ ...range, shop, scope: '自营' }), 'npm run compass -- 2024-01-01 --scope 自营 --shop ' + shop)
  }
})

test('店铺只接受固定名单，不按序号、部分名称或调用方传入的列表扩展', () => {
  for (const shop of [0, '', null, ['chikoku女鞋旗舰店'], 'chikoku旗舰店', 'chikoku官方旗舰店 ', '其他店', '__proto__']) {
    assert.throws(() => validateQuery({ ...range, shop }), /店铺/)
    assert.throws(() => selectShops(shop), /店铺/)
  }
})

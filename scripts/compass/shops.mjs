// 固定采集范围。按罗盘返回的 account_id 和完整店名同时校验，不使用列表顺序。
export const shopIds = Object.freeze({
  chikoku官方旗舰店: '175247810',
  chikoku鞋类旗舰店: '47405643',
  chikoku女鞋旗舰店: '170825884',
})

export const shopNames = Object.freeze(Object.keys(shopIds))

export function selectShops(shop) {
  if (shop === undefined) return shopNames
  if (!shopNames.includes(shop)) throw new Error('请选择采集范围内的店铺')
  return [shop]
}

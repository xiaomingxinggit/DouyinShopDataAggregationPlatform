import { presetRange } from './report.mjs'
import { validateRanking, rankingCategory } from './ranking.mjs'
import { checkedShop, dateFields, pageControls, publishedRange } from './page.mjs'
import { decodeRankPage } from './rank-decode.mjs'

export function rankTarget(input, now = Date.now()) {
  const { kind, period } = validateRanking(input)
  const { from, to } = presetRange(period, now)
  return {
    kind, period, from, to, category: rankingCategory.split(' / '),
    dateType: dateFields({ from, to, preset: period }).date_type,
  }
}

// 两个榜的三级类目参数格式不同。以下条件仅用于核对浏览器实际请求。
export function matchRank(url, origin, target, pageNo) {
  const product = target.kind === 'product'
  const path = product ? 'product_rank/product_card_hot_v2' : 'market/shop_rank'
  if (url.origin !== origin || url.pathname !== '/compass_api/shop/mall/' + path) return null
  const pageSize = product ? 10 : 20
  const params = url.searchParams
  const day = date => date.replaceAll('-', '/') + ' 00:00:00'
  const required = {
    begin_date: day(target.from), end_date: day(target.to), date_type: target.dateType,
    page_no: String(pageNo), page_size: String(pageSize), industry_id: '16', activity_id: '',
    ...product ? {
      category_id: '1000000957,1000000961', rank_data_type: '1', sort_field: 'pay_amt',
      is_asc: 'false', brand_type: '-1', price_bin: params.get('price_bin') === '不限' ? '不限' : '',
      search_info: '', top_myshop: 'false',
    } : {
      category_id: '1000000961', rank_type: '0', content_type: '3', brand_type: '0',
      is_activity: 'false', pay_amt_lower: '-1', pay_amt_upper: '-1',
    },
  }
  if (Object.entries(required).some(([key, val]) => params.getAll(key).length !== 1 || params.get(key) !== val)) return null
  return { pageSize }
}

// 每次只处理一页，后续页在同一临时标签中使用首屏请求。页面 URL 和动态参数只驻留在 CLI 会话。
export async function queryRankPage(page, { session, origin, auto, shopIds, target, alternate, pageNo, resume }) {
  const context = page.context()
  const key = Symbol.for(session)
  const pending = context[key]
  if ((pageNo > 1 || resume) && (!pending || pending.shop.isClosed())) return { error: 'closed' }
  const shop = pending?.shop ?? (auto ? page : await context.newPage())
  const state = context[key] = pending ?? { shop, auto }
  const product = target.kind === 'product'
  const path = '/shop/chance/merchandise-' + (product ? 'product' : 'shop') + '-rank'
  const board = product ? '商品卡榜' : '总榜'
  const cascader = shop.locator('.aurora-cascader:visible')
  const selected = shop.locator('.aurora-tabs-tab-active:visible')
  let stage = 'login'
  const { verification, header, text, tab, issue, ready, visible, point, click, observe, account, activate, readPage } =
    pageControls(shop, origin, () => stage)

  async function checkIdentity(expectedPath) {
    await ready()
    const url = new URL(shop.url())
    if (url.origin !== origin || url.pathname !== expectedPath) issue('rankRoute')
    if (!await text(header, state.expected).isVisible()) issue('changed')
  }
  async function categoryMatches() {
    const value = await cascader.innerText({ timeout: 3000 })
    return value.replace(/\s/g, '') === target.category.join('/')
  }
  async function confirmFilters() {
    await checkIdentity(path)
    if (!await categoryMatches()) issue('rankCategory')
    if (!await text(selected, board).isVisible() || !await text(selected, state.shown).isVisible()) issue('rankPeriod')
  }
  async function period(name) {
    stage = 'rankPeriod'
    if (!await text(selected, name).isVisible()) {
      await click(tab(name))
      await visible(text(selected, name))
    }
    state.shown = name
    stage = 'rankResponse'
  }
  async function openBoard() {
    stage = 'rankRoute'
    const menu = header.filter({ hasText: /^商品卡$/ }).first()
    await point(menu)
    await menu.hover({ timeout: 10000 })
    await click(text(shop.locator('#compass-shop-header .ecom-dropdown:visible'), product ? '商品榜单' : '商家榜单'))
    await visible(text(selected, board))
    await visible(cascader)
    await checkIdentity(path)
    stage = 'rankCategory'
    if (!await categoryMatches()) {
      await click(cascader)
      const menus = shop.locator('.aurora-cascader-menu:visible')
      for (const [i, name] of target.category.entries()) {
        const option = text(menus.nth(i), name)
        await visible(option)
        if (i < 2) {
          await point(option)
          await option.hover({ timeout: 8000 })
        } else await click(option)
      }
      await ready()
      if (await menus.count()) await shop.keyboard.press('Escape')
      if (!await categoryMatches()) issue(stage)
    }
    await period(target.period)
  }

  try {
    let data, pageSize
    if (pageNo === 1) {
      await activate()
      const user = await account('get_account_info', () => shop.goto(origin + '/shop', {
        waitUntil: 'domcontentloaded', timeout: 25000,
      }))
      const current = checkedShop(user, shopIds)
      if (!current) issue('outside')
      if (state.expected && current !== state.expected) issue('changed')
      state.expected = current
      await visible(text(header, current))
      await checkIdentity('/shop')
      // 只在完全没有目标请求时启用缓存回退。慢响应、接口错误或验证提示均不触发补发。
      const direct = await observe(url => matchRank(url, origin, publishedRange(target, url), 1), openBoard, { noRequestTimeout: 2600 })
      const { response, info } = direct ?? await observe(url => matchRank(url, origin, publishedRange(alternate, url), 1),
        () => period(alternate.period))
      if (!response.ok()) issue('rankResponse')
      await confirmFilters()
      data = await response.json()
      pageSize = info.pageSize
      state.source = response.request().url()
      state.range = publishedRange(target, new URL(state.source))
      if (!direct) {
        if (data?.st !== 0) issue('rankResponse')
        // 备用周期只提供同榜单、同类目的请求模板，不能把备用数据写进目标报表。
        const source = new URL(state.source)
        for (const [key, value] of Object.entries(dateFields({ ...state.range, preset: target.period }))) {
          source.searchParams.set(key, value)
        }
        state.source = source.href
        data = undefined
      }
    }
    if (pageNo > 1 || state.shown !== target.period) {
      stage = 'rankResponse'
      await confirmFilters()
      const url = new URL(state.source)
      url.searchParams.set('page_no', String(pageNo))
      const match = matchRank(url, origin, state.range, pageNo)
      if (!match) issue(stage)
      pageSize = match.pageSize
      const result = await readPage(url)
      if (result.status !== 200) issue(stage)
      data = JSON.parse(result.body)
    }
    await ready()
    await confirmFilters()
    if (data?.st !== 0) issue('rankResponse')
    stage = 'rankData'
    const result = decodeRankPage(target.kind, data, pageNo, pageSize)
    return { ...result, pageSize, shop: state.expected, from: state.range.from, to: state.range.to, replayed: state.shown !== target.period }
  } catch (error) {
    if (shop.isClosed()) return { error: 'closed' }
    if (error.message === 'verification' || await verification.isVisible()) return { error: 'verification' }
    const known = ['outside', 'changed', 'login', 'rankRoute', 'rankCategory', 'rankPeriod', 'rankResponse']
    return { error: known.includes(error.message) ? error.message : stage }
  }
}

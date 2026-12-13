import { checkedShop, pageControls } from './page.mjs'
import { sectionCapture } from './section-capture.mjs'
import { driveSection } from './section-actions.mjs'
import { readSectionBatch } from './section-reader.mjs'

// 页面阶段只做一次，后续批次继续同一临时页和已核对的请求。跨验证码时保留已取齐的分页。
export async function querySectionPage(page, { origin, session, auto, expected, shopIds, plan, resume, next }) {
  const context = page.context()
  const key = Symbol.for(session)
  let state = context[key]
  if ((resume || next) && (!state || state.shop.isClosed())) return { error: 'closed' }
  if (state && (state.expected !== expected || state.kind !== plan.kind)) return { error: 'changed' }
  const shop = state?.shop ?? (auto ? page : await context.newPage())
  state ??= { shop, auto, expected, kind: plan.kind, checked: 0, supplemented: 0 }
  let keep = false
  let stage = 'login'
  let capture
  const controls = pageControls(shop, origin, () => stage, plan.path)
  const { ready, header, verification, issue, text, visible, activate, account, readPage } = controls
  async function check() {
    await ready()
    const url = new URL(shop.url())
    if (url.origin !== origin || url.pathname !== plan.path) issue('sectionRoute')
    if (!await text(header, expected).isVisible()) issue('changed')
  }

  function verifyAccount(data) {
    const current = checkedShop(data, shopIds)
    if (!current) issue('outside')
    if (current !== expected) issue('changed')
  }

  // 其他标签切店时，旧页头可能尚未刷新。分页前和每批交付前核对当前登录店铺的编号。
  async function confirmShop() {
    await check()
    stage = 'login'
    const result = await readPage(new URL('/ecomauth/loginv1/get_account_info?login_source=compass', origin))
    if (result.status !== 200) issue('login')
    const body = JSON.parse(result.body)
    if (body?.st !== 0) issue('login')
    verifyAccount(body.data)
    await check()
  }

  try {
    if (!state.queue || resume) {
      if (state.queue) await check()
      await activate()
      if (!state.queue) capture = sectionCapture(shop, plan, origin, ready)
      const accountData = await account('get_account_info', () => shop.goto(origin + plan.path, {
        waitUntil: 'domcontentloaded', timeout: 35000,
      }))
      verifyAccount(accountData)
      await visible(text(header, expected))
      await check()
    } else await confirmShop()
    if (!state.queue) {
      stage = 'sectionRoute'
      await capture.settle(850, () => capture.opened() ||
        plan.sources[0].rank || ['chance', 'itemCompare', 'cardTraffic'].includes(plan.kind) ||
        plan.kind === 'goods' && plan.period === '实时')
      stage = 'sectionFilter'
      await driveSection(shop, { ...plan, shop: expected }, controls, capture, check, label => { state.part = label })
      stage = 'sectionResponse'
      await check()
      await capture.settle(900)
      capture.stop()
      Object.assign(state, capture.chosen())
    }
    stage = 'sectionData'
    const result = await readSectionBatch(shop, origin, state, check)
    await confirmShop()
    keep = !result.done
    state.outgoing = undefined
    return result
  } catch (error) {
    if (shop.isClosed()) return { error: 'closed' }
    if (error.message === 'verification' || await verification.isVisible()) {
      keep = true
      return { error: 'verification' }
    }
    const known = ['outside', 'changed', 'login', 'rankCategory', 'rankPeriod', 'date', 'campaign', 'scope', 'sectionFilter',
      'sectionConfig', 'sectionRoute', 'sectionData', 'sectionPage', 'sectionResponse', 'sectionMissing', 'sectionAuthor']
    return { error: known.includes(error.message) ? error.message : stage, part: error.part ?? state.part }
  } finally {
    capture?.stop()
    if (keep) context[key] = state
    else {
      delete context[key]
      if (!auto && !shop.isClosed()) await shop.close()
    }
  }
}

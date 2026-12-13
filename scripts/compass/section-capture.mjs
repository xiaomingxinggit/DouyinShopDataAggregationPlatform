import { businessResponse, configuredMetrics, matchSource, productId, sourcePeriod } from './sources.mjs'

// 会话内仅保留被本次页面触发、且在白名单内的请求。按请求开始顺序覆盖模板，迟到的响应不会污染最后一次选择。
export function sectionCapture(shop, plan, origin, ready) {
  const pending = new Map()
  const events = []
  const configs = new Map()
  const changedAt = new Map()
  const children = new Map()
  const campaigns = new Map()
  let campaignId
  let authorList
  let authorId
  let last = Date.now()
  let pendingCount = 0
  let order = 0
  let opened = false
  let recording = true
  const seasonal = '/api/commop/business_chance_center/seasonal_calendar/'
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

  function request(req) {
    const u = new URL(req.url())
    if (!recording || u.origin !== origin || (req.method() !== 'GET' && req.method() !== 'POST')) return
    const path = u.pathname
    if (plan.sources.some(v => v.path === path && req.method() === v.method)) opened = true
    const source = matchSource(plan.sources, origin, u.href, req.method())
    const lookup = plan.authorList && matchSource([plan.authorList], origin, u.href, req.method())
    const config = req.method() === 'GET' && (['/compass_api/config_center/shop/index_config',
      '/compass_api/config_center/shop/metric_config', '/compass_api/config_center/category/cate_list'].includes(path) ||
      plan.period === '大促' && path === '/compass_api/config_center/data_range_v2')
    if (!config && !source && !lookup) return
    const q = Object.fromEntries(u.searchParams)
    let post
    if (req.method() === 'POST') {
      if (!source || !path.startsWith(seasonal)) return
      try {
        const json = req.postDataJSON()
        post = Object.fromEntries(['month', 'category_id', 'days_type', 'page', 'scene']
          .filter(key => Object.hasOwn(json, key)).map(key => [key, json[key]]))
        if (post.page && post.page.current !== 1) return
      } catch { return }
    }
    last = Date.now()
    pendingCount++
    const item = { order: ++order, q, post, path, address: u.href, source }
    if (lookup) authorList = item
    pending.set(req, item)
  }

  function finish(req) {
    if (pending.delete(req)) {
      last = Date.now()
      pendingCount--
    }
  }

  async function response(res) {
    const req = res.request()
    const item = pending.get(req)
    if (!item) return
    try {
      if (!res.ok()) throw new Error('sectionResponse')
      const body = JSON.parse(await res.text(), (_key, value, context) =>
        typeof value === 'number' && !Number.isSafeInteger(value) && /^\d{16,}$/.test(context?.source) ? context.source : value)
      const value = businessResponse(body, item.source)
      if (!item.source) {
        if (item === authorList) {
          const table = body.data.module_data?.author_data?.compass_general_table_value
          const rows = plan.kind === 'live'
            ? table?.data?.map(v => v.cell_info?.author_info?.author)
            : body.data.author_list
          const page = body.page_result ?? table?.page_result ?? body.data.page_result
          if (!Array.isArray(rows) || page && (page.total !== rows.length || page.page_no > 1) ||
              body.data.has_more === true || table?.has_more === true) return
          const matches = rows.filter(v => (v?.nick_name ?? v?.author_name) === plan.filters.author)
          if (matches.length === 1 && /^\d+$/.test(matches[0].author_id)) item.authorId = String(matches[0].author_id)
          return
        }
        if (item.path.endsWith('/data_range_v2')) {
          for (const activity of body.data.activity_info ?? []) {
            if (/^\d+$/.test(activity.project_id) && typeof activity.project_name === 'string') {
              campaigns.set(String(activity.project_id), activity.project_name)
            }
          }
        }
        const config = item.q.scene_identity ?? item.q.metric_config_key
        if (config && (configs.get(config)?.order ?? -1) < item.order) configs.set(config, { order: item.order, data: body.data })
        if (plan.kind === 'chance' && item.path.endsWith('/category/cate_list')) {
          const byId = (array, id) => array?.find?.(v => String(v.cate_id) === id)
          const root = byId(body.data.cate_list, '16')
          const shoes = byId(root?.children, '1000000957')
          const women = byId(shoes?.children, '1000000961')
          if (women?.cate_name === '女鞋') for (const v of women.children ?? []) children.set(String(v.cate_id), v.cate_name)
        }
        return
      }
      item.body = value
    } catch {
      item.error = true
    } finally {
      if (item.source) events.push(item)
      finish(req)
    }
  }

  function failed(req) {
    const item = pending.get(req)
    if (item?.source) events.push({ ...item, error: true })
    finish(req)
  }
  shop.on('request', request)
  shop.on('response', response)
  shop.on('requestfailed', failed)

  function stop() {
    recording = false
    shop.off('request', request)
    shop.off('response', response)
    shop.off('requestfailed', failed)
  }

  async function settle(minimum = 450, waitFor) {
    const start = Date.now()
    while (true) {
      await ready()
      const now = Date.now()
      if (now - start > 30000) throw new Error('sectionResponse')
      if (now - start >= minimum && !pendingCount && now - last > 260 && (!waitFor || waitFor())) break
      await pause(125)
    }
  }

  function configFor(source, q, body) {
    if (source.config === 'inline') return body.data
    if (!source.config) return
    const matches = [...configs].filter(([name]) => name.includes(source.config))
    const exact = matches.find(([name]) => name === q.scene_identity)
    if (exact) return exact[1].data
    const selected = (q.index_selected ?? '').split(',').filter(Boolean)
    const overlap = ([, value]) => {
      const ids = configuredMetrics(value.data, '').keys
      return selected.filter(k => ids.includes(k)).length
    }
    matches.sort((a, b) => overlap(b) - overlap(a) || b[1].order - a[1].order)
    return matches[0]?.[1].data
  }

  function chosen() {
    if (plan.filters.author && !authorId) throw new Error('sectionAuthor')
    const queue = new Map()
    const now = Date.now()
    const today = new Date(now + 8 * 3600000).toISOString().slice(0, 10)
    const sorted = [...events].sort((a, b) => a.order - b.order)
    const range = { ...plan, campaignId }
    // 未指定昵称也只能复盘一个账号，使用当前周期最后一次账号概览中的编号。
    if (plan.kind === 'review' && !authorId) {
      const overview = sorted.findLast(item => item.source.required && sourcePeriod(item.q, range, now))
      if (overview && !/^\d+$/.test(overview.q.author_id)) throw new Error('sectionAuthor')
      authorId = overview?.q.author_id
    }
    for (const item of sorted) {
      const { q, source, post } = item
      if (authorId && q.author_id !== authorId) continue
      let period = sourcePeriod(q, source.independent ? {} : range, now)
      if (period === null || source.now && plan.period !== '实时' ||
          !period && (source.required || source.requiredForFilter) && !source.independent && !source.now) continue
      if (source.now) period = { from: today, to: today }
      if (post && !source.womenOnly && !children.has(String(post.category_id))) continue
      if (source.split?.includes('leaf_category_id') && !children.has(q.leaf_category_id)) continue
      const variant = {}
      for (const key of source.split ?? []) {
        const value = q[key] ?? post?.[key]
        if (value !== undefined && /^[\w.\-,#:\u4e00-\u9fff]{1,120}$/u.test(String(value))) variant[key] = String(value)
      }
      const id = JSON.stringify([source.path, variant])
      queue.set(id, { ...item, variant, period, campaign: campaigns.get(q.activity_id) })
    }
    for (const source of plan.sources) {
      if ((source.required || source.requiredForFilter) && ![...queue.values()].some(item => item.source === source)) {
        throw Object.assign(new Error('sectionMissing'), { part: source.title })
      }
    }
    const ordered = [...queue.values()].sort((a, b) => plan.sources.indexOf(a.source) - plan.sources.indexOf(b.source))
    if (!ordered.length) throw new Error('sectionMissing')
    // 实时商品列表只为页面当前展开的商品触发载体明细。切换范围或搜索后排除旧列表的明细。
    const realtimeGoods = plan.kind === 'goods' && plan.period === '实时'
    const products = realtimeGoods && new Set(ordered[0].body?.data?.map(productId))
    if (plan.kind === 'income' && plan.filters.scope === '全部类型' &&
        !['0', '1', '2'].every(n => ordered.some(v => v.source.required && v.q.operate_type === n))) throw new Error('scope')
    const warnings = []
    const queueItems = []
    for (const item of ordered) {
      const { source, body, q } = item
      if (products && !source.required && (!item.variant.product_id || !products.has(item.variant.product_id) ||
          item.order < ordered[0].order)) continue
      if (item.error) {
        if (source.required || source.requiredForFilter) throw Object.assign(new Error('sectionResponse'), { part: source.title })
        warnings.push(source.title + '未返回有效数据')
        continue
      }
      const config = configFor(source, q, body)
      // 部分页面保存配置后只收起抽屉，未重查列表。旧响应仅作为重发模板。
      if (source.config && [...changedAt].some(([scene, lastOrder]) => item.order <= lastOrder &&
          (q.scene_identity ? scene === q.scene_identity : scene.includes(source.config)))) item.refresh = true
      const selection = configuredMetrics(config, q.index_selected)
      item.metrics = config ? selection : undefined
      if (source.platformScope) warnings.push(source.title + '未提供行业类目筛选，按平台范围采集')
      queueItems.push(item)
    }
    if (!queueItems.length) throw new Error('sectionMissing')
    const date = queueItems.find(x => x.period && !x.source.independent)?.period ??
      queueItems.find(x => x.period)?.period ?? { from: today, to: today }
    return { queue: queueItems, warnings, date, children }
  }
  function selectCampaign(name) {
    const matches = [...campaigns].filter(([, title]) => title === name)
    if (matches.length !== 1 || campaignId && campaignId !== matches[0][0]) throw new Error('campaign')
    campaignId = matches[0][0]
  }
  async function confirmAuthor() {
    const start = Date.now()
    await settle(400, () => authorList || Date.now() - start > 5000)
    const id = authorList?.authorId
    if (!id || authorId && authorId !== id) throw new Error('sectionAuthor')
    authorId = id
    // 列表与概览分别查询候选项，两个页签必须确认同一编号。
    authorList = undefined
  }
  const changing = scene => changedAt.set(scene, order)
  return { settle, stop, chosen, selectCampaign, confirmAuthor, changing, events, configs, children, opened: () => opened }
}

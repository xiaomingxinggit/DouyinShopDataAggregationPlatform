import { businessResponse, pageInfo, productId, reconcileRanking, splitOverall } from './sources.mjs'
import { cleanBusinessData } from './section-report.mjs'

// 只修改已在页面观察过的指标、页码或榜单快照。动态密钥、登录参数和响应原文不写入日志。
export async function readSectionBatch(shop, origin, state, check) {
  const { queue, children } = state
  const parts = state.outgoing ??= []
  const byteLength = part => new TextEncoder().encode(JSON.stringify(part)).byteLength
  let bytes = parts.reduce((count, part) => count + byteLength(part), 0)
  const start = Date.now()
  async function replay(item, page, fill) {
    const u = new URL(item.address)
    const { source, post } = item
    if (u.origin !== origin || u.pathname !== source.path || u.username || u.password) throw new Error('sectionResponse')
    for (const key of [...u.searchParams.keys()]) {
      if (/token|signature|bogus|verify|ticket|session|fingerprint|^fp$|^_lid$/i.test(key)) u.searchParams.delete(key)
    }
    let payload
    if (source.method === 'POST') {
      if (!u.pathname.startsWith('/api/commop/business_chance_center/seasonal_calendar/') || !post?.page ||
          !children.has(String(post.category_id))) throw new Error('sectionResponse')
      payload = { ...post, page: { current: page, page_size: post.page.page_size } }
    } else {
      if (page > 1) {
        if (!u.searchParams.has('page_no') || !u.searchParams.has('page_size')) throw new Error('sectionPage')
        u.searchParams.set('page_no', String(page))
        if (item.snapshot && u.searchParams.has('timestamp')) u.searchParams.set('timestamp', String(item.snapshot))
      }
      if (fill) u.searchParams.set('index_selected', item.metrics.keys.join(','))
    }
    await check()
    const result = await shop.evaluate(async ({ address, payload }) => {
      if (new URL(address).origin !== location.origin) return
      const options = { credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(25000) }
      const r = await fetch(address, payload ? { ...options, method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload) } : options)
      if (r.ok) return await r.text()
    }, { address: u.href, payload })
    await check()
    if (!result) throw new Error('sectionResponse')
    const data = JSON.parse(result, (_key, value, context) =>
      typeof value === 'number' && !Number.isSafeInteger(value) && /^\d{16,}$/.test(context?.source) ? context.source : value)
    return businessResponse(data, source)
  }

  function scope(data, item) {
    const list = data?.module_data?.core_data_0?.compass_general_table_value
    if (list && Array.isArray(list.data)) {
      list.data = list.data.filter(row => children.has(String(row?.cell_info?.cate_info?.category?.category_id)))
    }
    if (Array.isArray(data?.categories)) {
      data.categories = data.categories.filter(row => row.category_id_path?.slice(0, 2).join(',') === '1000000957,1000000961')
    }
    if (!list && !Array.isArray(data?.categories)) throw new Error('rankCategory')
    if (list && !children.size) throw new Error('rankCategory')
    return data
  }

  while (queue.length && parts.length < 12 && bytes < 1200000 && Date.now() - start < 32000) {
    await check()
    const item = queue[0]
    state.part = item.source.title
    const { source, metrics, q, variant } = item
    const page = item.next ?? 1
    const fill = metrics?.changed && !!q.index_selected
    let body = item.body
    if (page > 1 || fill || item.refresh) body = await replay(item, page, fill)
    if (!body?.data || typeof body.data !== 'object') throw new Error('sectionData')
    const subpage = item.post?.page ? { ...item.post.page, current: page } : undefined
    const info = source.singlePage ? undefined : pageInfo(body, page, subpage, source)
    if (page > 1 && (!info || item.info.total !== info.total || item.info.size !== info.size || item.info.pages !== info.pages)) {
      throw new Error('sectionPage')
    }
    const pages = info?.pages ?? 1
    if (pages > 1 && !item.post && (!q.page_no || !q.page_size)) throw new Error('sectionPage')
    const data = cleanBusinessData(body.data)
    // 通用榜单可能需要补排名，须在补写前比较原始业务行。
    const fingerprint = pages > 1 && !source.products && !source.graphic ? JSON.stringify(data, (key, value) =>
      key === 'page_result' || key === 'timestamp' ? undefined : value) : undefined
    if (fingerprint && item.previous === fingerprint) throw new Error('sectionPage')
    // 名次和指标会在翻页期间变化。先移出本店定位行，再按完整业务编号核对当前页及已读批次。
    let ids = source.graphic ? new Set() : undefined
    const mine = source.rank ? reconcileRanking(data, page, info, source.now, ids) : []
    if (source.products && info) {
      const count = pages === 1 ? info.total : Math.min(info.size, info.total - (page - 1) * info.size)
      if (!Array.isArray(data) || data.length !== count) throw new Error('sectionPage')
      ids = new Set(data.map(productId))
      if (ids.size !== count || ids.has(undefined)) throw new Error('sectionPage')
    }
    if (ids && item.rowIds && [...ids].some(id => item.rowIds.has(id))) throw new Error('sectionPage')
    if (source.rank && source.now && pages > 1 &&
        (!Number.isSafeInteger(data.timestamp) || data.timestamp <= 0 || page > 1 && item.snapshot !== data.timestamp)) {
      throw new Error('sectionPage')
    }
    const overall = source.overall && q.need_sum_row === 'true' ? splitOverall(data, page, info) : undefined
    if (source.womenOnly) scope(data, item)
    const part = { title: source.title, path: source.path, method: source.method, page, pages, variant, ...item.period, data }
    if (item.campaign) part.campaign = item.campaign
    const categoryName = children.get(variant.leaf_category_id ?? variant.category_id)
    if (categoryName) part.categoryName = categoryName
    if (page === 1 && mine.length) part.ownRanking = mine
    if (overall) part.overall = overall
    if (metrics && Object.keys(metrics.labels).length) part.labels = metrics.labels
    if (body.attributes) part.attributes = cleanBusinessData(body.attributes)
    if (body.extra) part.extra = cleanBusinessData(body.extra)
    if (info && !source.womenOnly) part.total = info.total
    await check()
    if (ids) {
      item.rowIds ??= new Set()
      for (const id of ids) item.rowIds.add(id)
    }
    if (page === 1) {
      item.info = info
      item.snapshot = body.data.timestamp
      if (metrics?.keys.length) {
        const count = metrics.keys.length
        if (fill) state.supplemented += count
        else state.checked += count
      }
    }
    item.previous = fingerprint
    parts.push(part)
    bytes += byteLength(part)
    if (page >= pages) queue.shift()
    else {
      item.next = page + 1
      item.body = undefined
    }
  }
  const next = queue[0]
  return {
    shop: state.expected, parts, ...state.date, done: !next, warnings: state.warnings,
    checked: state.checked, supplemented: state.supplemented,
    progress: next ? { title: next.source.title, page: next.next ?? 1, pages: next.info?.pages } : undefined,
  }
}

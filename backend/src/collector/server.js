const { readFile } = require('node:fs/promises')
const { createServer } = require('node:http')
const { isIP } = require('node:net')
const path = require('node:path')
const { CaptureStore, CORE_PATH, productCaptures } = require('../storage/store.js')
const { formatCompassMessages, readCompassMetrics } = require('../notifications/compass-summary.js')
const { parseCompassProductPage } = require('../../../shared/compass-product-data.mjs')

const HOST = '127.0.0.1'
const DEFAULT_PORT = 28889
const MAX_BODY = 5 * 1024 * 1024
const MAX_BATCH = 30
const COMPASS_HOST = 'compass.jinritemai.com'
const COMPASS_ORIGIN = `https://${COMPASS_HOST}`
const eventsPath = '/api/compass/events'
const shopsPath = '/api/compass/shops'
const summaryPath = '/api/compass/summary'
const manualSummaryPath = '/api/compass/summary/manual'
const statusPath = '/api/compass/status'
const operationStatusPath = '/api/compass/operation-status'
const productsPath = '/api/compass/products'
const streamPath = '/api/compass/stream'
const userscriptPath = '/compass_collector.user.js'
const userscript = path.resolve(__dirname, '../../../frontend/src/compass_collector.user.js')
const dashboardDirectory = path.resolve(__dirname, '../../../dist')
const defaultDatabase = path.resolve(__dirname, '../../data/compass.sqlite')
const transports = new Set(['fetch', 'xhr', 'resource', 'websocket', 'eventsource'])
const loopbackAddresses = new Set([HOST, '::1', `::ffff:${HOST}`])
const extensionOrigin = /^(?:chrome-extension:\/\/[a-p]{32}|moz-extension:\/\/[0-9a-f-]{36})$/i
const loopbackHost = /^(127\.0\.0\.1|localhost|\[::1\])(?::([1-9]\d{0,4}))?$/i
const captureHost = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const summaryRetryMs = 60_000
const summaryPeriodKeys = ['date_type', 'begin_date', 'end_date', 'activity_id', 'operate_type']
const summaryRanges = new Map([
  ['1', '实时'], ['20', '近1天'], ['21', '近7天'], ['23', '近30天'], ['100', '活动周期'], ['999', '自定义'],
])
const controls = /[\u0000-\u001f\u007f]/
const privateKey = /cookie|authorization|authentication|^auth(?:$|key|code|header|info|data|id|payload)|headers|password|passcode|credential|secret|session|csrf|token|signature|verifyfp|abogus|xbogus|msnonce|fingerprint|^(?:fp|sign|prototype|constructor|proto)$|phonenum|mobile|email|phone|idcard|consignee|receiver|deliveryaddress|shippingaddress|(?:buyer|customer|recipient|user)(?:id|name|uid|nickname|phone|email|address|info|list)/i
const embeddedLink = /(?:https?:\/\/|\/\/[^\s/]+\/|data:[a-z]+\/)[^\s<>"']*/gi
const privateContact = /\b(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|1[3-9]\d{9})\b/gi
const dateFilter = /^(?:\d{4}([/-])\d{2}\1\d{2}(?:[ T]\d{2}:\d{2}:\d{2})?|\d{8}|\d{10}|\d{13})$/
const selectionFilter = /^[\w\s.,\-"\[\]]{1,1024}$/
const shopIdPattern = /^\d{1,32}$/
const operatingFilters = {
  date_type: /^[a-z0-9_-]{1,32}$/i,
  begin_date: dateFilter,
  end_date: dateFilter,
  operate_type: /^[a-z0-9_-]{1,32}$/i,
  activity_id: /^\d{1,24}$/,
  index_name: selectionFilter,
  index_selected: /^[a-z0-9_,\-]{1,4096}$/i,
}
const productNumber = /^\d{1,10}$/
const productFlag = /^(?:true|false|0|1)$/
const productThreshold = /^-?\d{1,24}(?:\.\d{1,12})?$/
const productCategories = /^[\d,\[\]" ]{1,512}$/
const productFilters = {
  ...operatingFilters,
  data_type: /^shop_product_list$/,
  scene_identity: /^shop_product_list_index_with_ad$/,
  path: /^\/shop\/commodity\/product-list\/?$/,
  sale_type: productNumber,
  content_type: productNumber,
  product_tab: productNumber,
  page_no: productNumber,
  page_size: productNumber,
  sort_field: /^[a-z][a-z0-9_]{0,63}$/i,
  is_asc: productFlag,
  is_activity: productFlag,
  new_version: productFlag,
  only_abnormal: productFlag,
  only_drop_gmv: productFlag,
  only_drop_product_show: productFlag,
  use_customize_gmv: productFlag,
  use_customize_product_show: productFlag,
  abnormal_threshold_gmv: productThreshold,
  abnormal_threshold_product_show: productThreshold,
  cate_ids: productCategories,
  cate_ids_original: productCategories,
}

class RequestError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function localOrigin(req) {
  const match = loopbackHost.exec(req.headers.host ?? '')
  if (!match || Number(match[2] ?? 80) !== req.socket.localPort || !loopbackAddresses.has(req.socket.remoteAddress)
    || Object.keys(req.headers).some(key => key === 'forwarded' || key.startsWith('x-forwarded-'))) return null
  return new URL(`http://${req.headers.host}`).origin
}

function allowedRead(req, origin) {
  const { origin: source, 'sec-fetch-site': site } = req.headers
  return (!source || source === origin) && (site === undefined || site === 'same-origin' || site === 'none')
}

function allowedWrite(req, origin) {
  const source = req.headers.origin
  return req.headers['x-compass-collector'] === '1'
    && (source === undefined || source === origin || source === COMPASS_ORIGIN || extensionOrigin.test(source))
}

function writeJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(payload))
}

async function readJson(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new RequestError(415, '采集接口只接受 JSON。')
  }
  const tooLarge = () => new RequestError(413, '采集批次超过 5 MiB。')
  if (Number(req.headers['content-length']) > MAX_BODY) throw tooLarge()
  let size = 0
  const chunks = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > MAX_BODY) throw tooLarge()
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new RequestError(400, '采集批次 JSON 无效。') }
}

function isText(value, limit) {
  return typeof value === 'string' && value.trim() !== '' && value.length <= limit && !controls.test(value)
}

function isPrivateKey(value) {
  return privateKey.test(value.replace(/[^a-z0-9]/gi, ''))
}

function isCaptureHost(host) {
  return typeof host === 'string' && (captureHost.test(host)
    || (host.startsWith('[') && host.endsWith(']') && isIP(host.slice(1, -1)) === 6))
}

function safePath(value) {
  return value.split('/').map(segment => {
    if (segment === '' || /^[A-Za-z0-9_.~-]{1,100}$/.test(segment) && !/^\d{6,}$/.test(segment) && !uuid.test(segment) && !/^[a-f0-9]{24,}$/i.test(segment)) return segment
    return '{segment}'
  }).join('/')
}

function cleanData(value, depth = 0) {
  if (depth >= 25) return null
  if (Array.isArray(value)) return value.map(item => cleanData(item, depth + 1))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !isPrivateKey(key))
      .map(([key, item]) => [key, cleanData(item, depth + 1)]))
  }
  if (typeof value !== 'string') return value
  if (/^\s*[[{]/.test(value)) {
    try { return JSON.stringify(cleanData(JSON.parse(value), depth + 1)) } catch {}
  }
  return value.replace(embeddedLink, '〔链接已省略〕').replace(privateContact, '〔联系方式已省略〕')
}

function parseEvent(input) {
  const { id, recordedAt, transport, method, host, path: route, status, phase, queryKeys, query } = input ?? {}
  const instant = typeof recordedAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(recordedAt) ? Date.parse(recordedAt) : NaN
  if (typeof id !== 'string' || !uuid.test(id) || !Number.isFinite(instant) || !transports.has(transport)
    || typeof method !== 'string' || !/^[A-Z]{1,16}$/.test(method) || !isCaptureHost(host)
    || !isText(route, 2048) || !route.startsWith('/') || route.startsWith('//') || /[?\\#]/.test(route)
    || (status !== null && (!Number.isInteger(status) || status < 0 || status > 599))
    || (phase !== undefined && !isText(phase, 80)) || (queryKeys !== undefined && !Array.isArray(queryKeys))) {
    throw new RequestError(400, '采集事件格式无效。')
  }

  if (host.toLowerCase() !== COMPASS_HOST || method !== 'GET') return null
  const queryRecord = query !== null && typeof query === 'object' && !Array.isArray(query) ? query : {}
  const product = productCaptures.find(capture => capture.path === route)
  if (route !== CORE_PATH && (!product || (product.context && queryRecord[product.context[0]] !== product.context[1]))) return null
  const event = { id: id.toLowerCase(), recordedAt: new Date(instant).toISOString(), transport, method, host: host.toLowerCase(), path: safePath(route), status }
  if (phase !== undefined) event.phase = cleanData(phase)
  if (queryKeys !== undefined) {
    event.queryKeys = [...new Set(queryKeys.slice(0, 128).filter(key => typeof key === 'string'
      && /^[a-z0-9_.\-[\]]{1,80}$/i.test(key) && !isPrivateKey(key)))].sort()
  }
  const filters = product ? productFilters : operatingFilters
  const selected = Object.entries(filters).filter(([key, pattern]) =>
    typeof queryRecord[key] === 'string' && pattern.test(queryRecord[key]) && !controls.test(queryRecord[key]))
  if (selected.length) event.query = Object.fromEntries(selected.map(([key]) => [key, queryRecord[key]]))
  if (Object.hasOwn(input, 'data')) event.data = cleanData(input.data)
  return event
}

function parseShop(shop) {
  if (!shop || typeof shop.id !== 'string' || !shopIdPattern.test(shop.id) || !isText(shop.name, 128)) {
    throw new RequestError(400, '店铺标识或名称无效。')
  }
  return { id: shop.id, name: shop.name.trim() }
}

function parseBatch(payload) {
  const { shop, events } = payload ?? {}
  if (!Array.isArray(events) || events.length < 1 || events.length > MAX_BATCH) {
    throw new RequestError(400, '需提交一个店铺及 1 到 30 条采集事件。')
  }
  return { shop: parseShop(shop), events: events.map(parseEvent).filter(Boolean), received: events.length }
}

function parseShops(payload) {
  if (!Array.isArray(payload?.shops) || payload.shops.length < 1 || payload.shops.length > 50) {
    throw new RequestError(400, '需提交 1 到 50 家店铺。')
  }
  const shops = new Map()
  for (const entry of payload.shops) {
    const shop = parseShop(entry)
    shops.set(shop.id, shop)
  }
  return [...shops.values()]
}

function parseSummaryReferences(captures, message, minimum = 3) {
  const invalid = () => new RequestError(400, message)
  if (!Array.isArray(captures) || captures.length < minimum || captures.length > 3) throw invalid()
  const references = captures.map(entry => {
    const { shopId, eventId } = entry ?? {}
    if (typeof shopId !== 'string' || !shopIdPattern.test(shopId)
      || typeof eventId !== 'string' || !uuid.test(eventId)) throw invalid()
    return { shopId, eventId: eventId.toLowerCase() }
  })
  if (new Set(references.map(ref => ref.shopId)).size !== references.length
    || new Set(references.map(ref => ref.eventId)).size !== references.length) throw invalid()
  return references
}

function parseSummary(payload, manual) {
  const { id, range, captures, products } = payload ?? {}
  const message = '汇总需包含任务编号、采集周期和三个不同店铺的回包编号。'
  if (typeof id !== 'string' || !uuid.test(id) || !isText(range, 128)) throw new RequestError(400, message)
  const references = parseSummaryReferences(captures, message)
  const productReferences = products === undefined ? undefined : parseSummaryReferences(products,
    manual ? '商品汇总的店铺或回包编号无效。' : '商品汇总需包含三个不同店铺的商品列表回包编号。', manual ? 0 : 3)
  const shops = new Set(references.map(ref => ref.shopId))
  if (productReferences?.some(ref => !shops.has(ref.shopId))) {
    throw new RequestError(422, '经营概况和商品列表的店铺不一致。')
  }
  return { id: id.toLowerCase(), range: range.trim(), references, productReferences }
}

function summaryPeriod(query) {
  return summaryPeriodKeys.map(key => query?.[key] ?? (key === 'operate_type' ? '0' : '')).join('|')
}

function summaryRange(query) {
  return summaryRanges.get(query?.date_type) ?? '经营概况'
}

function previewPeriod(query) {
  return Object.fromEntries(summaryPeriodKeys.flatMap(key => {
    const value = query?.[key]
    return value === undefined ? [] : [[key, value]]
  }))
}

function summaryPreview(captures, products) {
  if (!captures?.length) return null
  const query = previewPeriod(captures[0].event.query)
  return {
    range: summaryRange(query),
    query,
    captures: captures.map(({ shop, event }) => ({ shopId: shop.id, shopName: shop.name, eventId: event.id,
      recordedAt: event.recordedAt, metricCount: Object.keys(readCompassMetrics(event.data)).length })),
    products: products.map(({ shop, event }) => {
      const { rows, page } = parseCompassProductPage(event.data)
      const number = page.number ?? Number(event.query?.page_no)
      return { shopId: shop.id, eventId: event.id, recordedAt: event.recordedAt, query: previewPeriod(event.query),
        pageNo: Number.isSafeInteger(number) && number > 0 ? number : undefined, productCount: rows.length }
    }),
  }
}

function readLimit(url) {
  const raw = url.searchParams.get('limit') ?? '50'
  if (!/^[1-9]\d{0,2}$/.test(raw) || Number(raw) > 200) throw new RequestError(400, 'limit 须为 1 到 200。')
  return Number(raw)
}

function readBefore(url) {
  const raw = url.searchParams.get('before')
  if (raw === null) return null
  const before = Number(raw)
  if (!/^[1-9]\d{0,15}$/.test(raw) || !Number.isSafeInteger(before)) throw new RequestError(400, 'before 不是有效游标。')
  return before
}

function readShopId(url) {
  const shopId = url.searchParams.get('shopId')
  if (shopId !== null && !shopIdPattern.test(shopId)) throw new RequestError(400, 'shopId 不是有效店铺标识。')
  return shopId
}

function readArchiveKind(url) {
  const kind = url.searchParams.get('kind')
  if (kind !== null && kind !== 'overview' && kind !== 'products') throw new RequestError(400, '归档类型无效。')
  return kind
}

function statusMessage(status) {
  return `event: status\ndata: ${JSON.stringify(status)}\n\n`
}

function createCollectorServer({ databasePath = defaultDatabase, webDirectory = dashboardDirectory, sendSummary } = {}) {
  const store = new CaptureStore(databasePath)
  const streams = new Set()
  let closing
  let delivery

  function deliverSummaries() {
    if (!sendSummary || delivery || closing) return
    delivery = (async () => {
      while (!closing) {
        const now = Date.now()
        const reservedUntil = now + summaryRetryMs
        const pending = store.nextSummary(now, reservedUntil)
        if (!pending) return
        const [message, ...remaining] = pending.messages
        try {
          await sendSummary(message)
        } catch (error) {
          console.warn(`钉钉汇总 ${pending.id} 发送失败，稍后重试。`, error.message)
          continue
        }
        if (remaining.length) store.saveRemainingSummary(pending.id, remaining, reservedUntil)
        else if (store.finishSummary(pending.id, reservedUntil)) console.log(`钉钉已接受三店汇总 ${pending.id}。`)
      }
    })().catch(() => console.error('无法处理钉钉待发汇总。')).finally(() => { delivery = undefined })
  }

  function sendStatus() {
    if (streams.size === 0) return
    const update = statusMessage(store.status())
    for (const stream of streams) {
      if (!stream.write(update)) {
        streams.delete(stream)
        stream.end()
      }
    }
  }

  function latestProducts(captures) {
    return captures?.map(({ shop }) => store.latestProductCapture(shop.id)).filter(Boolean) ?? []
  }

  function queueArchivedSummary({ id, range, references, productReferences }, manual) {
    const captures = references.map(ref => store.summaryCapture(ref.shopId, ref.eventId))
    if (captures.some(capture => !capture)) throw new RequestError(409, '三家店铺的经营概况尚未全部归档。')
    const products = productReferences?.map(ref => store.productCapture(ref.shopId, ref.eventId))
      ?? (manual ? latestProducts(captures) : undefined)
    if (products?.some(product => !product)) throw new RequestError(409, '选定的商品列表尚未全部归档。')
    if (captures.some(({ event }) => !Object.keys(readCompassMetrics(event.data)).length)) {
      throw new RequestError(422, '至少一家店铺未返回经营指标。')
    }
    if (new Set(captures.map(capture => summaryPeriod(capture.event.query))).size !== 1) {
      throw new RequestError(422, '三家店铺的采集周期或售卖类型不一致。')
    }
    const archives = references.map(({ shopId, eventId }) => `${shopId}:${eventId}`).sort().join(',')
    const productArchives = productReferences?.map(({ shopId, eventId }) => `${shopId}:${eventId}`).sort().join(',')
    const captureKey = manual ? `manual:${id}:${archives}${productArchives === undefined ? '' : `|${productArchives}`}` : archives
    let messages
    try {
      messages = formatCompassMessages(manual ? summaryRange(captures[0].event.query) : range, captures, products)
    } catch (error) {
      if (error instanceof RangeError) throw new RequestError(422, error.message)
      throw error
    }
    if (!store.queueSummary(id, captureKey, messages)) throw new RequestError(422, '任务编号已用于另一份汇总。')
    return manual ? store.summaryState(id, 'manual:') : 'ok'
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Compass-Service', 'douyin-shop-data-aggregation-platform')

    try {
      const origin = localOrigin(req)
      if (!origin || !req.url.startsWith('/') || req.url.startsWith('//')) throw new RequestError(403, '请从本机访问采集服务。')
      const url = new URL(req.url, origin)
      const route = url.pathname
      const assetRoute = /^\/assets\/[a-z0-9_-][a-z0-9_.-]*\.(?:js|css)$/i.test(route)
      if (route === '/' || route === userscriptPath || assetRoute) {
        if (req.method !== 'GET') {
          res.setHeader('Allow', 'GET')
          throw new RequestError(405, '请求方式不支持。')
        }
        const file = route === userscriptPath ? userscript : path.join(webDirectory, route === '/' ? 'index.html' : route.slice(1))
        const source = await readFile(file).catch(error => {
          if (error.code === 'ENOENT') throw new RequestError(route === '/' ? 503 : 404, route === '/' ? 'Web 页面尚未构建。' : '文件不存在。')
          throw error
        })
        const contentType = route === '/' ? 'text/html' : route.endsWith('.css') ? 'text/css' : 'text/javascript'
        res.writeHead(200, { 'Content-Type': `${contentType}; charset=utf-8` }).end(source)
        return
      }
      if (route === summaryPath || route === manualSummaryPath) {
        const manual = route === manualSummaryPath
        if (manual && !allowedRead(req, origin)) throw new RequestError(403, '请从本机总控操作钉钉汇总。')
        if (manual && req.method === 'GET') {
          const id = url.searchParams.get('id')
          if (id === null) {
            const captures = store.latestSummaryCaptures()
            writeJson(res, 200, { configured: Boolean(sendSummary), preview: summaryPreview(captures, latestProducts(captures)) })
          } else {
            if (!uuid.test(id)) throw new RequestError(400, '任务编号无效。')
            const status = store.summaryState(id.toLowerCase(), 'manual:')
            if (!status) throw new RequestError(404, '未找到这次手动推送。')
            writeJson(res, 200, { status })
          }
          return
        }
        if (req.method !== 'POST') {
          res.setHeader('Allow', manual ? 'GET, POST' : 'POST')
          throw new RequestError(405, '请求方式不支持。')
        }
        if (manual) {
          if (req.headers['x-compass-dashboard'] !== '1') throw new RequestError(403, '请从本机总控操作钉钉汇总。')
        } else if (!allowedWrite(req, origin)) throw new RequestError(403, '采集脚本来源无效。')
        if (!sendSummary) throw new RequestError(503, '钉钉机器人尚未配置。')
        const status = queueArchivedSummary(parseSummary(await readJson(req), manual), manual)
        writeJson(res, 200, { status })
        deliverSummaries()
        return
      }
      if (![statusPath, eventsPath, shopsPath, streamPath, operationStatusPath, productsPath].includes(route)) throw new RequestError(404, '接口不存在。')
      if ((route === eventsPath || route === shopsPath) && req.method === 'POST') {
        if (!allowedWrite(req, origin)) throw new RequestError(403, '采集脚本来源无效。')
        const payload = await readJson(req)
        if (route === shopsPath) {
          const applied = store.registerShops(parseShops(payload))
          writeJson(res, 200, { status: 'ok', applied })
          if (applied) sendStatus()
          return
        }
        const { shop, events, received } = parseBatch(payload)
        const { applied, shopChanged } = store.save(shop, events)
        writeJson(res, 200, { status: 'ok', received, applied, ignored: received - events.length })
        if (applied || shopChanged) sendStatus()
        return
      }
      if (req.method !== 'GET' || route === shopsPath) {
        res.setHeader('Allow', route === eventsPath ? 'GET, POST' : route === shopsPath ? 'POST' : 'GET')
        throw new RequestError(405, '请求方式不支持。')
      }
      if (!allowedRead(req, origin)) throw new RequestError(403, '请从本机访问采集数据。')
      if (route === operationStatusPath) {
        writeJson(res, 200, store.operationStatus(readLimit(url), readBefore(url), readShopId(url)))
        return
      }
      if (route === productsPath) {
        writeJson(res, 200, store.productsStatus(readShopId(url)))
        return
      }
      if (route === streamPath) {
        const initialStatus = statusMessage(store.status())
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
        streams.add(res)
        res.once('close', () => streams.delete(res))
        res.write(initialStatus)
        return
      }
      writeJson(res, 200, route === eventsPath
        ? store.list(readLimit(url), readBefore(url), readShopId(url), readArchiveKind(url)) : store.status())
    } catch (error) {
      if (res.destroyed || res.headersSent) return
      req.resume()
      if (error instanceof RequestError) writeJson(res, error.status, { error: error.message })
      else writeJson(res, 500, { error: '本地采集服务暂不可用。' })
    }
  })

  const deliveryTimer = sendSummary && setInterval(deliverSummaries, 15_000).unref()
  server.once('listening', deliverSummaries)

  function close() {
    closing ??= new Promise((resolve, reject) => {
      clearInterval(deliveryTimer)
      for (const stream of streams) stream.end()
      streams.clear()
      server.close(async error => {
        await delivery
        try { store.close() } catch (closeError) { reject(closeError); return }
        if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error)
        else resolve()
      })
    })
    return closing
  }

  return { server, close }
}

module.exports = { createCollectorServer, HOST, DEFAULT_PORT, MAX_BODY }

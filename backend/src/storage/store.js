const { mkdirSync } = require('node:fs')
const { dirname } = require('node:path')
const { DatabaseSync } = require('node:sqlite')

const businessRows = 'is_business = 1 AND has_data = 1'
const pageBytes = 5 * 1024 * 1024
const CORE_PATH = '/compass_api/shop/common/homepage/core_index_v3'
const PRODUCT_LIST_PATH = '/compass_api/shop/product/product/product_list'
const productCaptures = [
  { path: PRODUCT_LIST_PATH },
  { path: '/compass_api/config_center/data_range_v2', context: ['data_type', 'shop_product_list'] },
  { path: '/compass_api/config_center/shop/index_config', context: ['scene_identity', 'shop_product_list_index_with_ad'] },
]
const getBusinessRows = `${businessRows} AND json_extract(event_json, '$.method') = 'GET'`
const coreRows = `${getBusinessRows} AND json_extract(event_json, '$.path') = '${CORE_PATH}'`
const productRoutes = productCaptures.map(({ path, context }) => {
  const route = `json_extract(event_json, '$.path') = '${path}'`
  return context ? `(${route} AND json_extract(event_json, '$.query.${context[0]}') = '${context[1]}')` : route
})
const productRows = `${getBusinessRows} AND (${productRoutes.join(' OR ')})`
const successfulResponse = `json_extract(event_json, '$.status') BETWEEN 200 AND 299
  AND (json_type(event_json, '$.data.st') IS NULL
    OR (json_type(event_json, '$.data.st') IN ('integer', 'real', 'text')
      AND json_extract(event_json, '$.data.st') IN (0, '0')))`
const successfulCoreRows = `${coreRows} AND ${successfulResponse}
  AND json_type(event_json, '$.data.data') = 'object'`
const successfulProductRows = `${getBusinessRows} AND ${successfulResponse}
  AND json_extract(event_json, '$.path') = '${PRODUCT_LIST_PATH}'
  AND json_type(event_json, '$.data.data') = 'array'
  AND json_type(event_json, '$.data.page_result') = 'object'`
const productCaptureQuery = `SELECT s.name, e.event_json FROM capture_events AS e
  JOIN capture_shops AS s ON s.id = e.shop_id
  WHERE e.shop_id = ? AND ${successfulProductRows}`
const summaryPartsPrefix = 'multipart:'

function validateSummaryMessages(messages) {
  if (!Array.isArray(messages) || !messages.length || messages.some(message => typeof message !== 'string' || !message.trim())) {
    throw new TypeError('钉钉待发汇总需包含有效的文本消息。')
  }
  return messages
}

function encodeSummaryMessages(messages) {
  const parts = validateSummaryMessages(Array.isArray(messages) ? messages : [messages])
  if (parts.length === 1 && !parts[0].startsWith(summaryPartsPrefix)) return parts[0]
  return summaryPartsPrefix + JSON.stringify(parts)
}

const eventsSchema = `
  CREATE TABLE capture_events (
    sequence INTEGER PRIMARY KEY,
    id TEXT NOT NULL,
    shop_id TEXT NOT NULL REFERENCES capture_shops(id),
    event_json TEXT NOT NULL,
    has_data INTEGER NOT NULL,
    is_business INTEGER NOT NULL,
    UNIQUE (shop_id, id)
  )
`

class CaptureStore {
  constructor(databasePath) {
    if (databasePath !== ':memory:') mkdirSync(dirname(databasePath), { recursive: true })
    this.database = new DatabaseSync(databasePath)
    try {
      this.database.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON')
      this.migrate()
      this.writeShop = this.database.prepare(`
        INSERT INTO capture_shops (id, name) VALUES (?, ?)
        ON CONFLICT (id) DO UPDATE SET name = excluded.name
        WHERE capture_shops.name <> excluded.name
      `)
      this.insertEvent = this.database.prepare(`
        INSERT INTO capture_events (id, shop_id, event_json, has_data, is_business)
        VALUES (?, ?, ?, ?, 1) ON CONFLICT (shop_id, id) DO NOTHING
      `)
      this.readShops = this.database.prepare(`
        SELECT s.id, s.name, COUNT(e.sequence) AS total,
               COALESCE(SUM(e.has_data), 0) AS withData,
               COUNT(CASE WHEN ${coreRows} THEN 1 END) AS businessCount
        FROM capture_shops AS s
        LEFT JOIN capture_events AS e ON e.shop_id = s.id
        GROUP BY s.id
        ORDER BY s.rowid
      `)
      this.readLatestSnapshot = this.database.prepare(`
        SELECT json_extract(event_json, '$.recordedAt') AS recordedAt,
               json_extract(event_json, '$.data.data') AS data,
               json_extract(event_json, '$.query') AS query
        FROM capture_events
        WHERE shop_id = ? AND ${successfulCoreRows}
        ORDER BY recordedAt DESC, sequence DESC
        LIMIT 1
      `)
      this.readLatestProductSnapshot = this.database.prepare(`
        SELECT json_extract(event_json, '$.recordedAt') AS recordedAt,
               json_extract(event_json, '$.data') AS data,
               json_extract(event_json, '$.query') AS query
        FROM capture_events
        WHERE shop_id = ? AND ${successfulProductRows}
        ORDER BY recordedAt DESC, sequence DESC
        LIMIT 1
      `)
      this.readSummaryCapture = this.database.prepare(`
        SELECT s.name, e.event_json FROM capture_events AS e
        JOIN capture_shops AS s ON s.id = e.shop_id
        WHERE e.shop_id = ? AND e.id = ? AND ${successfulCoreRows}
      `)
      this.readProductListCapture = this.database.prepare(`${productCaptureQuery} AND e.id = ?`)
      this.readLatestProductCapture = this.database.prepare(`${productCaptureQuery}
        ORDER BY json_extract(e.event_json, '$.recordedAt') DESC, e.sequence DESC LIMIT 1
      `)
      this.readSummaryCandidates = this.database.prepare(`
        SELECT shop_id, id, json_extract(event_json, '$.recordedAt') AS recorded_at,
               json_extract(event_json, '$.query.date_type') AS date_type,
               json_extract(event_json, '$.query.begin_date') AS begin_date,
               json_extract(event_json, '$.query.end_date') AS end_date,
               COALESCE(json_extract(event_json, '$.query.activity_id'), '') AS activity_id,
               COALESCE(json_extract(event_json, '$.query.operate_type'), '0') AS operate_type
        FROM capture_events
        WHERE ${successfulCoreRows}
          AND json_type(event_json, '$.query.date_type') = 'text'
          AND json_type(event_json, '$.query.begin_date') = 'text'
          AND json_type(event_json, '$.query.end_date') = 'text'
          AND CASE WHEN json_type(event_json, '$.data.data.module_data') = 'object' THEN EXISTS (
            SELECT 1 FROM json_each(event_json, '$.data.data.module_data') AS module
            WHERE json_type(CASE WHEN module.type = 'object' THEN module.value END,
                            '$.compass_general_multi_index_card_value.data') = 'array'
              AND EXISTS (
                SELECT 1 FROM json_each(CASE WHEN module.type = 'object' THEN module.value END,
                                        '$.compass_general_multi_index_card_value.data') AS metric_row
                WHERE EXISTS (SELECT 1 FROM json_each(CASE WHEN metric_row.type = 'object' THEN metric_row.value END))
              )
          ) ELSE EXISTS (SELECT 1 FROM json_each(event_json, '$.data.data')) END
        ORDER BY recorded_at DESC, sequence DESC
      `)
      this.readSummaryKey = this.database.prepare('SELECT capture_key, sent_at FROM capture_summaries WHERE id = ?')
      this.insertSummary = this.database.prepare(`
        INSERT INTO capture_summaries (id, capture_key, content, available_at)
        VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING
      `)
      this.claimSummary = this.database.prepare(`
        UPDATE capture_summaries SET available_at = ?
        WHERE id = (
          SELECT id FROM capture_summaries WHERE sent_at IS NULL AND available_at <= ?
          ORDER BY available_at, rowid LIMIT 1
        ) RETURNING id, content
      `)
      this.markSummarySent = this.database.prepare(`
        UPDATE capture_summaries SET sent_at = ?, content = ''
        WHERE id = ? AND sent_at IS NULL AND (? IS NULL OR available_at = ?)
      `)
      this.updateSummaryRemaining = this.database.prepare(`
        UPDATE capture_summaries SET content = ?, available_at = 0
        WHERE id = ? AND sent_at IS NULL AND (? IS NULL OR available_at = ?)
      `)
    } catch (error) {
      this.database.close()
      throw error
    }
  }

  transact(write) {
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const result = write()
      this.database.exec('COMMIT')
      return result
    } catch (error) {
      this.database.exec('ROLLBACK')
      throw error
    }
  }

  migrate() {
    this.transact(() => {
      this.database.exec('CREATE TABLE IF NOT EXISTS capture_shops (id TEXT PRIMARY KEY, name TEXT NOT NULL)')
      const columns = this.database.prepare('PRAGMA table_info(capture_events)').all()
      if (columns.length === 0) this.database.exec(eventsSchema)
      else if (!columns.some(column => column.name === 'shop_id')) {
        this.database.exec(`
          INSERT INTO capture_shops (id, name) SELECT id, name FROM shop_binding WHERE slot = 1;
          ALTER TABLE capture_events RENAME TO capture_events_single_shop;
          ${eventsSchema};
          INSERT INTO capture_events (sequence, id, shop_id, event_json, has_data, is_business)
          SELECT sequence, id, (SELECT id FROM shop_binding WHERE slot = 1), event_json, has_data,
                 COALESCE(json_extract(event_json, '$.host') = 'compass.jinritemai.com'
                   AND (json_extract(event_json, '$.path') GLOB '/compass_api/shop/*'
                     OR json_extract(event_json, '$.path') = '/compass_api/config_center/shop/metric_config'), 0)
          FROM capture_events_single_shop;
          DROP TABLE capture_events_single_shop;
        `)
      }
      this.database.exec(`
        CREATE INDEX IF NOT EXISTS capture_events_shop_sequence ON capture_events (shop_id, sequence);
        CREATE INDEX IF NOT EXISTS capture_events_business_sequence ON capture_events (sequence)
          WHERE ${businessRows};
        CREATE INDEX IF NOT EXISTS capture_events_shop_business_sequence ON capture_events (shop_id, sequence)
          WHERE ${businessRows};
        CREATE INDEX IF NOT EXISTS capture_events_business_snapshot ON capture_events (
          shop_id, json_extract(event_json, '$.path'), json_extract(event_json, '$.recordedAt') DESC, sequence DESC
        ) WHERE ${businessRows};
        CREATE TABLE IF NOT EXISTS capture_summaries (
          id TEXT PRIMARY KEY,
          capture_key TEXT NOT NULL UNIQUE,
          content TEXT NOT NULL,
          available_at INTEGER NOT NULL,
          sent_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS capture_summaries_pending ON capture_summaries (available_at) WHERE sent_at IS NULL;
      `)
    })
  }

  registerShops(shops) {
    return this.transact(() => shops.reduce((applied, shop) =>
      applied + Number(this.writeShop.run(shop.id, shop.name).changes), 0))
  }

  save(shop, events) {
    return this.transact(() => {
      const shopChanged = this.writeShop.run(shop.id, shop.name).changes > 0
      let applied = 0
      for (const event of events) {
        const hasData = Object.hasOwn(event, 'data') ? 1 : 0
        applied += Number(this.insertEvent.run(event.id, shop.id, JSON.stringify(event), hasData).changes)
      }
      return { applied, shopChanged }
    })
  }

  status() {
    const shops = this.readShops.all()
    const first = shops[0]
    return {
      shop: first ? { id: first.id, name: first.name } : null,
      shops,
      total: shops.reduce((sum, shop) => sum + shop.total, 0),
      withData: shops.reduce((sum, shop) => sum + shop.withData, 0),
      businessCount: shops.reduce((sum, shop) => sum + shop.businessCount, 0),
    }
  }

  operationStatus(limit, before, shopId) {
    const { shops } = this.status()
    const selected = shopId === null ? shops : shops.filter(shop => shop.id === shopId)
    return {
      shops,
      ...this.list(limit, before, shopId, 'overview'),
      latestCore: this.latestSnapshots(selected, this.readLatestSnapshot),
    }
  }

  productsStatus(shopId) {
    const shops = this.readShops.all()
    const selected = shopId === null ? shops : shops.filter(shop => shop.id === shopId)
    return { shops, latestProducts: this.latestSnapshots(selected, this.readLatestProductSnapshot), events: [], nextBefore: null }
  }

  latestSnapshots(shops, readSnapshot) {
    const snapshots = []
    for (const shop of shops) {
      const result = readSnapshot.get(shop.id)
      if (!result) continue
      const snapshot = { shopId: shop.id, recordedAt: result.recordedAt, data: JSON.parse(result.data) }
      if (result.query) snapshot.query = JSON.parse(result.query)
      snapshots.push(snapshot)
    }
    return snapshots
  }

  summaryCapture(shopId, eventId) {
    const row = this.readSummaryCapture.get(shopId, eventId)
    if (row) return { shop: { id: shopId, name: row.name }, event: JSON.parse(row.event_json) }
  }

  productCapture(shopId, eventId) {
    const row = this.readProductListCapture.get(shopId, eventId)
    if (row) return { shop: { id: shopId, name: row.name }, event: JSON.parse(row.event_json) }
  }

  latestProductCapture(shopId) {
    const row = this.readLatestProductCapture.get(shopId)
    if (row) return { shop: { id: shopId, name: row.name }, event: JSON.parse(row.event_json) }
  }

  latestSummaryCaptures() {
    const periods = new Map()
    for (const row of this.readSummaryCandidates.iterate()) {
      const key = JSON.stringify([row.date_type, row.begin_date, row.end_date, row.activity_id, row.operate_type])
      let shops = periods.get(key)
      if (!shops) {
        shops = new Map()
        periods.set(key, shops)
      }
      if (shops.has(row.shop_id)) continue
      shops.set(row.shop_id, row.id)
      if (shops.size === 3) {
        // Descending capture time makes this the newest completed three-shop period.
        return [...shops].map(([shopId, eventId]) => this.summaryCapture(shopId, eventId))
      }
    }
  }

  summaryState(id, prefix = 'manual:') {
    const row = this.readSummaryKey.get(id)
    if (row?.capture_key.startsWith(prefix)) return row.sent_at === null ? 'queued' : 'sent'
  }

  queueSummary(id, captureKey, messages) {
    this.insertSummary.run(id, captureKey, encodeSummaryMessages(messages), Date.now())
    const saved = this.readSummaryKey.get(id)
    return !saved || saved.capture_key === captureKey
  }

  nextSummary(now, reservedUntil) {
    const pending = this.claimSummary.get(reservedUntil, now)
    if (!pending) return undefined
    // Reports queued before multipart support contain the original text directly.
    const messages = pending.content.startsWith(summaryPartsPrefix)
      ? JSON.parse(pending.content.slice(summaryPartsPrefix.length)) : [pending.content]
    return { id: pending.id, messages: validateSummaryMessages(messages) }
  }

  saveRemainingSummary(id, messages, reservedUntil = null) {
    this.updateSummaryRemaining.run(encodeSummaryMessages(messages), id, reservedUntil, reservedUntil)
  }

  finishSummary(id, reservedUntil = null) {
    return this.markSummarySent.run(Date.now(), id, reservedUntil, reservedUntil).changes > 0
  }

  list(limit, before, shopId, kind) {
    const filters = []
    const params = []
    if (before !== null) {
      filters.push('e.sequence < ?')
      params.push(before)
    }
    if (shopId !== null) {
      filters.push('e.shop_id = ?')
      params.push(shopId)
    }
    if (kind === 'overview') filters.push(coreRows)
    if (kind === 'products') filters.push(productRows)
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : ''
    const rows = this.database.prepare(`
      SELECT e.sequence, e.shop_id, e.event_json, s.name
      FROM capture_events AS e
      JOIN capture_shops AS s ON s.id = e.shop_id
      ${where}
      ORDER BY e.sequence DESC
      LIMIT ?
    `).iterate(...params, limit + 1)

    const events = []
    let bytes = 0
    let lastSequence = null
    let nextBefore = null
    for (const row of rows) {
      const rowBytes = Buffer.byteLength(row.event_json)
      if (events.length === limit || (events.length > 0 && bytes + rowBytes > pageBytes)) {
        nextBefore = String(lastSequence)
        break
      }
      events.push({ ...JSON.parse(row.event_json), shopId: row.shop_id, shopName: row.name })
      bytes += rowBytes
      lastSequence = row.sequence
    }
    const shop = shopId === null
      ? this.database.prepare('SELECT id, name FROM capture_shops ORDER BY rowid LIMIT 1').get()
      : this.database.prepare('SELECT id, name FROM capture_shops WHERE id = ?').get(shopId)
    return { shop: kind === 'overview' && shopId === null ? null : shop ?? null, events, nextBefore }
  }

  close() {
    this.database.close()
  }
}

module.exports = { CaptureStore, CORE_PATH, productCaptures }

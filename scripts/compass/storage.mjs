import { lstatSync, mkdirSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gzipSync, gunzipSync } from 'node:zlib'
import { maxReportBytes, parseReport, reportFileId } from './preview.mjs'
import { isSection } from './sections.mjs'
import { sectionCsv } from './section-report.mjs'
import { rankingCsv } from './ranking.mjs'
import { toCsv } from './report.mjs'
import { shopIds } from './shops.mjs'

// 单店视频与商品明细可达数千行。压缩存放，不改变已有报表表结构和读取上限。
const sectionLimit = 128 * 1024 * 1024

export function databasePath(root) {
  return join(root, 'backend', 'data', 'compass.sqlite')
}

// 不跟随导出目录中的符号链接或 Windows 目录联接。
function directory(root, parts, create) {
  let current = root
  for (const part of parts) {
    current = join(current, part)
    const stat = lstatSync(current, { throwIfNoEntry: false })
    if (!stat && create) mkdirSync(current)
    else if (!stat) return
    else if (!stat.isDirectory()) throw new Error('报表目录无效')
  }
  return current
}

function withDatabase(root, write, operation) {
  if (!directory(root, ['backend', 'data'], write)) return
  const file = databasePath(root)
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (!stat && !write) return
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('数据库路径无效')
  const db = new DatabaseSync(file, { readOnly: !write })
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    if (write) {
      // 与油猴版的 capture_* 表共存，不改变旧表或全库版本号。
      db.exec(`
        CREATE TABLE IF NOT EXISTS compass_reports (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK (kind IN ('overview', 'product', 'merchant')),
          shop_id TEXT, shop TEXT,
          date_from TEXT NOT NULL, date_to TEXT NOT NULL, fetched_at TEXT NOT NULL,
          summary_json TEXT CHECK (json_valid(summary_json)),
          report_json TEXT NOT NULL CHECK (json_valid(report_json))
        ) STRICT;
        CREATE INDEX IF NOT EXISTS compass_reports_history
          ON compass_reports (kind, fetched_at DESC, id DESC, summary_json);
        CREATE TRIGGER IF NOT EXISTS compass_reports_invalidate_summary
          AFTER UPDATE ON compass_reports WHEN NEW.summary_json IS NOT NULL
          BEGIN
            UPDATE compass_reports SET summary_json = NULL WHERE id = NEW.id;
          END;
        CREATE TABLE IF NOT EXISTS compass_sections (
          id TEXT PRIMARY KEY, kind TEXT NOT NULL, shop_id TEXT NOT NULL, shop TEXT NOT NULL,
          date_from TEXT NOT NULL, date_to TEXT NOT NULL, fetched_at TEXT NOT NULL,
          summary_json TEXT CHECK (json_valid(summary_json)), payload BLOB NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS compass_sections_history
          ON compass_sections (kind, fetched_at DESC, id DESC, summary_json);
        CREATE TRIGGER IF NOT EXISTS compass_sections_invalidate_summary
          AFTER UPDATE ON compass_sections WHEN NEW.summary_json IS NOT NULL
          BEGIN
            UPDATE compass_sections SET summary_json = NULL WHERE id = NEW.id;
          END;
      `)
    } else if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='compass_reports'").get()) {
      return
    }
    return operation(db)
  } finally {
    db.close()
  }
}

export async function saveReport(root, report) {
  const preview = parseReport(report)
  const { rows, ...summary } = preview
  const id = reportFileId(preview)
  const { shop, from, to, fetchedAt } = preview
  const kind = 'kind' in preview ? preview.kind : 'overview'
  if (isSection(kind)) {
    const json = JSON.stringify(report)
    if (Buffer.byteLength(json) > sectionLimit) throw new Error('单店报表超过大小限制，请缩短所选时间范围')
    const payload = gzipSync(json, { level: 3 })
    withDatabase(root, true, db => db.prepare(`
      INSERT INTO compass_sections (id, kind, shop_id, shop, date_from, date_to, fetched_at, summary_json, payload)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, kind, shopIds[shop], shop, from, to, fetchedAt, JSON.stringify(summary), payload))
    return id
  }
  const json = JSON.stringify(kind === 'overview' ? report : preview)
  if (Buffer.byteLength(json) > maxReportBytes) throw new Error('报表超过大小限制')
  // 每家店的全部销售类型、或全部榜单页校验通过后，一条 INSERT 原子提交。
  withDatabase(root, true, db => db.prepare(`
    INSERT INTO compass_reports (id, kind, shop_id, shop, date_from, date_to, fetched_at, summary_json, report_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, kind, shop ? shopIds[shop] : null, shop ?? null, from, to, fetchedAt, JSON.stringify(summary), json))
  return id
}

function decode(row) {
  const data = JSON.parse(row.payload
    ? gunzipSync(row.payload, { maxOutputLength: sectionLimit }).toString('utf8')
    : row.report_json)
  const preview = parseReport(data)
  if (reportFileId(preview) !== row.id || (preview.shop ?? null) !== row.shop ||
      (preview.shop ? shopIds[preview.shop] : null) !== row.shop_id ||
      ('kind' in preview ? preview.kind : 'overview') !== row.kind ||
      preview.from !== row.date_from || preview.to !== row.date_to || preview.fetchedAt !== row.fetched_at) {
    throw new Error('报表与归档信息不一致')
  }
  return { data, detail: { id: row.id, ...preview } }
}

/** @param {string} root
 *  @param {'overview'|'product'|'merchant'|import('./sections.mjs').SectionKind} [kind]
 */
export async function listReports(root, kind) {
  if (kind !== undefined && !isSection(kind) && !['overview', 'product', 'merchant'].includes(kind)) throw new Error('报表类型无效')
  return withDatabase(root, false, db => {
    const items = []
    // 直接从覆盖索引读取摘要。外部修改记录会触发摘要失效，此时才重新校验原文。
    const tables = []
    if (!isSection(kind)) tables.push('compass_reports')
    if ((!kind || isSection(kind)) && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='compass_sections'").get()) {
      tables.push('compass_sections')
    }
    for (const table of tables) {
      const query = db.prepare('SELECT id, summary_json FROM ' + table +
        (kind ? ' WHERE kind = ?' : '') + ' ORDER BY fetched_at DESC, id DESC')
      const detail = db.prepare('SELECT * FROM ' + table + ' WHERE id = ?')
      for (const { id, summary_json } of query.iterate(...(kind ? [kind] : []))) {
        try {
          if (summary_json !== null) {
            items.push({ id, ...JSON.parse(summary_json) })
          } else {
            const { rows, ...summary } = decode(detail.get(id)).detail
            items.push(summary)
          }
        } catch {
          // 单份损坏的报表不影响其他历史记录。
        }
      }
    }
    if (tables.length > 1) items.sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt) || b.id.localeCompare(a.id))
    return items
  }) ?? []
}

function lookup(root, id) {
  const section = typeof id === 'string' && isSection(id.split('_').at(-1))
  if (typeof id !== 'string' || !(section ? /^\d[\dTZ._-]+_[a-zA-Z]+$/ : /^\d[\dTZ._-]+(?:_(?:merchant|product))?$/).test(id)) {
    throw new Error('报表编号无效')
  }
  try {
    const table = section ? 'compass_sections' : 'compass_reports'
    const row = withDatabase(root, false, db => db.prepare('SELECT * FROM ' + table + ' WHERE id = ?').get(id))
    if (row) return decode(row)
  } catch {
    // 不将 SQLite 诊断或 JSON 原文传给渲染进程。
  }
  throw new Error('无法读取报表，请检查数据库和报表完整性')
}

export async function readReport(root, id) {
  return lookup(root, id).detail
}

export async function readStoredReport(root, id) {
  return lookup(root, id).data
}

function csvFor(data) {
  if (isSection(data.kind)) return sectionCsv(data)
  return 'kind' in data ? rankingCsv(data) : toCsv(data.reports, data.shop)
}

export async function readReportFiles(root, id) {
  const { data, detail } = lookup(root, id)
  return { detail, csv: csvFor(data) }
}

// 仅在用户显式导出时生成文件。重复导出复用内容相同的文件，不覆盖已有修改。
export async function reportDirectory(root, id) {
  const report = await readStoredReport(root, id)
  const dir = directory(root, ['output', 'compass', id], true)
  for (const [name, content] of [['report.json', JSON.stringify(report)], ['metrics.csv', csvFor(report)]]) {
    const file = join(dir, name)
    const stat = lstatSync(file, { throwIfNoEntry: false })
    if (!stat) await writeFile(file, content, { flag: 'wx' })
    else if (!stat.isFile() || stat.nlink !== 1 || stat.size !== Buffer.byteLength(content) ||
        await readFile(file, 'utf8') !== content) throw new Error('导出文件已被修改，请移走现有文件后重试')
  }
  return dir
}

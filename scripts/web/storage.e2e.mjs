import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// 用独立只读连接核对真实落库内容，避免与历史报表接口共用读取逻辑。
export function storedReports(temp) {
  const file = join(temp, 'backend/data/compass.sqlite')
  assert.ok(existsSync(file), '采集完成后应在临时数据根写入 SQLite 报表')
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return db.prepare('SELECT id, report_json FROM compass_reports').all()
  } finally {
    db.close()
  }
}

export function assertNoReportFiles(temp) {
  const files = readdirSync(temp, { recursive: true })
  assert.deepEqual(files.filter(file => ['report.json', 'metrics.csv'].includes(basename(file))), [])
}

export function testServerFs(root, temp) {
  return {
    allow: [root, join(temp, 'vite')],
    deny: ['.env*', '*.{crt,pem}', '**/.git/**', '**/output/**', '**/backend/data/**'],
  }
}

import { parseRanking } from './ranking.mjs'
import { isSection } from './sections.mjs'
import { parseSectionReport } from './section-report.mjs'
import { presetDays, reportId, reportRows } from './report.mjs'
import { shopNames } from './shops.mjs'

export const maxReportBytes = 10 * 1024 * 1024

function validInstant(value) {
  return typeof value === 'string' && value.length === 24 && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
}

function validDay(value) {
  return typeof value === 'string' && validInstant(value + 'T00:00:00.000Z')
}

export function reportFileId(report) {
  return reportId(report) + ('kind' in report ? '_' + report.kind : '')
}

/** @returns {{from: string, to: string, fetchedAt: string, shop?: string, preset?: import('./report.mjs').OverviewPreset, metricCount?: number, scopes: string[], rows: {label: string, values: string[]}[]} | ReturnType<typeof parseRanking> | ReturnType<typeof parseSectionReport>} */
export function parseReport(data) {
  const { from, to, fetchedAt, shop, reports, preset } = data ?? {}
  if (shop !== undefined && !shopNames.includes(shop)) throw new Error('报表店铺无效')
  const maxDays = isSection(data.kind) && data.period === '大促' ? 366 : 31
  if (!validDay(from) || !validDay(to) || from > to || Date.parse(to) - Date.parse(from) >= maxDays * 86400000 ||
      !validInstant(fetchedAt)) throw new Error('报表日期无效')
  if (isSection(data.kind)) return parseSectionReport(data)
  if ('kind' in data) return parseRanking(data)
  // 历史报表只核对周期跨度，不能再按今天计算日期。
  if (preset !== undefined && Date.parse(to) - Date.parse(from) !== (presetDays(preset) - 1) * 86400000) {
    throw new Error('报表日期与快捷周期不符')
  }
  if (!Array.isArray(reports) || reports.length < 1 || reports.length > 3) throw new Error('报表缺少有效的销售类型')
  const scopes = reports.map(report => report?.scope)
  if (new Set(scopes).size !== scopes.length || scopes.some(name => !['全店', '自营', '合作'].includes(name))) {
    throw new Error('报表销售类型重复或无效')
  }
  const rows = reportRows(reports).map(({ label, values }) => ({ label, values }))
  const hasSelection = reports.some(report => report.selectedKeys !== undefined)
  return {
    from, to, fetchedAt, scopes, rows,
    ...(shop === undefined ? {} : { shop }),
    ...(preset === undefined ? {} : { preset }),
    ...(hasSelection ? { metricCount: rows.length } : {}),
  }
}

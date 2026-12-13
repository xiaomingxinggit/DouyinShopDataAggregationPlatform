import { buildRequests } from './report.mjs'
import { validateRanking } from './ranking.mjs'
import { isSection, validateSection } from './sections.mjs'
import { selectShops } from './shops.mjs'

export { overviewPresets, presetRange, recentDays } from './report.mjs'

export function validateQuery(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('查询参数无效')
  if (isSection(input.kind)) return validateSection(input)
  if ('kind' in input || 'period' in input) return validateRanking(input)
  const { from, to, scope, shop, preset } = input
  if (typeof from !== 'string' || typeof to !== 'string' || !from || !to) {
    throw new Error('请选择开始和结束日期')
  }
  if (scope !== undefined && typeof scope !== 'string') throw new Error('销售类型无效')
  buildRequests(from, to, scope, preset)
  selectShops(shop)
  return { from, to, scope, ...(shop === undefined ? {} : { shop }), ...(preset === undefined ? {} : { preset }) }
}

export function commandFor(input) {
  const query = validateQuery(input)
  if ('filters' in query) {
    const { kind, period, shop, from, to, filters } = query
    const args = ['npm run compass --', '--kind', kind, '--period', period]
    if (from && to) args.push('--from', from, '--to', to)
    if (shop) args.push('--shop', shop)
    for (const [key, value] of Object.entries(filters)) {
      const pair = key + '=' + value
      args.push('--filter', /^[\w\u4e00-\u9fff=\-]+$/u.test(pair) ? pair : '"' + pair + '"')
    }
    return args.join(' ')
  }
  if ('kind' in query) return 'npm run compass -- --kind ' + query.kind + ' --period ' + query.period
  const { from, to, scope, shop, preset } = query
  const dates = preset ? ['--preset', preset] : to === from ? [from] : [from, to]
  return ['npm run compass --', ...dates,
    ...(scope ? ['--scope', scope] : []), ...(shop ? ['--shop', shop] : [])].join(' ')
}

// 系统错误可能含本机路径，在写入单店进度或任务摘要前转成操作提示。
export function failureMessage(error) {
  if (!error.code) return error.message
  if (error.code === 'ENOSPC') return '磁盘空间不足，请清理后重试'
  if (error.code === 'ERR_MODULE_NOT_FOUND') return '缺少采集组件，请检查安装目录或重新安装'
  return '读写失败，请检查本地目录和文件权限后重试'
}

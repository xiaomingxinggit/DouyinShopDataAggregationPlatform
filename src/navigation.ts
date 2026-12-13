import { taskNames, type TaskKind } from './runtime'

export const areas = {
  home: '首页', trade: '交易', live: '直播', video: '短视频', card: '商品卡', goods: '商品',
}
export type Area = keyof typeof areas
export const industryPages = ['product', 'merchant', 'shopCompare', 'itemCompare'] as const
export type IndustryPage = typeof industryPages[number]
export const pages: Record<Area, readonly TaskKind[]> = {
  home: ['overview', 'income'],
  trade: ['trade', 'refund', 'settlement'],
  live: ['live', 'review', 'host'],
  video: ['video', 'selfVideo', 'videoRank', 'creatorRank'],
  card: ['cards', 'cardTraffic', ...industryPages],
  goods: ['goods', 'goodsTraffic', 'chance', 'goodsRank'],
}

export function isIndustry(kind: TaskKind): kind is IndustryPage {
  return (industryPages as readonly TaskKind[]).includes(kind)
}
export function areaOf(kind: TaskKind) {
  return (Object.keys(areas) as Area[]).find(key => pages[key].includes(kind)) ?? 'home'
}
export function pageNames(area: Area) {
  const names: Partial<Record<TaskKind | 'industry', string>> = {}
  for (const kind of pages[area]) {
    if (isIndustry(kind)) names.industry = '行业与竞争'
    else names[kind] = kind === 'goodsTraffic' || kind === 'cardTraffic' ? '流量分析' : taskNames[kind]
  }
  return names
}
export const industryNames = Object.fromEntries(industryPages.map(key => [key, taskNames[key]])) as Record<IndustryPage, string>

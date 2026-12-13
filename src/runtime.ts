import type { overviewPresets } from '../scripts/compass/console.mjs'
import type { parseReport } from '../scripts/compass/preview.mjs'
import type { rankingPeriods } from '../scripts/compass/ranking.mjs'
import { sections, type SectionKind, type SectionQuery } from '../scripts/compass/sections.mjs'

export type { SectionKind, SectionQuery }

export type OverviewQuery = {
  kind?: undefined
  from: string
  to: string
  preset?: typeof overviewPresets[number]
  shop?: string
  scope?: '全店' | '自营' | '合作'
}
export type RankingKind = keyof typeof rankingPeriods
export type RankingPeriod = typeof rankingPeriods[RankingKind][number]
export type RankingQuery = { kind: RankingKind; period: RankingPeriod }
export type Query = OverviewQuery | RankingQuery | SectionQuery
export type TaskKind = 'overview' | RankingKind | SectionKind
export const taskNames: Record<TaskKind, string> = {
  overview: '经营概况', product: '商品榜单', merchant: '商家榜单',
  ...Object.fromEntries(Object.entries(sections).map(([key, s]) => [key, s.title])) as Record<SectionKind, string>,
}
export const playwrightExtensionUrl = 'https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm'
export type TaskState = {
  status: 'idle' | 'running' | 'success' | 'error'
  waitingForVerification?: boolean
  waitId?: string
  stopped?: boolean
  logs: { time: number; message: string }[]
  query?: Query
  reportId?: string
}

export type Report = ReturnType<typeof parseReport>
type WithoutRows<T> = T extends Report ? Omit<T, 'rows'> & { id: string } : never
export type Summary = WithoutRows<Report>

export interface DesktopRuntime {
  readonly platform: string
  readonly electron: string
  start(query: Query): Promise<void>
  snapshot(): Promise<TaskState>
  onChange(listener: (state: TaskState) => void): () => void
  listReports(kind: TaskKind): Promise<Summary[]>
  readReport(id: string): Promise<Report>
  openFolder(id: string): Promise<void>
}

declare global {
  interface Window {
    readonly desktopRuntime?: DesktopRuntime
  }
}

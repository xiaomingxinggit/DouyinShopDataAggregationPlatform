export const productHeadlineMetrics: readonly { key: string; label: string }[]

export function parseCompassProductPage(data: unknown): {
  rows: {
    id: string
    name: string
    metrics: { key: string; label?: string; measurement: unknown }[]
  }[]
  page: { number?: number; size?: number; total?: number }
}

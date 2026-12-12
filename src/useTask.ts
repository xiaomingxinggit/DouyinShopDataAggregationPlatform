import { useEffect, useState } from 'react'
import { presetRange, recentDays } from '../scripts/compass/console.mjs'
import { rankingPeriods } from '../scripts/compass/ranking.mjs'
import type { OverviewQuery, Query, RankingKind, RankingPeriod, TaskKind, TaskState } from './runtime'
import { desktop, tasks } from './taskClient'

type Selection = {
  area: 'overview' | 'industry'
  board: RankingKind
  product: RankingPeriod
  merchant: RankingPeriod
}
const defaults: Selection = { area: 'overview', board: 'product', product: '实时', merchant: '近7天' }
const selectionKey = 'compass:selection'
const idle: TaskState = { status: 'idle', logs: [] }

function defaultOverview(): OverviewQuery {
  return { preset: '近1天', ...presetRange('近1天') }
}

function readSelection(): Selection {
  try {
    const saved = JSON.parse(sessionStorage.getItem(selectionKey) ?? 'null')
    if (!saved) return defaults
    return {
      area: saved.area === 'industry' ? 'industry' : 'overview',
      board: saved.board === 'merchant' ? 'merchant' : 'product',
      product: rankingPeriods.product.includes(saved.product) ? saved.product : defaults.product,
      merchant: rankingPeriods.merchant.includes(saved.merchant) ? saved.merchant : defaults.merchant,
    }
  } catch {
    return defaults
  }
}

export function useTask() {
  const [selection, setSelection] = useState(readSelection)
  const [overview, setOverview] = useState(defaultOverview)
  const [yesterday, setYesterday] = useState(() => recentDays(1).to)
  const [finished, setFinished] = useState<Partial<Record<TaskKind, TaskState>>>({})
  const [latest, setLatest] = useState(idle)
  const [pending, setPending] = useState<TaskKind>()
  const { area, board } = selection
  const kind = area === 'overview' ? area : board
  const busy = latest.status === 'running' ? latest.query?.kind ?? 'overview' : pending
  const query: Query = kind !== 'overview' ? { kind, period: selection[kind] }
    : overview.preset && !busy ? { ...overview, ...presetRange(overview.preset) } : overview

  useEffect(() => {
    // 跨北京时间零点时滚动快捷区间，保留手动日期和正在采集的日期。
    const refresh = () => setYesterday(recentDays(1).to)
    const timer = setInterval(refresh, 60000)
    window.addEventListener('focus', refresh)
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [])

  useEffect(() => {
    try {
      sessionStorage.setItem(selectionKey, JSON.stringify(selection))
    } catch {
      // 禁用会话存储时，仍可在当前页面切换业务。
    }
  }, [selection])

  useEffect(() => {
    if (!tasks) return
    let first = true
    let active = true
    const update = (snapshot: TaskState) => {
      if (!active) return
      const { query } = snapshot
      const running = snapshot.status === 'running'
      if (query) {
        const id = query.kind ?? 'overview'
        if (!running) setFinished(previous => ({ ...previous, [id]: snapshot }))
        // 刷新页面时定位到运行中的任务，后续进度不打断手动切换。
        if (first && running) setSelection(s => query.kind
          ? { ...s, area: 'industry', board: query.kind }
          : { ...s, area: 'overview' })
        if (!query.kind) setOverview(query)
        else if (running) {
          const { kind, period } = query
          setSelection(s => s[kind] === period ? s : { ...s, [kind]: period })
        }
      }
      first = false
      setLatest(snapshot)
    }
    const unsubscribe = tasks.onChange(update)
    desktop?.snapshot().then(snapshot => {
      if (first) update(snapshot)
    }).catch(() => {
      if (first) update({ status: 'error', logs: [{ time: Date.now(), message: '无法读取状态，请重启应用。' }] })
    })
    return () => { active = false; unsubscribe() }
  }, [])

  // 任务只共享运行锁，日志和上次查询分业务保留。
  const state = !latest.query || (latest.query.kind ?? 'overview') === kind ? latest : finished[kind] ?? idle
  function change(next: Query) {
    if (next.kind) setSelection(s => ({ ...s, [next.kind]: next.period }))
    else setOverview(next)
  }
  async function start() {
    if (!tasks || busy) return
    setPending(kind)
    try {
      await tasks.start(query)
    } finally {
      setPending(undefined)
    }
  }
  return {
    area, board, kind, query, change, state, busy, latest, start, yesterday,
    selectArea: (area: Selection['area']) => setSelection(s => ({ ...s, area })),
    selectBoard: (board: RankingKind) => setSelection(s => ({ ...s, board })),
    reset: () => change(kind === 'overview' ? defaultOverview() : { kind, period: defaults[kind] }),
  }
}

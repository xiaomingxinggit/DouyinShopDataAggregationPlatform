import { useEffect, useState } from 'react'
import { presetRange, recentDays, validateQuery } from '../scripts/compass/console.mjs'
import { isSection, validateSection } from '../scripts/compass/sections.mjs'
import { areaOf, isIndustry, pages, type Area, type IndustryPage } from './navigation'
import type { OverviewQuery, Query, TaskKind, TaskState } from './runtime'
import { desktop, tasks } from './taskClient'

type Selection = {
  area: Area
  active: Partial<Record<Area, TaskKind>>
  board: IndustryPage
  queries: Partial<Record<TaskKind, Query>>
}
const defaults: Selection = { area: 'home', active: {}, board: 'product', queries: {} }
const selectionKey = 'compass:selection'
const idle: TaskState = { status: 'idle', logs: [] }

function defaultOverview(): OverviewQuery {
  return { preset: '近1天', ...presetRange('近1天') }
}
function defaultQuery(kind: TaskKind): Query {
  if (isSection(kind)) return validateSection({ kind })
  if (kind === 'overview') return defaultOverview()
  return { kind, period: kind === 'product' ? '实时' : '近7天' }
}

function selectPage(state: Selection, kind: TaskKind): Selection {
  const area = areaOf(kind)
  return { ...state, area, active: { ...state.active, [area]: kind }, board: isIndustry(kind) ? kind : state.board }
}

function readSelection(): Selection {
  try {
    const saved = JSON.parse(sessionStorage.getItem(selectionKey) ?? 'null')
    if (!saved) return defaults
    const area = Object.hasOwn(pages, saved.area) ? saved.area : saved.area === 'industry' ? 'card' : 'home'
    const board = isIndustry(saved.board) ? saved.board : 'product'
    const active: Selection['active'] = {}
    const queries: Selection['queries'] = {}
    if (saved.area === 'industry') active.card = board
    for (const name of Object.keys(pages) as Area[]) {
      const current = saved.active?.[name]
      if (pages[name].includes(current)) active[name] = current
      for (const kind of pages[name]) {
        if (kind === 'overview') continue
        const value = saved.queries?.[kind] ?? (saved[kind] && { kind, period: saved[kind] })
        if (value?.kind !== kind) continue
        try { queries[kind] = validateQuery(value) as Query } catch { /* 单项失效时用当前默认值 */ }
      }
    }
    return { area, active, board, queries }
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
  const kind = selection.active[area] ?? pages[area][0]
  const busy = latest.status === 'running' ? latest.query?.kind ?? 'overview' : pending
  const query: Query = kind !== 'overview' ? selection.queries[kind] ?? defaultQuery(kind)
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
        if (first && running) setSelection(s => selectPage(s, id))
        if (!query.kind || running) change(query)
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
    if (!next.kind) return setOverview(next)
    const id = next.kind
    setSelection(s => ({ ...s, queries: { ...s.queries, [id]: next } }))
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
    selectArea: (area: Area) => setSelection(s => ({ ...s, area })),
    selectPage: (page: TaskKind | 'industry') => setSelection(s => selectPage(s, page === 'industry' ? s.board : page)),
    reset: () => change(defaultQuery(kind)),
  }
}

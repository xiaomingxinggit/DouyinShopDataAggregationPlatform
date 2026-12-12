import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { commandFor, overviewPresets, presetRange, recentDays } from '../scripts/compass/console.mjs'
import { shopNames } from '../scripts/compass/shops.mjs'
import { Banner, Icon, Mark } from './art'
import { SystemSettings, useLogScroll } from './SystemSettings'
import { Guide, Reports } from './reports'
import { RankingFields, Tabs } from './Rankings'
import { taskNames, type OverviewQuery, type TaskKind, type TaskState } from './runtime'
import { useTask } from './useTask'
import { connection, desktop, localWeb, tasks, type TokenSource } from './taskClient'
import './styles.css'

const scopes = [undefined, '全店', '自营', '合作'] as const
const shops = [undefined, ...shopNames]
const statuses = {
  idle: '待执行', running: '运行中', waiting: '已暂停 · 等待验证', stopped: '已停止',
  success: '已完成', partial: '部分完成', error: '执行失败',
}
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
})

function taskStatus(state: TaskState) {
  if (state.stopped) return 'stopped'
  if (state.status === 'running' && state.waitingForVerification) return 'waiting'
  if (state.status === 'error' && state.reportId) return 'partial'
  return state.status
}

function VerificationNotice({ waitId, kind }: { waitId?: string; kind: TaskKind }) {
  const [request, setRequest] = useState<'idle' | 'pending' | 'error'>('idle')
  const stopWaiting = localWeb ? tasks?.stopWaiting : undefined
  const canStop = !!waitId && !!stopWaiting
  useEffect(() => {
    const title = document.title
    document.title = '【待验证】' + title
    return () => { document.title = title }
  }, [])

  async function stop() {
    if (!waitId || !stopWaiting || request === 'pending') return
    setRequest('pending')
    try {
      await stopWaiting(waitId)
    } catch {
      setRequest('error')
    }
  }

  return <section className="banner verification">
    <Icon name="pause" size={38}/>
    <div>
      <div role="alert" aria-atomic="true">
        <h1>{taskNames[kind]}采集已暂停，请完成滑块验证</h1>
        <p>请在 Chrome 的罗盘页面手动验证。等待不限时，验证提示消失后系统会自动核对{kind === 'overview' ? '店铺' : '当前账号'}，确认无误后继续采集。</p>
      </div>
      {canStop && <p id="stop-note">结束等待会终止本次任务，已保存的报表将保留。</p>}
      {request === 'error' && <p className="error" role="alert">未能结束等待，请检查任务状态后重试。</p>}
    </div>
    {canStop && <button type="button" className="secondary" aria-describedby="stop-note"
      disabled={request === 'pending'} onClick={stop}>{request === 'pending' ? '正在结束…' : '结束等待'}</button>}
  </section>
}

function Console({ state, command, source, industry, autoScroll }: {
  state: TaskState
  command: string
  source?: TokenSource
  industry: boolean
  autoScroll: boolean
}) {
  const status = taskStatus(state)
  const terminal = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = terminal.current
    if (node && autoScroll) node.scrollTop = node.scrollHeight
  }, [state, autoScroll])
  return <section className="panel console">
    <header>
      <h2><Icon name="terminal" size={21}/>{tasks ? '运行日志' : '命令预览'}</h2>
      {tasks ? <span className={'badge ' + status} role="status">{statuses[status]}</span>
        : <span className="shell">PowerShell</span>}
    </header>
    {tasks ? <>
      <div className="terminal" ref={terminal} role="log" tabIndex={0} aria-label="任务日志">
        {state.status === 'idle' && <p><b>›</b> 等待执行任务<span className="cursor"/></p>}
        {state.logs.map((line, i) =>
          <p key={i} className={i === state.logs.length - 1 ? status : ''}>
            <time>{clock.format(line.time)}</time><span>{line.message}</span>
          </p>)}
      </div>
      <p className="hint"><Icon name="info" size={16}/>
        {status === 'waiting' ? '请保持 Chrome 中的罗盘页面打开，等待期间请勿手动切换店铺。'
          : status === 'stopped' && state.reportId ? '本次任务已停止，已保存的报表可在下方查看。'
          : status === 'partial' && !industry ? '已保存的报表可在下方查看。若有采集失败的店铺，可单独重试。'
          : source === 'saved' || source === 'environment' ? '已配置自动配对，请保持 Chrome 中的抖店登录状态。'
          : localWeb ? '在「系统设置 → 连接设置」保存 Token 后，可自动配对 Chrome。' : '请在 Chrome 登录抖店，按扩展提示确认连接。'}
      </p>
    </> : <>
      <div className="terminal code">
        <p><b>›</b><code>{command || '请先选择有效的查询日期'}</code></p>
      </div>
      <div className="instructions">
        <p><span>1</span>在 Chrome 登录有{industry ? '榜单权限' : '所选店铺权限'}的抖店账号。</p>
        <p><span>2</span>在项目根目录粘贴并运行命令。</p>
        <p><span>3</span>按 Playwright 扩展提示确认连接。</p>
      </div>
      <p className="hint"><Icon name="info" size={16}/>运行 npm run dev 打开本地总控台，可直接执行任务。</p>
    </>}
  </section>
}

function OverviewFields({ query, running, update, yesterday }: {
  query: OverviewQuery
  running: boolean
  update: (value: OverviewQuery) => void
  yesterday: string
}) {
  const change = (values: Partial<OverviewQuery>) => update({ ...query, ...values })
  function customDate() {
    const { preset, ...current } = query
    update({ ...current, ...(preset === '实时' ? recentDays(1) : {}) })
  }
  const from = query.from.replaceAll('-', '/')
  const to = query.to.replaceAll('-', '/')
  const range = query.preset === '实时' ? from + ' · 截至当前'
    : !from || !to ? '请选择起止日期' : from === to ? from : from + ' 至 ' + to

  return <>
    <fieldset disabled={running}>
      <legend>采集店铺</legend>
      <div className="shops">
        {shops.map(shop => <label key={shop ?? 'all'}>
          <input type="radio" name="shop" value={shop ?? ''} checked={query.shop === shop}
            onChange={() => change({ shop })}/>
          {shop ?? `全部 ${shopNames.length} 家店`}
        </label>)}
      </div>
    </fieldset>
    <fieldset disabled={running} aria-labelledby="date-label">
      <div className="dates-heading">
        <span id="date-label">查询日期</span>
        <span className="date-range" aria-live="polite">{range}</span>
      </div>
      <div className="presets">
        {overviewPresets.map(preset => <button key={preset} type="button"
          title={preset === '实时' ? '北京时间今天截至采集时的数据' : undefined}
          onClick={() => change({ preset, ...presetRange(preset) })} aria-pressed={query.preset === preset}>
          {preset}{preset === '实时' && <span aria-hidden="true" className="live-help">?</span>}
        </button>)}
        <button type="button" aria-pressed={!query.preset} onClick={customDate}>自定义</button>
      </div>
      {!query.preset && <div className="dates">
        <input aria-label="开始日期" type="date" required max={yesterday} value={query.from}
          onChange={e => change({ from: e.target.value })}/>
        <span>至</span>
        <input aria-label="结束日期" type="date" required max={yesterday} value={query.to}
          onChange={e => change({ to: e.target.value })}/>
      </div>}
    </fieldset>
    <fieldset disabled={running}>
      <legend>销售类型</legend>
      <div className="scopes">
        {scopes.map(scope => <label key={scope || 'all'}>
          <input type="radio" name="scope" checked={query.scope === scope} onChange={() => change({ scope })}/>
          <span>{scope ?? '全部类型'}</span>
        </label>)}
      </div>
    </fieldset>
  </>
}

function TaskPane({ model, source, autoScroll }: {
  model: ReturnType<typeof useTask>
  source?: TokenSource
  autoScroll: boolean
}) {
  const { query, state, kind, busy } = model
  const [feedback, setFeedback] = useState('')
  const status = taskStatus(state)
  const waiting = taskStatus(model.latest) === 'waiting'
  const running = !!busy
  let command = ''
  let invalid = ''
  try {
    command = commandFor(query)
  } catch (error) {
    invalid = (error as Error).message
  }

  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(''), 3500)
    return () => clearTimeout(timer)
  }, [feedback])

  function change(value: typeof query) {
    setFeedback('')
    model.change(value)
  }

  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(command)
      setFeedback('已复制命令')
    } catch {
      setFeedback('复制失败，请检查浏览器剪贴板权限')
    }
  }

  async function submit() {
    if (running || invalid) return
    if (!tasks) return copyCommand()
    setFeedback('')
    try {
      await model.start()
    } catch {
      setFeedback('任务启动失败，请检查运行状态后重试')
    }
  }

  const copied = feedback === '已复制命令'
  const icon = waiting ? 'pause' : tasks ? 'play' : copied ? 'check' : 'copy'
  let action = '执行任务'
  if (!tasks) action = copied ? feedback : '复制执行命令'
  else if (busy && busy !== kind) action = taskNames[busy] + (waiting ? '等待验证' : '正在执行')
  else if (waiting) action = statuses.waiting
  else if (running) action = '正在执行'
  else if (status === 'error' || status === 'partial') {
    action = query.kind ? '重新执行' : query.shop ? '重新执行本店' : `重新执行全部 ${shopNames.length} 家`
  }
  return <>
    <div className="workspace">
      <form className="panel config" onSubmit={event => { event.preventDefault(); void submit() }} noValidate>
        <header>
          <h2><Icon name="sliders" size={20}/>任务配置</h2>
          <div className="actions">
            {!desktop && tasks && <button type="button" className="text-button" disabled={!!invalid}
              onClick={copyCommand} aria-live="polite"><Icon name={copied ? 'check' : 'copy'} size={16}/>{copied ? '已复制' : '复制命令'}</button>}
            <button type="button" className="text-button" disabled={running}
              onClick={() => { setFeedback(''); model.reset() }}><Icon name="refresh" size={16}/>重置</button>
          </div>
        </header>
        {query.kind
          ? <RankingFields query={query} disabled={running} change={change}/>
          : <OverviewFields query={query} running={running} yesterday={model.yesterday} update={change}/>}
        <button className={waiting ? 'primary paused' : 'primary'} aria-disabled={running || !!invalid} type="submit" aria-live="polite">
          {status === 'running' ? <span className="spinner"/> : <Icon name={icon} size={17}/>}
          {action}
        </button>
        <div className="error" role="alert">{invalid || (!copied && feedback)}</div>
      </form>
      <Console state={state} command={command} source={source} industry={!!query.kind} autoScroll={autoScroll}/>
    </div>
    <Reports kind={kind} latest={state.reportId}/>
  </>
}

function App() {
  const model = useTask()
  const { area, board, kind, latest } = model
  const industry = area === 'industry'
  const [guide, setGuide] = useState(false)
  const [settings, setSettings] = useState(false)
  const scroll = useLogScroll()
  const [source, setSource] = useState<TokenSource>()

  useEffect(() => {
    if (!localWeb) return
    let active = true
    const refresh = () => connection('status').then(value => {
      if (active) setSource(value)
    }).catch(() => { if (active) setSource(undefined) })
    void refresh()
    window.addEventListener('focus', refresh)
    return () => { active = false; window.removeEventListener('focus', refresh) }
  }, [settings])

  return <>
    <header className="topbar">
      <div className="wrap">
        <div className="brand"><Mark/>电商罗盘</div>
        <div className="app-name">任务总控台</div>
        <Tabs label="采集业务" panel="business-panel" names={{ overview: taskNames.overview, industry: '行业与竞争' }}
          active={area} select={model.selectArea}/>
        <span className="mode"><Icon name={desktop ? 'monitor' : 'globe'} size={17}/>{desktop ? '桌面端' : tasks ? '本地 Web' : 'Web 端'}</span>
        <button className="text-button settings-button" aria-haspopup="dialog" onClick={() => setSettings(true)}>
          <Icon name="settings" size={17}/>系统设置
        </button>
        <button className="text-button guide-button" aria-label="使用指南" title="使用指南" onClick={() => setGuide(true)}>
          <Icon name="guide" size={17}/><span>使用指南</span>
        </button>
      </div>
    </header>
    <main className="wrap">
      <div id="business-panel" role="tabpanel" aria-labelledby={area + '-tab'}>
        {taskStatus(latest) === 'waiting'
          ? <VerificationNotice key={latest.waitId} waitId={latest.waitId} kind={latest.query?.kind ?? 'overview'}/>
          : <Banner industry={industry}/>}
        {industry && <Tabs label="榜单类型" panel="ranking-panel"
          names={{ product: taskNames.product, merchant: taskNames.merchant }}
          active={board} select={model.selectBoard}/>}
        <div className="task-content" id={industry ? 'ranking-panel' : undefined}
          role={industry ? 'tabpanel' : undefined} aria-labelledby={industry ? board + '-tab' : undefined}>
          <TaskPane key={kind} model={model} source={source} autoScroll={scroll.enabled}/>
        </div>
      </div>
    </main>
    {guide && <Guide industry={industry} close={() => setGuide(false)}/>}
    {settings && <SystemSettings scroll={scroll} source={source} update={setSource} close={() => setSettings(false)}/>}
  </>
}

createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>)

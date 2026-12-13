import { useEffect, useRef, useState } from 'react'
import { labels } from '../scripts/compass/metrics.mjs'
import { maxReportBytes, parseReport } from '../scripts/compass/preview.mjs'
import { rankingCategory, rankingTitles } from '../scripts/compass/ranking.mjs'
import { isSection, sections, sectionOptions } from '../scripts/compass/sections.mjs'
import { SectionPreview } from './SectionPreview'
import { Icon } from './art'
import { taskNames, type Report, type Summary, type TaskKind } from './runtime'
import { desktop, downloadReport, localWeb, tasks } from './taskClient'
import { Dialog } from './Dialog'

const stamp = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium',
})
function period({ from, to, preset }: { from: string; to: string; preset?: string }) {
  const dates = from === to ? from : from + ' 至 ' + to
  return preset ? preset + ' · ' + dates : dates
}
const fullMetricCount = Object.keys(labels).length

export function Guide({ kind, close }: { kind: TaskKind; close: () => void }) {
  const industry = kind === 'product' || kind === 'merchant'
  const section = isSection(kind) ? sections[kind] : null
  return <Dialog title="使用指南" close={close}>
    <div className="guide">
      <h3>准备 Chrome</h3>
      <p>在默认配置中安装 Playwright 扩展，登录抖店并确认当前账号有{industry ? '行业榜单' : '所选店铺的罗盘'}权限。{!desktop && '首次运行请在项目根目录执行 npm ci --prefix playwright-cli 安装依赖。'}</p>
      {localWeb && <p>在「系统设置 → 连接设置」中保存 Playwright 扩展的 Token。更换 Token 后请重新保存。自动配对允许 Playwright 访问已登录的浏览器会话，请仅在可信电脑上使用。</p>}
      {section ? <>
        <h3>{section.title}</h3>
        <p>{section.single ? '用当前登录店铺采集一次。支持行业类目的页面固定选女鞋，其他页面标注平台默认范围。'
          : '可选全部三店或单店。每个店铺单独保存报表，结束后自动恢复原店。'}</p>
        <p>选择统计周期和筛选条件后执行任务。报表日期以罗盘实际可用数据为准，分区可分别切换。</p>
        {section.periods.includes('大促') && <p>大促默认选择最近一场。可以输入活动名称中的关键词，匹配到多场时请填写更具体的名称。</p>}
        {['cards', 'cardTraffic'].includes(kind) && <p>商品卡指标保存在罗盘端。采集时会核对可用指标，缺少时补选并保存。</p>}
      </> : industry ? <>
        <h3>选择榜单和周期</h3>
        <p>行业类目固定为「{rankingCategory}」，只选到第三级。商品榜单默认选「实时」，商家榜单默认选「近7天」。两张榜单各取前 200 名，其他筛选沿用罗盘默认设置。</p>
        <p>每次只用当前账号采集一张榜单，不切换店铺。</p>
      </> : <>
        <h3>选择采集范围</h3>
        <p>默认依次采集三家店，也可单选一家。「全店」指单家店的全部销售。</p>
        <p>默认选择「近1天」。「实时」查询今天截至采集时的数据，其他快捷周期以罗盘最近发布的数据日期为准。</p>
        <p>点击「自定义」可编辑起止日期。自定义日期含首尾两天，最多 31 天，最晚为北京时间昨天。跨日返回区间汇总。选「全部类型」会依次采集全店、自营和合作。</p>
      </>}
      <h3>执行任务</h3>
      <p>{tasks ? '点击「执行任务」。' : '复制执行命令，在项目根目录的终端中运行。'}如 Chrome 弹出配对页面，请在扩展中确认连接。</p>
      {industry || section ? <p>运行期间请保持罗盘页面打开，请勿手动切店或更改筛选条件。</p> : <>
        <p>采集每家店前，程序会先检查罗盘的「指标配置」。若未选齐 {fullMetricCount} 项，程序会保留已选项，补选缺少的指标并保存。保存会更新该店在罗盘中的指标配置。</p>
        <p>确认选齐后，程序会按所选周期和销售类型采集。运行期间请勿手动切店或更改筛选条件。正常结束后程序会恢复原店并断开连接。</p>
      </>}
      {!section && <p>程序优先读取所选周期的页面响应。只有页面未发出对应请求时，才会切换到其他周期，再用该请求补取目标周期的数据。{industry && '拿到首页数据后，程序会依次读取剩余页。'}</p>}
      <p>遇到滑块验证时，请在 Chrome 中手动完成。等待不限时，系统核对{industry ? '当前账号' : '店铺'}后继续采集。{localWeb && '点击「结束等待」可停止任务，已保存的报表会保留。'}</p>
      <h3>查看结果</h3>
      <p>报表保存在本机 SQLite 数据库。{desktop ? '在历史报表中查看数据，或点击文件夹图标导出 JSON 和 CSV。' : tasks ? '在历史报表中查看数据或下载 CSV。' : '运行 npm run compass -- --export 报表编号 导出文件，选择 report.json 即可在本地预览。'}</p>
      {section ? <p>每个页面单独显示历史。选择报表分区查看明细，CSV 包含各分区的数据，JSON 保留明细结构和本次筛选条件。</p> : industry ? <p>商品榜单与商家榜单分别保存和显示历史报表。预览时可横向滚动查看全部列。</p> : <>
        <p>每家店的报表独立保存。如果部分店铺采集失败，可单选对应店铺重试。</p>
        <p>报表显示实际采集的指标数量，同一指标在多个销售类型中只计一次。金额单位为元，未选的指标或空值显示为「—」。请妥善保管店铺数据。</p>
      </>}
    </div>
  </Dialog>
}

export function Reports({ latest, kind }: { latest?: string; kind: TaskKind }) {
  const [history, setHistory] = useState<Summary[]>([])
  const [preview, setPreview] = useState<Report>()
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [loading, setLoading] = useState(!!tasks)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!tasks) return
    let active = true
    setLoading(true)
    setError('')
    tasks.listReports(kind).then(list => {
      if (active) setHistory(list)
    }).catch(() => {
      if (active) setError('无法读取历史报表，请检查本地数据库及访问权限。')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [refresh, latest, kind])

  async function importReport(file: File) {
    setError('')
    try {
      if (file.size > (isSection(kind) ? 128 * 1024 * 1024 : maxReportBytes)) throw new Error()
      setPreview(parseReport(JSON.parse(await file.text())))
    } catch {
      setError('无法读取报表，请选择任务生成的完整 report.json 文件。')
    }
  }

  async function view({ id, shop }: Summary, file?: 'csv' | 'json' | 'folder') {
    if (!tasks) return
    setError('')
    try {
      if (!file) setPreview(await tasks.readReport(id))
      else if (desktop) await desktop.openFolder(id)
      else if (file !== 'folder') await downloadReport(id, file, shop)
    } catch {
      setError(file && desktop ? '导出失败，请检查导出目录权限和已有文件。' : '无法读取报表，请刷新列表后重试。')
    }
  }

  return <section className="panel history">
    <header>
      <h2><Icon name={tasks ? 'history' : 'folder'} size={20}/>{tasks ? '历史报表' : '本地报表'}
        {tasks && <span className="count">{history.length}</span>}
      </h2>
      {tasks && <div className="actions">
        {!desktop && <button className="text-button" onClick={() => fileInput.current?.click()}>
          <Icon name="upload" size={16}/>打开 JSON
        </button>}
        <button className="text-button" disabled={loading} onClick={() => setRefresh(n => n + 1)}>
          <Icon name="refresh" size={16}/>刷新
        </button>
      </div>}
    </header>
    {error && <p role="alert" className="error">{error}</p>}
    {!desktop && <input type="file" accept=".json,application/json" hidden ref={fileInput} onChange={e => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void importReport(file)
      }}/>}
    {!tasks ? <div className="import">
      <span className="file-icon"><Icon name="report" size={25}/></span>
      <strong>预览{taskNames[kind]}报表</strong>
      <button className="secondary" onClick={() => fileInput.current?.click()}><Icon name="upload" size={16}/>选择文件</button>
    </div> : !history.length ?
      <div className="empty"><Icon name="folder" size={24}/>{loading ? '正在读取报表…' : '暂无报表'}</div>
      : <div className="table-scroll" tabIndex={0}>
        <table aria-label="历史报表">
          <thead><tr><th>店铺</th><th>采集时间（北京）</th><th>查询日期</th>
            {kind === 'overview' ? <><th>销售类型</th><th>指标数</th></> : isSection(kind)
              ? <><th>采集条件</th><th>数据量</th></> : <><th>统计周期</th><th>榜单条数</th></>}
            <th>操作</th>
          </tr></thead>
          <tbody>{history.map(row => <tr key={row.id}>
            <th scope="row">{row.shop ?? '未记录'}</th>
            <td>{stamp.format(new Date(row.fetchedAt))}</td>
            <td>{period(row)}</td>
            {'format' in row
              ? <><td className="history-filters">{[row.period, ...sectionOptions(row.kind, row.filters, row.period).fields
                  .filter(f => !f.options.length || row.kind === 'review' || !['不限', '全部'].includes(row.filters[f.key]))
                  .map(f => row.filters[f.key]).filter(Boolean)].join(' · ')}</td>
                <td>{row.sectionCount} 个分区 · {row.rowCount} 行</td></>
              : 'kind' in row ? <><td>{row.period}</td><td>{row.rowCount} 条</td></>
              : <><td>{row.scopes.join('、')}</td><td>{row.metricCount ?? fullMetricCount} 项</td></>}
            <td><div className="actions">
              <button className="text-button" onClick={() => view(row)}>查看报表</button>
              {desktop ? <button className="icon-button" title="导出并打开文件夹" aria-label="导出并打开文件夹"
                onClick={() => view(row, 'folder')}><Icon name="folder"/></button>
                : <>
                  <button className="text-button" onClick={() => view(row, 'csv')}><Icon name="download" size={16}/>下载 CSV</button>
                  {'format' in row && <button className="text-button" onClick={() => view(row, 'json')}>下载 JSON</button>}
                </>}
            </div></td>
          </tr>)}</tbody>
        </table>
      </div>}
    {preview && <ReportPreview preview={preview} close={() => setPreview(undefined)}/>}
  </section>
}

function ReportPreview({ preview, close }: { preview: Report; close: () => void }) {
  if ('format' in preview) return <SectionPreview report={preview} close={close}/>
  const ranking = 'kind' in preview
  const title = taskNames[ranking ? preview.kind : 'overview']
  return <Dialog title={title + '报表'} close={close}>
    <div className="summary">
      <strong>{preview.shop ?? '店铺未记录'}</strong>
      {ranking && <><span>{preview.category}</span><span>{rankingTitles[preview.kind]} · {preview.period}</span></>}
      <span>{period(preview)}</span>
      <span>{ranking ? preview.rowCount + ' 条' : '金额（元）'}</span>
    </div>
    <div className="table-scroll" tabIndex={0}>
      <table className={ranking ? 'rankings' : 'metrics'} aria-label={ranking ? title : '经营指标'}>
        <thead><tr>
          <th>{ranking ? '排名' : preview.rows.length + ' 项指标'}</th>
          {(ranking ? preview.columns : preview.scopes).map(name => <th key={name}>{name}</th>)}
        </tr></thead>
        <tbody>{preview.rows.map(row => <tr key={row.label}>
          <th scope="row">{row.label}</th>
          {row.values.map((value, i) => <td key={i}>{value || '—'}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </Dialog>
}

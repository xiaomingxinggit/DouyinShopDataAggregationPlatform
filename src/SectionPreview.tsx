import { useState } from 'react'
import { sectionOptions } from '../scripts/compass/sections.mjs'
import { Dialog } from './Dialog'
import { taskNames, type Report } from './runtime'

type SectionReport = Extract<Report, { format: 'sections' }>
const pageSize = 50

export function SectionPreview({ report, close }: { report: SectionReport; close: () => void }) {
  const [index, setIndex] = useState(0)
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const table = report.rows[index]
  const term = search.trim().toLowerCase()
  const items = term ? table.items.filter(row => row.some(value => value.toLowerCase().includes(term))) : table.items
  const max = Math.max(1, Math.ceil(items.length / pageSize))
  const from = table.from ?? report.from
  const to = table.to ?? report.to
  const options = sectionOptions(report.kind, report.filters, report.period)
  return <Dialog title={taskNames[report.kind] + '报表'} close={close}>
    <div className="summary">
      <strong>{report.shop}</strong>
      <span>{report.period === '日历默认月份' && '采集日 '}{from}{to !== from && ' 至 ' + to}</span>
      {report.category && <span>{report.category}</span>}
      {options.fields.map(({ key, label }) => report.filters[key] && <span key={key}>{label} · {report.filters[key]}</span>)}
    </div>
    {report.warnings?.length > 0 && <p className="report-warning">{report.warnings.join('。')}</p>}
    <div className="section-toolbar">
      <label>报表分区
        <select value={index} onChange={e => { setIndex(Number(e.target.value)); setPage(0); setSearch('') }}>
          {report.rows.map((section, i) => <option value={i} key={i}>
            {section.title}（{section.items.length}）
          </option>)}
        </select>
      </label>
      <input type="search" placeholder="搜索当前分区" aria-label="搜索当前分区" value={search}
        onChange={e => { setSearch(e.target.value); setPage(0) }}/>
    </div>
    {!items.length ? <div className="empty">{term ? '未找到匹配的数据' : '暂无数据'}</div>
      : <div key={index + '-' + page} className="table-scroll" tabIndex={0}>
        <table className="section-table" aria-label={table.title}>
          <thead><tr>{table.columns.map((label, i) => <th scope="col" key={i}>{label}</th>)}</tr></thead>
          <tbody>{items.slice(page * pageSize, (page + 1) * pageSize).map((row, i) =>
            <tr key={i}>{row.map((text, j) => j ? <td key={j}>{text || '—'}</td>
              : <th scope="row" key={j}>{text || '—'}</th>)}</tr>)}</tbody>
        </table>
      </div>}
    <div className="section-pager">
      <span role="status">共 {items.length} 行 · {page + 1} / {max} 页</span>
      <button type="button" className="text-button" disabled={!page} onClick={() => setPage(page - 1)}>上一页</button>
      <button type="button" className="text-button" disabled={page + 1 >= max} onClick={() => setPage(page + 1)}>下一页</button>
    </div>
  </Dialog>
}

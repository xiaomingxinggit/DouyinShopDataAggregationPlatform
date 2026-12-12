const paths = {
  settings: 'M9.6 3.3 10 2h4l.4 1.3a2.6 2.6 0 0 0 3.3 1.9l1.3-.4 2 3.5-1 .9a3.7 3.7 0 0 0 0 5.6l1 .9-2 3.5-1.3-.4a2.6 2.6 0 0 0-3.3 1.9L14 22h-4l-.4-1.3a2.6 2.6 0 0 0-3.3-1.9L5 19.2l-2-3.5 1-.9a3.7 3.7 0 0 0 0-5.6l-1-.9 2-3.5 1.3.4a2.6 2.6 0 0 0 3.3-1.9ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z',
  bell: 'M6 9a6 6 0 1 1 12 0c0 5 2 5 2 8H4c0-3 2-3 2-8Zm4 11a2.5 2.5 0 0 0 4 0',
  key: 'M14 3a7 7 0 1 1-1 13.9L10 20H7v2H2v-5l6-6A7 7 0 0 1 14 3Zm3 5h.01',
  guide: 'M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14',
  monitor: 'M4 4h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V6q0-2 2-2Zm8 14v3m-4 0h8',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2q-9 10 0 20 9-10 0-20Z',
  sliders: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  terminal: 'm4 6 6 6-6 6m9 0h7',
  history: 'M3 12a9 9 0 1 1 2 5.7M3 5v7h6m3-5v5l3 2',
  refresh: 'M20 11a8 8 0 1 0-1.6 6M20 5v6h-6',
  copy: 'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM15 5V4q0-2-2-2H4Q2 2 2 4v9q0 2 2 2h1',
  play: 'M6 4.7a1.3 1.3 0 0 1 2-1.1l12 7.3a1.3 1.3 0 0 1 0 2.2L8 20.4a1.3 1.3 0 0 1-2-1.1z',
  pause: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 8v8m6-8v8',
  check: 'm4 12 5 5 11-11',
  close: 'm6 6 12 12M6 18 18 6',
  folder: 'M2 8V6q0-2 2-2h6l3 3h7q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V8Zm0 2h20',
  upload: 'M12 15V3m-5 5 5-5 5 5M4 14v5q0 2 2 2h12q2 0 2-2v-5',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Zm-10-1v5m0-9v.4',
  report: 'M6 3h8l5 5v11q0 2-2 2H6q-2 0-2-2V5q0-2 2-2Zm7 0v6h6m-11 7v-2m4 2v-5m3 5v-3',
  chart: 'M4 20v-8m7 8V4m7 16V9',
}

export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill={name === 'play' ? 'currentColor' : 'none'}
    stroke="currentColor" strokeWidth={name === 'chart' ? 2.8 : 1.8} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>
}

export function Mark() {
  return <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
    <path d="M3 16 16 9l13 7v7l-13 7-13-7Z" fill="#064eac"/>
    <path d="M3 16 16 9l13 7-13 7Z" fill="#8ad5ff"/>
    <path d="M3 9 16 2l13 7v5l-13 7-13-7Z" fill="#1479e8"/>
    <path d="M3 9 16 2l13 7-13 7Z" fill="#44b1ff"/>
    <path d="M16 16 29 9v5l-13 7Z" fill="#0059c7"/>
    <path d="M3 9 16 16l13-7m-13 7v5" fill="none" stroke="#fff" strokeWidth="1.4"/>
  </svg>
}

export function Banner({ industry }: { industry: boolean }) {
  return <section className="banner" aria-label="当前任务">
    <div>
      <h1>{industry ? '行业与竞争' : '经营概况采集'}</h1>
      <div className="metadata">
        <span><svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24">
          <rect width="24" height="24" rx="6" fill="#14151b"/>
          <path id="note" d="M13 4h2.8a4.7 4.7 0 0 0 4.4 4.5v2.9a7.5 7.5 0 0 1-4.4-1.5v5.3A5.25 5.25 0 1 1 11 10v3a2.4 2.4 0 1 0 2 2.3Z" fill="#ff2554" transform="translate(.15 .65)"/>
          <use href="#note" x="-1.4" y="-1.4" style={{filter:'brightness(0) invert(85%) sepia(55%) saturate(1000%) hue-rotate(115deg)'}}/>
          <path d="M12.5 4H15a5 5 0 0 0 4.4 4.5v2.2a7 7 0 0 1-4.5-1.5V15a5 5 0 1 1-4.8-5v2.6a2.5 2.5 0 1 0 2.4 2.4Z" fill="#fff"/>
        </svg>抖音电商罗盘</span>
        <span><Icon name="chart" size={16}/>{industry ? '女鞋榜单' : '48 项指标'}</span>
        <span><Icon name="report" size={17}/>SQLite 归档</span>
      </div>
    </div>
    <svg className="illustration" viewBox="0 0 500 150" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="floor" x2="0.9" y2="1">
          <stop stopColor="#fff"/><stop offset="1" stopColor="#bbdeff"/>
        </linearGradient>
        <linearGradient id="edge" x2="1" y2="0">
          <stop stopColor="#8bc8ff"/><stop offset=".5" stopColor="#eefaff"/><stop offset="1" stopColor="#67adf5"/>
        </linearGradient>
        <linearGradient id="front" x2=".25" y2="1">
          <stop stopColor="#52c4ff"/><stop offset="1" stopColor="#117ceb"/>
        </linearGradient>
        <linearGradient id="side" x2=".25" y2="1">
          <stop stopColor="#157aee"/><stop offset="1" stopColor="#054bb9"/>
        </linearGradient>
        <linearGradient id="shine" x2="1" y2="1">
          <stop stopColor="white"/><stop offset="1" stopColor="#54b4ff"/>
        </linearGradient>
        <pattern id="dots" width="19" height="19" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1" fill="#68b4ee" opacity=".5"/>
        </pattern>
        <filter id="shadow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="7"/>
        </filter>
        <path id="plate" d="M195 86Q188 82 195 78L275 37Q283 33 291 37L370 76Q378 80 370 84L290 125Q282 129 274 125Z"/>
      </defs>
      <rect x="86" width="420" height="150" fill="url(#dots)"/>
      {Array.from({ length: 14 }, (_, i) => <path key={i}
        d={`M0 ${135+i*3} Q95 ${4+i*6} 238 ${78+i*3} T526 ${8+i*7}`}
        stroke="#79bdf4" opacity=".32" strokeWidth=".85" />)}
      <use href="#plate" y="19" fill="#1879da" opacity=".38" filter="url(#shadow)"/>
      <use href="#plate" y="12" fill="#72b7f5" stroke="white"/>
      <use href="#plate" y="9" fill="url(#floor)" stroke="white"/>
      <use href="#plate" y="4" fill="url(#edge)"/>
      <use href="#plate" fill="url(#floor)" stroke="white" strokeWidth="1.5"/>
      <path d="M209 83l74 37 73-38" stroke="#fff" opacity=".9"/>
      {[[251,93,29],[284,91,49],[317,87,67],[188,43,10],[389,94,12],[361,25,7]].map(([x,y,h],i) => {
        const w = i < 3 ? 16 : h * .91
        return <g key={x} transform={`translate(${x},${y-h})`} opacity={[.55,.78,1,.6,.7,.4][i]} strokeLinejoin="round">
          <path d={`M${-w} 0 0 ${w/2}v${h}l${-w} ${-w/2}Z`} fill="url(#front)"/>
          <path d={`M0 ${w/2} ${w} 0v${h}l${-w} ${w/2}Z`} fill="url(#side)"/>
          <path d={`M${-w} 0 0 ${-w/2} ${w} 0 0 ${w/2}Z`} fill="url(#shine)" stroke="white" strokeWidth=".65"/>
          <path d={`M0 ${w/2}v${h}`} stroke="white" opacity=".45"/>
        </g>
      })}
    </svg>
  </section>
}

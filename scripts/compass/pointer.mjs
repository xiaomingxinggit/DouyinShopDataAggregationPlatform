// 这两个函数会序列化到罗盘临时页中。指针只展示操作，实际输入由 Playwright 发送。
export function installPointer(scope) {
  const origin = typeof scope === 'string' ? scope : scope.origin
  const paths = typeof scope === 'string' ? ['/shop', '/shop/chance/merchandise-shop-rank', '/shop/chance/merchandise-product-rank'] : [scope.path]
  if (window !== window.top || location.origin !== origin || !paths.includes(location.pathname)) return

  function mount() {
    if (document.querySelector('[data-compass-pointer]')) return
    // 蓝光固定在视口四边。指针单独平移，整层不参与页面布局、命中测试或键盘导航。
    const frame = document.createElement('div')
    frame.dataset.compassGlow = ''
    frame.setAttribute('aria-hidden', 'true')
    frame.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;' +
      'border-radius:7px;outline:2px solid transparent;outline-offset:-2px;' +
      'box-shadow:inset 0 0 0 2px #147aff,inset 0 0 0 3px rgba(110,211,255,.78),' +
      'inset 0 0 10px 3px rgba(0,141,255,.44),inset 0 0 32px 5px rgba(0,103,255,.17)'
    // 细边常亮，只改变较宽的柔光层透明度，避免整页重绘或让指针一起变暗。
    const glow = document.createElement('div')
    glow.style.cssText = 'position:absolute;inset:0;border-radius:inherit;pointer-events:none;opacity:.55;' +
      'box-shadow:inset 0 0 17px 4px rgba(0,161,255,.55),inset 0 0 44px 7px rgba(0,101,255,.45)'
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
    let breathing
    function updateGlow() {
      breathing?.cancel()
      if (reducedMotion.matches) return
      breathing = glow.animate([{ opacity: .08 }, { opacity: 1 }], {
        duration: 2200, easing: 'ease-in-out', direction: 'alternate', iterations: Infinity,
      })
    }
    const host = document.createElement('div')
    host.dataset.compassPointer = ''
    host.style.cssText = 'all:initial;position:fixed;top:0;left:0;pointer-events:none;' +
      'width:21px;height:21px;transform:translate3d(calc(50vw - 3px),calc(50vh - 3px),0)'
    const root = host.attachShadow({ mode: 'open' })
    const halo = document.createElement('div')
    halo.style.cssText = 'position:absolute;left:-54px;top:-52px;width:122px;height:122px;' +
      'background:radial-gradient(circle closest-side,rgba(139,62,239,.41),rgba(139,62,239,.31) 23%,' +
      'rgba(139,62,239,.13) 50%,rgba(139,62,239,.035) 73%,transparent 100%)'
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 26 26')
    svg.style.cssText = 'position:relative;width:100%;height:100%;transform-origin:3px 3px'
    const arrow = document.createElementNS(svg.namespaceURI, 'path')
    arrow.setAttribute('d', 'M2.3 5.4Q1.3 1 5.7 2.3L21.6 7.8C24.6 8.8 24.6 12 21.7 13.1L16.7 15.1Q15.6 15.5 15.2 16.7L13.1 22C12 25.1 8.6 24.9 7.7 21.8Z')
    arrow.setAttribute('fill', '#080808')
    arrow.setAttribute('stroke', '#f5f5f5')
    arrow.setAttribute('stroke-width', '2.2')
    svg.append(arrow)
    root.append(halo, svg)
    frame.append(glow, host)
    document.documentElement.append(frame)
    updateGlow()
    reducedMotion.addEventListener('change', updateGlow)
    // 只在真实按下时轻微收缩，不隐藏或替换指针。
    document.addEventListener('pointerdown', event => {
      if (event.isTrusted && !reducedMotion.matches) {
        svg.animate([{ transform: 'scale(1)' }, { transform: 'scale(.84)' }, { transform: 'scale(1)' }], 210)
      }
    }, true)
  }

  if (document.documentElement) mount()
  else {
    const observer = new MutationObserver(() => {
      if (!document.documentElement) return
      observer.disconnect()
      mount()
    })
    observer.observe(document, { childList: true })
  }
}

export async function movePointer(node) {
  const host = document.querySelector('[data-compass-pointer]')
  if (!host) throw new Error('pointer')
  // 控件可能部分位于视口外，Playwright 会点击可见区域中心。
  function position() {
    const rect = node.getBoundingClientRect()
    const x = (Math.max(rect.left, 0) + Math.min(rect.right, innerWidth)) / 2
    const y = (Math.max(rect.top, 0) + Math.min(rect.bottom, innerHeight)) / 2
    // 缩窗后指针仍留在视口内。当前目标紧贴边缘时，优先将箭头尖端对准点击点。
    const left = 'min(' + (x - 3) + 'px,100vw - ' + Math.min(21, innerWidth - x + 3) + 'px)'
    const top = 'min(' + (y - 3) + 'px,100vh - ' + Math.min(21, innerHeight - y + 3) + 'px)'
    return { x, y, transform: 'translate3d(' + left + ',' + top + ',0)' }
  }
  const from = host.getBoundingClientRect()
  const to = position()
  const distance = Math.hypot(to.x - from.left - 3, to.y - from.top - 3)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  if (distance < 1 || reduced) {
    host.style.transform = to.transform
    return
  }
  const movement = host.animate([{ transform: host.style.transform }, { transform: to.transform }], {
    duration: Math.min(780, 300 + distance * .4), easing: 'cubic-bezier(.35,0,.2,1)', fill: 'both',
  })
  try {
    await movement.finished
    host.style.transform = position().transform
  } finally {
    movement.cancel()
  }
}

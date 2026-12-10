/**
 * Inkstone 图标 · 方向 A 精修（第二轮）
 * 同一构图，四个参数组合：缝宽、纸角圆角、整体外扩。
 * 运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron design/icon/sketches/refine.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const INK = '#141310'
const PAPER = '#F2EDE1'
const LIGHT_BG = '#F5F3EE'
const DARK_BG = '#23211C'
const S = 1024
const R = 224

function roundedPoly(pts, r) {
  if (!r) return 'M ' + pts.map((p) => `${p[0]} ${p[1]}`).join(' L ') + ' Z'
  const n = pts.length
  let d = ''
  for (let i = 0; i < n; i += 1) {
    const p0 = pts[(i + n - 1) % n]
    const p1 = pts[i]
    const p2 = pts[(i + 1) % n]
    const l1 = Math.hypot(p0[0] - p1[0], p0[1] - p1[1])
    const l2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
    const v1 = [(p0[0] - p1[0]) / l1, (p0[1] - p1[1]) / l1]
    const v2 = [(p2[0] - p1[0]) / l2, (p2[1] - p1[1]) / l2]
    const ang = Math.acos(Math.max(-1, Math.min(1, v1[0] * v2[0] + v1[1] * v2[1])))
    const t = Math.min(r / Math.tan(ang / 2), l1 / 2, l2 / 2)
    const a = [p1[0] + v1[0] * t, p1[1] + v1[1] * t]
    const b = [p1[0] + v2[0] * t, p1[1] + v2[1] * t]
    d += `${i === 0 ? 'M' : ' L'} ${a[0].toFixed(2)} ${a[1].toFixed(2)} Q ${p1[0]} ${p1[1]} ${b[0].toFixed(2)} ${b[1].toFixed(2)}`
  }
  return d + ' Z'
}

function pages({ seam, round, grow }) {
  const k = seam * Math.SQRT1_2
  const bigEdge = S - k
  const smallEdge = S + k
  const B = { x0: 217 - grow, y0: 172 - grow, x1: 557 + grow, y1: 652 + grow }
  const P = { x0: 507 - grow, y0: 452 - grow, x1: 807 + grow, y1: 852 + grow }
  const big = [
    [B.x0, B.y0],
    [B.x1, B.y0],
    [B.x1, bigEdge - B.x1],
    [bigEdge - B.y1, B.y1],
    [B.x0, B.y1],
  ]
  const small = [
    [smallEdge - P.y0, P.y0],
    [P.x1, P.y0],
    [P.x1, P.y1],
    [P.x0, P.y1],
    [P.x0, smallEdge - P.x0],
  ]
  return `<path fill="${PAPER}" d="${roundedPoly(big, round)}"/><path fill="${PAPER}" d="${roundedPoly(small, round)}"/>`
}

const variants = [
  { id: 'A1', name: '缝 26 · 直角', note: '第一轮原样：缝太细，256px 下两块几乎粘在一起。', opts: { seam: 26, round: 0, grow: 0 } },
  { id: 'A2', name: '缝 40 · 直角', note: '只加宽墨缝。缝在 256px 下已经读得出来。', opts: { seam: 40, round: 0, grow: 0 } },
  { id: 'A3', name: '缝 40 · 圆角 26', note: '纸角加一点圆，纸感更软，也和外面的圆角底更搭。', opts: { seam: 40, round: 26, grow: 0 } },
  { id: 'A4', name: '缝 48 · 圆角 26 · 外扩 20', note: '整体再大一圈、缝再宽一档：留给小尺寸的余量最多。', opts: { seam: 48, round: 26, grow: 20 } },
]

function svgFor(v, size, bg) {
  const seam = size <= 16 ? Math.max(v.opts.seam, 84) : size <= 32 ? Math.max(v.opts.seam, 64) : size <= 48 ? Math.max(v.opts.seam, 52) : v.opts.seam
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
    <rect width="${S}" height="${S}" fill="${bg}"/>
    <rect width="${S}" height="${S}" rx="${R}" ry="${R}" fill="${INK}"/>
    ${pages({ ...v.opts, seam })}
  </svg>`
}

function pageFor(svg) {
  return `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;padding:0;overflow:hidden;background:transparent;line-height:0}svg{display:block}</style>${svg}`,
  )}`
}

async function render(win, v, size, bg) {
  win.setContentSize(Math.max(size, 240), Math.max(size, 240))
  await win.loadURL(pageFor(svgFor(v, size, bg)))
  await new Promise((r) => setTimeout(r, 90))
  const shot = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
  const img = shot.getSize().width === size ? shot : shot.resize({ width: size, height: size, quality: 'best' })
  return img.toPNG().toString('base64')
}

app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 500, height: 500, show: false, frame: false, useContentSize: true })

  const cells = []
  for (const v of variants) {
    const bigLight = await render(win, v, 400, LIGHT_BG)
    const bigDark = await render(win, v, 400, DARK_BG)
    const smalls = []
    for (const size of [64, 48, 32, 24, 16]) {
      const b64 = await render(win, v, size, LIGHT_BG)
      smalls.push(`<img src="data:image/png;base64,${b64}" style="width:${size}px;height:${size}px">`)
    }
    cells.push(`
      <div class="cell">
        <div class="head"><b>${v.id}</b> ${v.name}</div>
        <div class="row">
          <img class="big" src="data:image/png;base64,${bigLight}">
          <img class="big" src="data:image/png;base64,${bigDark}">
        </div>
        <div class="row small">${smalls.join('')}</div>
        <div class="note">${v.note}</div>
      </div>`)
  }

  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;padding:18px;background:#E9E6DE;font:13px "Microsoft YaHei",system-ui;color:#1B1A18}
    .title{font-size:16px;font-weight:700;margin-bottom:4px}
    .sub{font-size:11px;color:#6B6558;margin-bottom:12px}
    .grid{display:grid;grid-template-columns:1fr;gap:14px}
    .cell{background:#FBFAF6;padding:10px}
    .head{margin-bottom:8px;font-size:13px}
    .head b{display:inline-block;width:26px;color:#B08542}
    .row{display:flex;gap:8px;align-items:center}
    .big{width:400px;height:400px;display:block}
    .small{margin-top:8px;height:68px;gap:14px}
    .note{margin-top:8px;font-size:11px;color:#6B6558;line-height:1.45}
  </style>
  <div class="title">Inkstone 图标 · 方向 A 精修</div>
  <div class="sub">每组两张 400px：左浅色桌面、右深色桌面；下方依次是 64 / 48 / 32 / 24 / 16px 实际大小（48px 以下按目标尺寸加宽墨缝）</div>
  <div class="grid">${cells.join('')}</div>`

  win.setContentSize(900, 2160)
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  await new Promise((r) => setTimeout(r, 300))
  const out = await win.webContents.capturePage()
  const file = path.join(__dirname, 'refine-01.png')
  fs.writeFileSync(file, out.toPNG())
  console.log('sheet', JSON.stringify(out.getSize()), file)
  app.quit()
})

/**
 * Inkstone 图标 · 方向 A 构图对比（第三轮）
 * 变量：两页是否等大、两个斜切角是否对称、整体大小。
 * 运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron design/icon/sketches/refine2.cjs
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

/** 两页共用一个外框：左上角给大页，右下角给小页，中缝是 45° 墨缝 */
function pages({ big, small, box, seam, round }) {
  const k = seam * Math.SQRT1_2
  const bigEdge = S - k
  const smallEdge = S + k
  const b = { x0: box.x0, y0: box.y0, x1: box.x0 + big[0], y1: box.y0 + big[1] }
  const p = { x1: box.x1, y1: box.y1, x0: box.x1 - small[0], y0: box.y1 - small[1] }
  const bigPts = [
    [b.x0, b.y0],
    [b.x1, b.y0],
    [b.x1, bigEdge - b.x1],
    [bigEdge - b.y1, b.y1],
    [b.x0, b.y1],
  ]
  const smallPts = [
    [smallEdge - p.y0, p.y0],
    [p.x1, p.y0],
    [p.x1, p.y1],
    [p.x0, p.y1],
    [p.x0, smallEdge - p.x0],
  ]
  const bigLeg = b.x1 + b.y1 - bigEdge
  const smallLeg = smallEdge - (p.x0 + p.y0)
  return {
    leg: [Math.round(bigLeg), Math.round(smallLeg)],
    svg: `<path fill="${PAPER}" d="${roundedPoly(bigPts, round)}"/><path fill="${PAPER}" d="${roundedPoly(smallPts, round)}"/>`,
  }
}

const BOX = { x0: 197, y0: 152, x1: 827, y1: 872 }
const BOX_L = { x0: 187, y0: 142, x1: 837, y1: 882 }

const variants = [
  {
    id: 'V1',
    name: '主次页 · 斜切一大一小',
    note: '大页 360×500、小页 320×470：大小有主次，但两个斜切角差得多，大页像一面旗。',
    opts: { big: [360, 500], small: [320, 470], box: BOX, seam: 44, round: 26 },
  },
  {
    id: 'V2',
    name: '主次页 · 斜切对称',
    note: '大页 360×470、小页 320×500：把大页压矮、小页拉高，两个斜切角几乎一样，缝读起来更干净。',
    opts: { big: [360, 470], small: [320, 500], box: BOX, seam: 44, round: 26 },
  },
  {
    id: 'V3',
    name: '等大页',
    note: '两页都是 350×486：同一页的「稿」与「定稿」，斜切完全对称。最安静，也最像一对。',
    opts: { big: [350, 486], small: [350, 486], box: BOX, seam: 44, round: 26 },
  },
  {
    id: 'V4',
    name: '等大页 · 再大一圈',
    note: '两页 364×506、外框再放大 10：留给小尺寸的余量最多，16px 也分得开。',
    opts: { big: [364, 506], small: [364, 506], box: BOX_L, seam: 48, round: 30 },
  },
]

function svgFor(v, size, bg) {
  const seam = size <= 16 ? Math.max(v.opts.seam, 84) : size <= 32 ? Math.max(v.opts.seam, 64) : size <= 48 ? Math.max(v.opts.seam, 52) : v.opts.seam
  const built = pages({ ...v.opts, seam })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
    <rect width="${S}" height="${S}" fill="${bg}"/>
    <rect width="${S}" height="${S}" rx="${R}" ry="${R}" fill="${INK}"/>
    ${built.svg}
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
    const leg = pages(v.opts).leg
    cells.push(`
      <div class="cell">
        <div class="head"><b>${v.id}</b> ${v.name}<span class="leg">斜切角 ${leg[0]} / ${leg[1]}</span></div>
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
    .leg{margin-left:10px;font-size:11px;color:#8A8372}
    .row{display:flex;gap:8px;align-items:center}
    .big{width:400px;height:400px;display:block}
    .small{margin-top:8px;height:68px;gap:14px}
    .note{margin-top:8px;font-size:11px;color:#6B6558;line-height:1.45}
  </style>
  <div class="title">Inkstone 图标 · 构图对比</div>
  <div class="sub">每组两张 400px：左浅色桌面、右深色桌面；下方依次是 64 / 48 / 32 / 24 / 16px 实际大小（48px 以下按目标尺寸加宽墨缝）</div>
  <div class="grid">${cells.join('')}</div>`

  win.setContentSize(900, 2160)
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  await new Promise((r) => setTimeout(r, 300))
  const out = await win.webContents.capturePage()
  const file = path.join(__dirname, 'refine-02.png')
  fs.writeFileSync(file, out.toPNG())
  console.log('sheet', JSON.stringify(out.getSize()), file)
  app.quit()
})

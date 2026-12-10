/**
 * Inkstone 图标 · 概念草图（第一轮）
 * 256px 定形 + 48/32/16 存活检查，浅色/深色桌面各看一遍。
 * 运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron design/icon/sketches/sketch.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const INK = '#141310'
const PAPER = '#F2EDE1'
const PURPLE = '#412f7e'
const LIGHT_BG = '#F5F3EE'
const DARK_BG = '#23211C'

const S = 1024
const R = 224

/** A · 两页之间：大页在左上、小页在右下，中间留一道 45° 墨缝 */
function pages(seam, paper) {
  const k = seam * Math.SQRT1_2
  const bigEdge = S - k
  const smallEdge = S + k
  const B = { x0: 217, y0: 172, x1: 557, y1: 652 }
  const P = { x0: 507, y0: 452, x1: 807, y1: 852 }
  const big = `${B.x0},${B.y0} ${B.x1},${B.y0} ${B.x1},${bigEdge - B.x1} ${bigEdge - B.y1},${B.y1} ${B.x0},${B.y1}`
  const small = `${smallEdge - P.y0},${P.y0} ${P.x1},${P.y0} ${P.x1},${P.y1} ${P.x0},${P.y1} ${P.x0},${smallEdge - P.x0}`
  return `<polygon fill="${paper}" points="${big}"/><polygon fill="${paper}" points="${small}"/>`
}

function seamFor(size) {
  if (size <= 16) return 76
  if (size <= 32) return 58
  if (size <= 48) return 40
  return 26
}

/** C · 折页：一页被斜缝切开，两半错开 */
function fold(paper, shift = 16) {
  return `
    <polygon fill="${paper}" points="${300 - shift},${200 - shift} ${724 - shift},${200 - shift} ${724 - shift},${300 - shift} ${300 - shift},${724 - shift}"/>
    <polygon fill="${paper}" points="${724 + shift},${300 + shift} ${724 + shift},${824 + shift} ${300 + shift},${824 + shift} ${300 + shift},${724 + shift}"/>
  `
}

/** D · 稿纸：一页纸，三行墨迹，末行短 */
function sheet(paper, ink) {
  return `
    <rect x="262" y="180" width="500" height="664" rx="40" fill="${paper}"/>
    <g stroke="${ink}" stroke-width="34" stroke-linecap="round">
      <path d="M 362 340 H 662"/>
      <path d="M 362 512 H 662"/>
      <path d="M 362 684 H 562"/>
    </g>
  `
}

/** E · 笔尖：斜向笔尖 + 一滴墨 */
function nib(paper, ink) {
  return `
    <g transform="translate(430 430) rotate(-45)">
      <path fill="${paper}" d="M 0 300 C 60 220 150 120 150 20 L 110 -260 L -110 -260 L -150 20 C -150 120 -60 220 0 300 Z"/>
      <path d="M 0 300 L 0 96" stroke="${ink}" stroke-width="22"/>
      <circle cx="0" cy="80" r="36" fill="${ink}"/>
    </g>
    <circle cx="742" cy="742" r="62" fill="${paper}"/>
  `
}

/** F · 「间」字：宋体字被一道斜缝分开 */
function glyph(paper, ink) {
  return `
    <text x="512" y="512" text-anchor="middle" dominant-baseline="central"
          font-family="'Source Han Serif SC','Noto Serif CJK SC','SimSun',serif"
          font-size="600" font-weight="600" fill="${paper}">间</text>
    <path d="M 150 874 L 874 150" stroke="${ink}" stroke-width="34"/>
  `
}

const concepts = [
  {
    id: 'A',
    name: '两页之间',
    note: '大页在左上、小页在右下，中间一道 45° 墨缝——「纸间」字面意思：稿与定稿之间的那道缝。与 Starmix 同一家族：两个元素、一条对角关系。',
    base: INK,
    body: (size) => pages(seamFor(size), PAPER),
  },
  {
    id: 'B',
    name: '两页之间 · 紫底',
    note: '同一构图换成界面主色作底。家族感弱一些，但和软件本身的紫色调对得上。',
    base: PURPLE,
    body: (size) => pages(seamFor(size), PAPER),
  },
  {
    id: 'C',
    name: '折页',
    note: '一页被斜缝切开、两半错开。只有一个元素，最简洁；风险是容易被读成「图片损坏」。',
    base: INK,
    body: () => fold(PAPER),
  },
  {
    id: 'D',
    name: '稿纸',
    note: '一页纸三行墨迹，和现有界面里的书页标记一脉相承。最直白，但 16px 下三行会糊成一片。',
    base: INK,
    body: () => sheet(PAPER, INK),
  },
  {
    id: 'E',
    name: '笔尖',
    note: '斜向笔尖加一滴墨。书写语义最响，也最像通用写作软件的图标。',
    base: INK,
    body: () => nib(PAPER, INK),
  },
  {
    id: 'F',
    name: '「间」字',
    note: '宋体「间」被一道斜缝分开。书卷气最足，但缩到 16px 认不出字，只剩一团。',
    base: INK,
    body: () => glyph(PAPER, INK),
  },
]

function svgFor(concept, size, bg) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
    <rect width="${S}" height="${S}" fill="${bg}"/>
    <rect width="${S}" height="${S}" rx="${R}" ry="${R}" fill="${concept.base}"/>
    ${concept.body(size)}
  </svg>`
}

function pageFor(svg) {
  return `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;padding:0;overflow:hidden;background:transparent;line-height:0}svg{display:block}</style>${svg}`,
  )}`
}

async function render(win, concept, size, bg) {
  win.setContentSize(Math.max(size, 240), Math.max(size, 240))
  await win.loadURL(pageFor(svgFor(concept, size, bg)))
  await new Promise((r) => setTimeout(r, 90))
  const shot = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
  const img = shot.getSize().width === size ? shot : shot.resize({ width: size, height: size, quality: 'best' })
  return img.toPNG().toString('base64')
}

app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 500, height: 500, show: false, frame: false, useContentSize: true })

  const cells = []
  for (const c of concepts) {
    const bigLight = await render(win, c, 256, LIGHT_BG)
    const bigDark = await render(win, c, 256, DARK_BG)
    const s48 = await render(win, c, 48, LIGHT_BG)
    const s32 = await render(win, c, 32, LIGHT_BG)
    const s16 = await render(win, c, 16, LIGHT_BG)
    cells.push(`
      <div class="cell">
        <div class="head"><b>${c.id}</b> ${c.name}</div>
        <div class="row">
          <img class="big" src="data:image/png;base64,${bigLight}">
          <img class="big" src="data:image/png;base64,${bigDark}">
        </div>
        <div class="row small">
          <img src="data:image/png;base64,${s48}" style="width:48px;height:48px">
          <img src="data:image/png;base64,${s32}" style="width:32px;height:32px">
          <img src="data:image/png;base64,${s16}" style="width:16px;height:16px">
        </div>
        <div class="note">${c.note}</div>
      </div>`)
  }

  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;padding:18px;background:#E9E6DE;font:13px "Microsoft YaHei",system-ui;color:#1B1A18}
    .title{font-size:16px;font-weight:700;margin-bottom:4px}
    .sub{font-size:11px;color:#6B6558;margin-bottom:12px}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
    .cell{background:#FBFAF6;padding:10px}
    .head{margin-bottom:8px;font-size:13px}
    .head b{display:inline-block;width:18px;color:#B08542}
    .row{display:flex;gap:8px;align-items:center}
    .big{width:256px;height:256px;display:block}
    .small{margin-top:8px;height:52px}
    .note{margin-top:8px;font-size:11px;color:#6B6558;line-height:1.45;min-height:46px}
  </style>
  <div class="title">Inkstone 图标 · 六个方向</div>
  <div class="sub">每个方向两张 256px：左为浅色桌面、右为深色桌面；下方是 48 / 32 / 16px 的实际大小</div>
  <div class="grid">${cells.join('')}</div>`

  win.setContentSize(1160, 1420)
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  await new Promise((r) => setTimeout(r, 300))
  const out = await win.webContents.capturePage()
  const file = path.join(__dirname, 'sheet-01.png')
  fs.writeFileSync(file, out.toPNG())
  console.log('sheet', JSON.stringify(out.getSize()), file)
  app.quit()
})

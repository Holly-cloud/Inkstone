/**
 * Inkstone 图标 v1 · 验收图
 * 把各档散图按实际大小排在浅色与深色桌面上，另附 400px 主稿。
 * 运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron design/icon/v1/_build/sheet.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const OUT = path.join(__dirname, '..', '..')
const SIZES_DIR = path.join(__dirname, 'sizes')

const LIGHT_BG = '#F5F3EE'
const DARK_BG = '#23211C'

function dataUrl(file) {
  return `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`
}

app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 900, height: 700, show: false, frame: false, useContentSize: true })

  const master = dataUrl(path.join(OUT, 'inkstone-icon-512.png'))
  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const rows = sizes
    .map((size) => {
      const url = dataUrl(path.join(SIZES_DIR, `inkstone-${size}.png`))
      const h = Math.max(56, size + 24)
      return `<div class="row" style="height:${h}px"><span class="tag">${size}</span>
        <div class="strip light" style="height:${h}px"><img src="${url}" style="width:${size}px;height:${size}px"></div>
        <div class="strip dark" style="height:${h}px"><img src="${url}" style="width:${size}px;height:${size}px"></div>
      </div>`
    })
    .join('')

  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;padding:18px;background:#E9E6DE;font:13px "Microsoft YaHei",system-ui;color:#1B1A18}
    .title{font-size:16px;font-weight:700;margin-bottom:4px}
    .sub{font-size:11px;color:#6B6558;margin-bottom:14px}
    .cols{display:flex;gap:16px;align-items:flex-start}
    .master{width:400px}
    .master img{width:400px;height:400px;display:block}
    .row{display:flex;align-items:center;gap:10px;margin-bottom:8px}
    .tag{width:30px;font-size:11px;color:#8A8372;text-align:right}
    .strip{display:flex;align-items:center;justify-content:center;width:260px;border-radius:8px}
    .light{background:${LIGHT_BG}}
    .dark{background:${DARK_BG}}
  </style>
  <div class="title">Inkstone 图标 v1「两页之间」· 验收</div>
  <div class="sub">左：512 主稿缩到 400px 展示；右：七档实际大小，上浅色桌面、下深色桌面</div>
  <div class="cols">
    <div class="master"><img src="${master}"></div>
    <div>${rows}</div>
  </div>`

  win.setContentSize(1040, 920)
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  await new Promise((r) => setTimeout(r, 300))
  const out = await win.webContents.capturePage()
  const file = path.join(__dirname, 'final-sheet.png')
  fs.writeFileSync(file, out.toPNG())
  console.log('sheet', JSON.stringify(out.getSize()), file)
  app.quit()
})

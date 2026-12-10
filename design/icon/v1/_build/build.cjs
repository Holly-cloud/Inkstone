/**
 * Inkstone 图标 v1「两页之间」定稿构建
 * 1024 主稿 + 七档 ico（16/24/32/48/64/128/256，DIB 条目）+ 1024/512 PNG。
 * 圆角画进图里（半径 22.4%），四角透明；Windows 不会替我们裁圆角。
 *
 * 透明不靠透明窗口（隐藏窗口在 Windows 上不绘制，capturePage 会一直等）：
 * 页面底色与图标底色同色，渲染完按圆角矩形解析算覆盖率，把四角 alpha 抹掉。
 *
 * 运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron design/icon/v1/_build/build.cjs
 */
const { app, BrowserWindow, nativeImage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const OUT = path.join(__dirname, '..', '..') // design/icon
const SIZES_DIR = path.join(__dirname, 'sizes')

const BASE = '#141310'
const PAPER = '#F2EDE1'
const S = 1024
const R = 224 // 22.4% 圆角

const BOX = { x0: 187, y0: 142, x1: 837, y1: 882 }
const PAGE = { w: 364, h: 506 }
const CORNER = 30

/**
 * 分档画法，每档都按目标尺寸重画，不是缩放：
 *   ≤16  墨缝加到 104（约 1.6 像素），两页各向外长 12——否则缝在 16px 不到 1 像素，
 *        两页会粘成一块。
 *   24   缝 78（约 1.8 像素），外扩 8。
 *   32   缝 64（2 像素），外扩 4。
 *   48   缝 56（约 2.6 像素），不再外扩。
 *   ≥64  定稿比例：缝 48。
 */
function tierFor(size) {
  if (size <= 16) return { seam: 104, grow: 12 }
  if (size <= 24) return { seam: 78, grow: 8 }
  if (size <= 32) return { seam: 64, grow: 4 }
  if (size <= 48) return { seam: 56, grow: 0 }
  return { seam: 48, grow: 0 }
}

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

/**
 * 两页共用一个外框：左上角放大页、右下角放小页，中间是 45° 墨缝。
 * 缝的两条边是 x + y = 1024 ∓ k，所以两页永远不会相交，缝宽就是 seam。
 * grow 只把两页朝外长，不动靠缝的那两条边——斜切角大小因此不变。
 */
function bodyFor(size) {
  const { seam, grow } = tierFor(size)
  const k = seam * Math.SQRT1_2
  const bigEdge = S - k
  const smallEdge = S + k
  const b = { x0: BOX.x0 - grow, y0: BOX.y0 - grow, x1: BOX.x0 + PAGE.w, y1: BOX.y0 + PAGE.h }
  const p = { x0: BOX.x1 - PAGE.w, y0: BOX.y1 - PAGE.h, x1: BOX.x1 + grow, y1: BOX.y1 + grow }
  const big = [
    [b.x0, b.y0],
    [b.x1, b.y0],
    [b.x1, bigEdge - b.x1],
    [bigEdge - b.y1, b.y1],
    [b.x0, b.y1],
  ]
  const small = [
    [smallEdge - p.y0, p.y0],
    [p.x1, p.y0],
    [p.x1, p.y1],
    [p.x0, p.y1],
    [p.x0, smallEdge - p.x0],
  ]
  return `
    <path fill="${PAPER}" d="${roundedPoly(big, CORNER)}"/>
    <path fill="${PAPER}" d="${roundedPoly(small, CORNER)}"/>
  `
}

function svgFor(size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
    <rect width="${S}" height="${S}" rx="${R}" ry="${R}" fill="${BASE}"/>
    ${bodyFor(size)}
  </svg>`
}

function pageFor(svg) {
  return `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;padding:0;overflow:hidden;background:${BASE};line-height:0}svg{display:block}</style>${svg}`,
  )}`
}

/** 圆角矩形覆盖率：每像素 4×4 子采样，边缘才有抗锯齿 */
function roundedCoverage(x, y, size, radius) {
  const r = Math.min(radius, size / 2)
  let inside = 0
  for (let sy = 0; sy < 4; sy += 1) {
    for (let sx = 0; sx < 4; sx += 1) {
      const px = x + (sx + 0.5) / 4
      const py = y + (sy + 0.5) / 4
      let cx = px
      let cy = py
      if (px < r) cx = r
      else if (px > size - r) cx = size - r
      if (py < r) cy = r
      else if (py > size - r) cy = size - r
      const dx = px - cx
      const dy = py - cy
      if (dx * dx + dy * dy <= r * r) inside += 1
    }
  }
  return inside / 16
}

/** 给渲染结果套上圆角 alpha */
function maskRounded(image, size) {
  const { width, height } = image.getSize()
  if (width !== size || height !== size) throw new Error(`尺寸不符：期望 ${size}，实际 ${width}x${height}`)
  const src = image.toBitmap()
  const out = Buffer.alloc(src.length)
  const radius = (R * size) / S
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = (y * size + x) * 4
      const cov = roundedCoverage(x, y, size, radius)
      out[i] = src[i]
      out[i + 1] = src[i + 1]
      out[i + 2] = src[i + 2]
      out[i + 3] = Math.round(src[i + 3] * cov)
    }
  }
  return nativeImage.createFromBitmap(out, { width: size, height: size })
}

function lum(px) {
  return 0.299 * px[0] + 0.587 * px[1] + 0.114 * px[2]
}

/**
 * 自检：四角透明、四边中线是墨色（图没偏、没缩）、
 * 中缝必须真的把两页分开（缝比纸暗，两页各自是纸色）。
 */
function assertIcon(image, size) {
  const buf = image.toBitmap()
  const at = (x, y) => {
    const i = (y * size + x) * 4
    return [buf[i + 2], buf[i + 1], buf[i], buf[i + 3]]
  }
  for (const [x, y] of [
    [0, 0],
    [size - 1, 0],
    [0, size - 1],
    [size - 1, size - 1],
  ]) {
    const [r, g, b, a] = at(x, y)
    if (a > 8) throw new Error(`${size}px 四角不透明：rgba(${r},${g},${b},${a})`)
  }
  for (const [x, y] of [
    [Math.floor(size / 2), 1],
    [1, Math.floor(size / 2)],
  ]) {
    const [r, g, b, a] = at(x, y)
    if (a < 240 || Math.abs(r - 0x14) > 8 || Math.abs(g - 0x13) > 8) {
      throw new Error(`${size}px 边缘不是墨色：rgba(${r},${g},${b},${a})`)
    }
  }
  const probe = (u) => at(Math.min(size - 1, Math.floor((u / S) * size)), Math.min(size - 1, Math.floor((u / S) * size)))
  const seam = lum(probe(512))
  const big = lum(probe(350))
  const small = lum(probe(700))
  if (big < 150 || small < 150) throw new Error(`${size}px 纸页不是纸色：big=${big.toFixed(0)} small=${small.toFixed(0)}`)
  if (seam > big * 0.6) throw new Error(`${size}px 中缝没分开两页：seam=${seam.toFixed(0)} paper=${big.toFixed(0)}`)
}

async function render(win, size) {
  win.setContentSize(Math.max(size, 240), Math.max(size, 240))
  await win.loadURL(pageFor(svgFor(size)))
  await new Promise((r) => setTimeout(r, 100))
  const shot = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
  const base = shot.getSize().width === size ? shot : shot.resize({ width: size, height: size, quality: 'best' })
  const image = maskRounded(base, size)
  assertIcon(image, size)
  return image
}

/** 一张图 -> ICO 里的一条 DIB（BMP + AND 掩码），rcedit 只认这个格式 */
function dibEntry(image, size) {
  const bgra = image.toBitmap()
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8)
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  header.writeUInt32LE(0, 16)
  header.writeUInt32LE(size * size * 4, 20)

  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    bgra.copy(pixels, y * size * 4, (size - 1 - y) * size * 4, (size - y) * size * 4)
  }

  const maskRow = Math.ceil(size / 32) * 4
  const mask = Buffer.alloc(maskRow * size)
  return { size, data: Buffer.concat([header, pixels, mask]) }
}

function buildIco(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)

  let offset = 6 + entries.length * 16
  const dir = Buffer.alloc(entries.length * 16)
  entries.forEach((entry, index) => {
    const at = index * 16
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, at)
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, at + 1)
    dir.writeUInt8(0, at + 2)
    dir.writeUInt8(0, at + 3)
    dir.writeUInt16LE(1, at + 4)
    dir.writeUInt16LE(32, at + 6)
    dir.writeUInt32LE(entry.data.length, at + 8)
    dir.writeUInt32LE(offset, at + 12)
    offset += entry.data.length
  })

  return Buffer.concat([header, dir, ...entries.map((e) => e.data)])
}

app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  try {
    fs.mkdirSync(SIZES_DIR, { recursive: true })
    const win = new BrowserWindow({ width: 500, height: 500, show: false, frame: false, useContentSize: true })

    const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024]
    const images = {}
    for (const size of sizes) {
      images[size] = await render(win, size)
      if (size <= 256) fs.writeFileSync(path.join(SIZES_DIR, `inkstone-${size}.png`), images[size].toPNG())
      console.log(`[icon] ${size}px ok`)
    }

    fs.writeFileSync(path.join(OUT, 'inkstone-icon-1024.png'), images[1024].toPNG())
    fs.writeFileSync(path.join(OUT, 'inkstone-icon-512.png'), images[512].toPNG())

    const ico = buildIco([16, 24, 32, 48, 64, 128, 256].map((size) => dibEntry(images[size], size)))
    fs.writeFileSync(path.join(OUT, 'inkstone.ico'), ico)
    console.log(`[icon] ico ${ico.length} bytes -> ${path.join(OUT, 'inkstone.ico')}`)
  } catch (error) {
    console.error('[icon] 失败：', error && error.stack ? error.stack : error)
    process.exitCode = 1
  } finally {
    app.quit()
  }
})

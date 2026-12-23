// 共享像素小人加载动画：内联 SVG + CSS 分帧，离线可用；帧相位跟随当前时间，整页重绘后不从头跳帧。
// 24×24 像素格：深色短发角色穿紫衣，双手捧着摊开的橙封皮米白书页；主区 48px（2 倍整数），任务条目 24px。
const FRAME_MS = 150;
const FRAME_COUNT = 16;
const CYCLE_MS = FRAME_MS * FRAME_COUNT;

const POSES = [
  // center · nod 0 · page 0
  [
    '........................',
    '.............#..........',
    '............##..........',
    '........########........',
    '......##hhhhhhhh##......',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhsshhsshhh#.....',
    '.....#hssssssssssh#.....',
    '.....#hswesssswesh#.....',
    '.....#hseesssseesh#.....',
    '.....#hcsssmmsssch#.....',
    '......#aaaaaaaaaa#......',
    '..#aa#ppppp##ppppp#aa#..',
    '..#aa#pppppkkppppp#aa#..',
    '..#aa#plplpkkplplp#aa#..',
    '.#ass#pppppkkppppp#ssa#.',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#ss#bbbbbkkbbbbb#ss#..',
    '.....##############.....',
    '.......#aa#..#aa#.......',
    '.......###....###.......',
  ],
  // left · nod 0 · page 0
  [
    '........................',
    '.............#..........',
    '............##..........',
    '........########........',
    '......##hhhhhhhh##......',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhsshhsshhh#.....',
    '.....#hssssssssssh#.....',
    '.....#hwesssswessh#.....',
    '.....#heesssseessh#.....',
    '.....#hcsssmmsssch#.....',
    '......#aaaaaaaaaa#......',
    '..#aa#ppppp##ppppp#aa#..',
    '..#aa#pppppkkppppp#aa#..',
    '..#aa#plplpkkplplp#aa#..',
    '.#ass#pppppkkppppp#ssa#.',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#ss#bbbbbkkbbbbb#ss#..',
    '.....##############.....',
    '.......#aa#..#aa#.......',
    '.......###....###.......',
  ],
  // down · nod 1 · page 0
  [
    '........................',
    '........................',
    '.............#..........',
    '............##..........',
    '........########........',
    '......##hhhhhhhh##......',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhsshhsshhh#.....',
    '.....#hssssssssssh#.....',
    '.....#hssssssssssh#.....',
    '.....#hswesssswesh#.....',
    '.....#hcsssmmsssch#.....',
    '..#aa#ppppp##ppppp#aa#..',
    '..#aa#pppppkkppppp#aa#..',
    '..#aa#plplpkkplplp#aa#..',
    '.#ass#pppppkkppppp#ssa#.',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#ss#bbbbbkkbbbbb#ss#..',
    '.....##############.....',
    '.......#aa#..#aa#.......',
    '.......###....###.......',
  ],
  // right · nod 0 · page 0
  [
    '........................',
    '.............#..........',
    '............##..........',
    '........########........',
    '......##hhhhhhhh##......',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhsshhsshhh#.....',
    '.....#hssssssssssh#.....',
    '.....#hsswessssweh#.....',
    '.....#hsseesssseeh#.....',
    '.....#hcsssmmsssch#.....',
    '......#aaaaaaaaaa#......',
    '..#aa#ppppp##ppppp#aa#..',
    '..#aa#pppppkkppppp#aa#..',
    '..#aa#plplpkkplplp#aa#..',
    '.#ass#pppppkkppppp#ssa#.',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#ss#bbbbbkkbbbbb#ss#..',
    '.....##############.....',
    '.......#aa#..#aa#.......',
    '.......###....###.......',
  ],
  // center · nod 1 · page 0
  [
    '........................',
    '........................',
    '.............#..........',
    '............##..........',
    '........########........',
    '......##hhhhhhhh##......',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhsshhsshhh#.....',
    '.....#hssssssssssh#.....',
    '.....#hswesssswesh#.....',
    '.....#hseesssseesh#.....',
    '.....#hcsssmmsssch#.....',
    '..#aa#ppppp##ppppp#aa#..',
    '..#aa#pppppkkppppp#aa#..',
    '..#aa#plplpkkplplp#aa#..',
    '.#ass#pppppkkppppp#ssa#.',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#ss#bbbbbkkbbbbb#ss#..',
    '.....##############.....',
    '.......#aa#..#aa#.......',
    '.......###....###.......',
  ],
  // blink · nod 0 · page 0
  [
    '........................',
    '.............#..........',
    '............##..........',
    '........########........',
    '......##hhhhhhhh##......',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhsshhsshhh#.....',
    '.....#hssssssssssh#.....',
    '.....#hssssssssssh#.....',
    '.....#hseesssseesh#.....',
    '.....#hcsssmmsssch#.....',
    '......#aaaaaaaaaa#......',
    '..#aa#ppppp##ppppp#aa#..',
    '..#aa#pppppkkppppp#aa#..',
    '..#aa#plplpkkplplp#aa#..',
    '.#ass#pppppkkppppp#ssa#.',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#ss#bbbbbkkbbbbb#ss#..',
    '.....##############.....',
    '.......#aa#..#aa#.......',
    '.......###....###.......',
  ],
  // down · nod 1 · page 1
  [
    '........................',
    '........................',
    '.............#..........',
    '............##..........',
    '........########........',
    '......##hhhhhhhh##......',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhsshhsshhh#.....',
    '.....#hssssssssssh#.....',
    '.....#hssssssssssh#.....',
    '.....#hswesssswesh#.....',
    '.....#hcsssmmsssch#.....',
    '..#aa#ppppp##p##q##aa#..',
    '..#aa#pppppk##qqq##aa#..',
    '..#aa#plplpk#qqqq##aa#..',
    '.#ass#pppppkkppppp#ssa#.',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#ss#bbbbbkkbbbbb#ss#..',
    '.....##############.....',
    '.......#aa#..#aa#.......',
    '.......###....###.......',
  ],
  // down · nod 1 · page 2
  [
    '........................',
    '........................',
    '.............#..........',
    '............##..........',
    '........########........',
    '......##hhhhhhhh##......',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhsshhsshhh#.....',
    '.....#hssssssssssh#.....',
    '.....#hssssssssssh#.....',
    '.....#hswesssswesh#.....',
    '.....#hcsssmmsssch#.....',
    '..#aa#ppppp#####pp#aa#..',
    '..#aa#pppppk#qqq#p#aa#..',
    '..#aa#plplpk#qq#lp#aa#..',
    '.#ass#pppppkkppppp#ssa#.',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#ss#bbbbbkkbbbbb#ss#..',
    '.....##############.....',
    '.......#aa#..#aa#.......',
    '.......###....###.......',
  ],
  // center · nod 0 · page 3
  [
    '........................',
    '.............#..........',
    '............##..........',
    '........########........',
    '......##hhhhhhhh##......',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhsshhsshhh#.....',
    '.....#hssssssssssh#.....',
    '.....#hswesssswesh#.....',
    '.....#hseesssseesh#.....',
    '.....#hcsssmmsssch#.....',
    '......#aaaa####aa#......',
    '..#aa#ppppp#qq#ppp#aa#..',
    '..#aa#ppppp#qq#ppp#aa#..',
    '..#aa#plplp#qq#plp#aa#..',
    '.#ass#pppppkkppppp#ssa#.',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#ss#bbbbbkkbbbbb#ss#..',
    '.....##############.....',
    '.......#aa#..#aa#.......',
    '.......###....###.......',
  ],
  // left · nod 0 · page 4
  [
    '........................',
    '.............#..........',
    '............##..........',
    '........########........',
    '......##hhhhhhhh##......',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhsshhsshhh#.....',
    '.....#hssssssssssh#.....',
    '.....#hwesssswessh#.....',
    '.....#heesssseessh#.....',
    '.....#hcsssmmsssch#.....',
    '......#aa#aaaaaaa#......',
    '..#aa#ppp####ppppp#aa#..',
    '..#aa#pp#qqq#ppppp#aa#..',
    '..#aa#plp#qq#plplp#aa#..',
    '.#ass#pppppkkppppp#ssa#.',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#ss#bbbbbkkbbbbb#ss#..',
    '.....##############.....',
    '.......#aa#..#aa#.......',
    '.......###....###.......',
  ],
  // left · nod 1 · page 5
  [
    '........................',
    '........................',
    '.............#..........',
    '............##..........',
    '........########........',
    '......##hhhhhhhh##......',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhhhhhhhhhh#.....',
    '.....#hhhsshhsshhh#.....',
    '.....#hssssssssssh#.....',
    '.....#hwesssswessh#.....',
    '.....#heesssseessh#.....',
    '.....#hcsssmmsssch#.....',
    '..#aa###q####ppppp#aa#..',
    '..#aa#p#qqq##ppppp#aa#..',
    '..#aa#p#qqqq#plplp#aa#..',
    '.#ass#pppppkkppppp#ssa#.',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#sssbbbbbkkbbbbbsss#..',
    '..#ss#bbbbbkkbbbbb#ss#..',
    '.....##############.....',
    '.......#aa#..#aa#.......',
    '.......###....###.......',
  ],
];
const FRAMES = [0, 1, 2, 3, 4, 1, 5, 2, 0, 6, 7, 8, 9, 10, 5, 0];

// 16 帧 × 150ms = 2.4s：左右扫读 → 点头/眨眼 → 低头翻页（右页掀起、竖起、落回左页）→ 停顿回正。
const STAR = Array.from({ length: 24 }, (_, y) => {
  const row = Array(24).fill('.');
  if (y === 1 || y === 3) row[20] = 'y';
  if (y === 2) { row[19] = 'y'; row[20] = 'y'; row[21] = 'y'; }
  return row.join('');
});

const CLASS = {
  '#': 'pr-ink', h: 'pr-hair', s: 'pr-skin', c: 'pr-cheek', e: 'pr-eye', w: 'pr-shine',
  a: 'pr-accent', b: 'pr-book', k: 'pr-spine', p: 'pr-page', q: 'pr-flip', l: 'pr-line',
  m: 'pr-mouth', y: 'pr-sparkle',
};

// 每色合成一条 path，横向同色像素合并成一段，减少 DOM 节点。
function rowsToPaths(rows) {
  const paths = new Map();
  rows.forEach((row, y) => {
    if (row.length !== 24) throw new Error('像素帧行宽应为 24：' + row);
    for (let x = 0; x < row.length;) {
      const mark = row[x];
      if (mark === '.') { x += 1; continue; }
      let end = x + 1;
      while (end < row.length && row[end] === mark) end += 1;
      const name = CLASS[mark];
      if (!name) throw new Error('未知像素标记：' + mark);
      paths.set(name, (paths.get(name) ?? '') + 'M' + x + ' ' + y + 'h' + (end - x) + 'v1h-' + (end - x) + 'z');
      x = end;
    }
  });
  return [...paths].map(([name, d]) => '<path class="' + name + '" d="' + d + '"/>').join('');
}

export const PIXEL_READER_FRAME_MS = FRAME_MS;

export function pixelReader({ size = 48, className = '' } = {}) {
  const frames = FRAMES.map((pose, frame) => '<g class="pr-frame" data-i="' + frame + '">' + rowsToPaths(POSES[pose]) + '</g>').join('');
  return '<span class="pixel-reader' + (className ? ' ' + className : '') + '" data-size="' + size + '" aria-hidden="true">'
    + '<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">' + frames + '<g class="pr-star">' + rowsToPaths(STAR) + '</g></svg></span>';
}

// 工作台 CSP 禁止内联 style 属性，只允许 CSSOM：渲染后用 setProperty 对齐动画相位，整页重绘不从头跳帧。
export function syncPixelReaders(root) {
  if (!root?.querySelectorAll) return;
  const now = Date.now();
  const phase = '-' + (now % CYCLE_MS) + 'ms';
  const starPhase = '-' + (now % (CYCLE_MS * 3)) + 'ms';
  for (const node of root.querySelectorAll('.pixel-reader')) {
    node.style.setProperty('--pr-phase', phase);
    node.style.setProperty('--pr-star-phase', starPhase);
  }
}

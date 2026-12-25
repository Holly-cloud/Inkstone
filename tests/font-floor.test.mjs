// UI-FONT-001 ≥13px 字号下限：解析共享令牌与产品样式的字号声明（只查 font-size / font 简写，不误伤圆角、图标尺寸等其它数值）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIN_PX = 13;

function cssFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) cssFiles(full, out);
    else if (name.endsWith('.css')) out.push(full);
  }
  return out;
}
const files = [...cssFiles(path.join(root, 'src/workspace')), path.join(root, 'installer/renderer/installer.css')];
const toPosix = (p) => p.split(path.sep).join('/');
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function customProps(css) {
  const map = {};
  for (const m of stripComments(css).matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;{}]+);/g)) map[m[1]] = m[2].trim();
  return map;
}
const tokens = customProps(readFileSync(path.join(root, 'src/workspace/ui/tokens.css'), 'utf8'));
for (const file of files) Object.assign(tokens, customProps(readFileSync(file, 'utf8')));

function sizePx(value, seen = new Set()) {
  let text = value.trim();
  const varMatch = text.match(/^var\((--[a-zA-Z0-9-]+)\)$/);
  if (varMatch) {
    assert.ok(!seen.has(varMatch[1]), '自定义属性循环引用：' + varMatch[1]);
    seen.add(varMatch[1]);
    assert.ok(Object.hasOwn(tokens, varMatch[1]), '未定义的字号变量：' + varMatch[1]);
    return sizePx(tokens[varMatch[1]], seen);
  }
  if (text.startsWith('clamp(')) {
    const inner = text.slice(6, -1);
    let depth = 0, cut = -1;
    for (let i = 0; i < inner.length; i++) {
      if (inner[i] === '(') depth++;
      else if (inner[i] === ')') depth--;
      else if (inner[i] === ',' && depth === 0) { cut = i; break; }
    }
    return sizePx(inner.slice(0, cut).trim(), seen);
  }
  const m = text.match(/^([0-9]*\.?[0-9]+)(px|rem|em|pt)$/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (m[2] === 'rem' || m[2] === 'em') return n * 16;
  if (m[2] === 'pt') return n * 96 / 72;
  return n;
}

function fontShorthandSize(decl) {
  const tokens = [];
  let token = '', depth = 0;
  for (const ch of decl.trim()) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (/\s/.test(ch) && depth === 0) { if (token) tokens.push(token); token = ''; }
    else token += ch;
  }
  if (token) tokens.push(token);
  for (const raw of tokens) {
    const token = raw.split('/')[0];
    if (/^(var\(|[0-9]*\.?[0-9]+(px|rem|em|pt)$|clamp\()/.test(token)) return raw.startsWith('clamp(') ? raw.replace(/\/.*$/, '') : token;
  }
  return null;
}

test('共享字号令牌不低于 13px（--font-micro / --font-small）', () => {
  for (const name of ['--font-micro', '--font-small']) {
    const px = sizePx('var(' + name + ')');
    assert.ok(px !== null && px >= MIN_PX, name + ' 计算字号应 >= 13px，实际 ' + px);
  }
});

test('产品界面与安装器样式的字号声明全部不低于 13px', () => {
  const bad = [];
  let checked = 0;
  for (const file of files) {
    const css = stripComments(readFileSync(file, 'utf8'));
    const rel = toPosix(path.relative(root, file));
    const lines = css.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const m of line.matchAll(/font-size\s*:\s*([^;}]+)/g)) {
        const value = m[1].trim();
        if (value === 'inherit') continue;
        const px = sizePx(value);
        if (px === null) bad.push(rel + ':' + (i + 1) + ' 无法核对的 font-size: ' + value);
        else { checked++; if (px < MIN_PX) bad.push(rel + ':' + (i + 1) + ' font-size ' + value + ' = ' + px + 'px'); }
      }
      for (const m of line.matchAll(/(?<![\w-])font\s*:\s*([^;{}]+)/g)) {
        const size = fontShorthandSize(m[1]);
        if (!size) continue;
        const px = sizePx(size);
        if (px === null) bad.push(rel + ':' + (i + 1) + ' 无法核对的 font 简写: ' + m[1].trim());
        else { checked++; if (px < MIN_PX) bad.push(rel + ':' + (i + 1) + ' font ' + m[1].trim() + ' = ' + px + 'px'); }
      }
    }
  }
  assert.ok(checked > 100, '应实际核对大量字号声明，已核对 ' + checked);
  assert.deepEqual(bad, [], '存在小于 13px 或无法核对的字号：\n' + bad.join('\n'));
});

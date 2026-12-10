import test from 'node:test';
import assert from 'node:assert/strict';
import { composerPlacement } from '../src/review/review-ui.js';

const viewport = { width: 1200, height: 800 };
const size = { width: 330, height: 120 };

test('划词小窗：默认贴在选区下方，水平居中且不越界', () => {
  const box = composerPlacement({ left: 400, right: 600, top: 300, bottom: 340 }, size, viewport);
  assert.equal(box.placement, 'below');
  assert.equal(box.top, 348);
  assert.equal(box.left, 335);
});

test('划词小窗：选区靠近底部时翻到上方', () => {
  const box = composerPlacement({ left: 400, right: 600, top: 700, bottom: 760 }, size, viewport);
  assert.equal(box.placement, 'above');
  assert.equal(box.top, 700 - 8 - size.height);
});

test('划词小窗：左右贴边时夹在视口内', () => {
  const left = composerPlacement({ left: 0, right: 40, top: 300, bottom: 340 }, size, viewport);
  assert.equal(left.left, 12);
  const right = composerPlacement({ left: 1160, right: 1200, top: 300, bottom: 340 }, size, viewport);
  assert.equal(right.left, viewport.width - size.width - 12);
  assert.ok(right.left + size.width <= viewport.width);
});

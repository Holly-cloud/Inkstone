import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookKind, bookKindLabel, bookKindTag } from '../src/project/book-kind.js';
import { formalProject } from '../src/project/formal-production.js';
import { migrationProject } from '../src/book-migration/migration-model.mjs';
import { trialProject } from '../src/project/trial-production.js';

const details = { title: '类型夹具', genre: '悬疑', intro: '', guide: '', premise: '主线' };

test('作品类型推导：迁书、规划、自由、试用与旧/异常数据', () => {
  const migration = migrationProject(details, 'migration20');
  assert.equal(bookKind(migration), 'migration');
  assert.equal(bookKindLabel(migration), '迁书');

  for (const mode of ['formal20', 'formal60', 'formal80']) {
    const plan = formalProject(details, mode);
    assert.equal(bookKind(plan), 'plan');
    assert.equal(bookKindLabel(plan), '规划');
  }

  const trial = trialProject(details);
  assert.equal(bookKind(trial), 'trial');
  assert.equal(bookKindLabel(trial), '试用');

  const free = { id: 'free', title: '自由', genre: '', intro: '', guide: '', chapters: [], entries: [], relations: [], threads: [] };
  assert.equal(bookKind(free), 'free');
  assert.equal(bookKindLabel(free), '自由');

  // 旧数据兼容：只有 production 模式的旧正式作品仍归规划；迁移模式缺 migration 对象归自由。
  assert.equal(bookKind({ production: { mode: 'formal60' } }), 'plan');
  assert.equal(bookKind({ production: { mode: 'migrationSource' } }), 'free');
  assert.equal(bookKind({ ...free, migration: null }), 'free');
  assert.equal(bookKind({ ...free, migration: '旧字段' }), 'free');
  assert.equal(bookKind({ ...free, production: { mode: 'manual' } }), 'free');
  assert.equal(bookKind(null), 'free');
  assert.equal(bookKind(undefined), 'free');
  assert.equal(bookKind('异常'), 'free');
  assert.equal(bookKind({}), 'free');
  // 迁书优先于正式档；试用不落入自由。
  assert.equal(bookKind({ ...formalProject(details, 'formal20'), migration: {} }), 'migration');
  assert.equal(bookKind({ production: { mode: 'trial20' } }), 'trial');

  assert.match(bookKindTag(migration), /data-kind="migration"[^>]*><em class="sr-only">作品类型：<\/em>迁书<\/small>/u);
  assert.match(bookKindTag(trial), /data-kind="trial"[^>]*><em class="sr-only">作品类型：<\/em>试用<\/small>/u);
  assert.match(bookKindTag(free), /data-kind="free"[^>]*><em class="sr-only">作品类型：<\/em>自由<\/small>/u);
});

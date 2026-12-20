import { isMigrationProject } from '../book-migration/migration-model.mjs';
import { isFormal } from './formal-production.js';
import { escape } from '../shared/ui/dom.js';

export const bookKindLabels = Object.freeze({ migration: '迁书', plan: '规划', trial: '试用', free: '自由' });

export function bookKind(book) {
  if (isMigrationProject(book)) return 'migration';
  if (isFormal(book)) return 'plan';
  if (book?.production?.mode === 'trial20') return 'trial';
  return 'free';
}

export function bookKindLabel(book) {
  return bookKindLabels[bookKind(book)];
}

export function bookKindTag(book) {
  const kind = bookKind(book);
  const label = bookKindLabels[kind];
  return '<small class="kind-tag" data-kind="' + kind + '" title="作品类型：' + escape(label) + '"><em class="sr-only">作品类型：</em>' + escape(label) + '</small>';
}

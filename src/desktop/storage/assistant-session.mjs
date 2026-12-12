import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeSession } from '../../assistant/session-model.js';

// 助手会话是作品之外的旁路文件：一个作品一个 JSON，不进 writing.sqlite、不进整库快照、不进备份。
export const assistantDirectory = 'assistant';

function sessionPath(root, projectId) {
  if (typeof projectId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/u.test(projectId)) throw new Error('作品 ID 无效，无法定位助手会话。');
  return join(root, assistantDirectory, projectId + '.json');
}

export function readAssistantSession(root, projectId) {
  let text;
  try { text = readFileSync(sessionPath(root, projectId), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  return normalizeSession(JSON.parse(text), projectId);
}

export function writeAssistantSession(root, projectId, raw) {
  const path = sessionPath(root, projectId);
  mkdirSync(join(root, assistantDirectory), { recursive: true, mode: 0o700 });
  writeFileSync(path + '.tmp', JSON.stringify(normalizeSession(raw, projectId), null, 2), { mode: 0o600, flush: true });
  renameSync(path + '.tmp', path);
}

export function removeAssistantSession(root, projectId) {
  rmSync(sessionPath(root, projectId), { force: true });
}

// 删除作品没有单独的删除通道：任何一次保存里消失了作品 ID，就按它删掉对应会话。
export function pruneAssistantSessions(root, keepIds) {
  const directory = join(root, assistantDirectory);
  let names;
  try { names = readdirSync(directory); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  for (const name of names) {
    const stem = name.endsWith('.json') ? name.slice(0, -5) : name.endsWith('.json.tmp') ? name.slice(0, -9) : null;
    if (stem && !keepIds.has(stem)) rmSync(join(directory, name), { force: true });
  }
}

import { lstatSync, mkdtempSync, mkdirSync, readdirSync, rmdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export function removeTrialTemp(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    return true;
  } catch (error) {
    console.warn('[trial cleanup] %s: %s (%s)', dir, error.message, error.code);
    return false;
  }
}

function cleanupContainer(container) {
  try {
    const entries = readdirSync(container);
    if (entries.length > 0) {
      console.warn('[trial cleanup] 保留容器 %s：仍有内容（%s）', container, entries.join(', '));
      return;
    }
    rmdirSync(container);
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('[trial cleanup] 无法移除容器 %s：%s (%s)', container, error.message, error.code);
  }
}

function createTrialDir(container, prefix) {
  // Another test process can remove the empty container before mkdtemp.
  for (let attempt = 0; ; attempt++) {
    try {
      mkdirSync(container, { recursive: true });
      if (!lstatSync(container).isDirectory()) throw new Error('临时容器不是普通目录：' + container);
      return mkdtempSync(join(container, prefix));
    } catch (error) {
      if (error.code !== 'ENOENT' || attempt === 9) throw error;
    }
  }
}

export function trialTemp(root, prefix) {
  const container = join(root, '.tmp');
  const dir = createTrialDir(container, prefix + process.pid + '-');
  for (const entry of readdirSync(container, { withFileTypes: true })) {
    // A reused PID or an inaccessible process is safer to leave alone.
    if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue;
    const owner = /^(\d+)-[A-Za-z0-9]{6}$/.exec(entry.name.slice(prefix.length));
    if (!owner) continue;
    try {
      process.kill(Number(owner[1]), 0);
    } catch (error) {
      if (error.code === 'ESRCH') removeTrialTemp(join(container, entry.name));
    }
  }
  const cleanup = () => {
    if (removeTrialTemp(dir)) {
      cleanupContainer(container);
      process.removeListener('exit', cleanup);
    }
  };
  process.once('exit', cleanup);
  return { dir, cleanup };
}

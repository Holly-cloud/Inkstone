import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const [path, point] = process.argv.slice(2);
const { openSync, linkSync } = fs;
fs.openSync = (file, ...args) => {
  const fd = openSync(file, ...args);
  if (point === 'allocated' && typeof file === 'string' && file.startsWith(path + '.init-')) process.exit(71);
  return fd;
};
fs.linkSync = (source, target) => {
  if (point === 'collision' && target === path) fs.writeFileSync(target, 'existing fixture', { flag: 'wx' });
  linkSync(source, target);
  if (point === 'published' && target === path) process.exit(72);
};
syncBuiltinESMExports();
const { openStore } = await import('../../src/desktop/storage/store.mjs');
try { openStore(path).close(); }
catch (error) { if (point === 'collision' && error.code === 'EEXIST') process.exit(73); throw error; }

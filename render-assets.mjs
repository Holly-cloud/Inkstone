// 渲染层资源表：桌面协议（desktop/main.mjs）与浏览器调试入口（server.mjs）共用。
const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ...['app', 'model', 'seed', 'icons', 'ai-client', 'routes', 'workspace-import', 'assistant-tools', 'continuity'].map((name) => [`/${name}.js`, [`${name}.js`, 'text/javascript']])
]);

/** 按路径取资源；只额外放行 review/、ui/ 与 rules/ 下的模块文件，其余一律 null。 */
export function assetFor(pathname) {
  if (files.has(pathname)) return files.get(pathname);
  if (!/^\/(review|ui|rules)\/[A-Za-z0-9/_-]+\.(mjs|js)$/u.test(pathname)) return null;
  return [pathname.slice(1), 'text/javascript'];
}

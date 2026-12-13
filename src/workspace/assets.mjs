const files = new Map([
  ['/', ['workspace/index.html', 'text/html']],
  ['/workspace/styles.css', ['workspace/styles.css', 'text/css']],
  ...[
    'workspace/workbench.js',
    'workspace/capability-policy.js',
    'workspace/home-view.js',
    'assistant/assistant-view.js',
    'assistant/tools.js',
    'assistant/agent-loop.js',
    'assistant/guide.js',
    'assistant/session-model.js',
    'assistant/task-model.js',
    'chapters/chapter-views.js',
    'foreshadowing/thread-view.js',
    'manuscript/chapter-context-view.js',
    'manuscript/manuscript-view.js',
    'model-access/client.js',
    'model-access/model-view.js',
    'model-access/trace-structure.mjs',
    'model-access/responses.js',
    'project/project-model.js',
    'project/trial-production.js',
    'project/formal-production.js',
    'project/formal-copy.js',
    'project/formal-append.js',
    'project/formal-writing.js',
    'project/formal-writing-queue.js',
    'project/formal-view.js',
    'project/formal-results.js',
    'project/legacy-placeholder.js',
    'chapters/chapter-model.js',
    'foreshadowing/thread-context.js',
    'manuscript/chapter-context.js',
    'manuscript/draft-workflow.js',
    'manuscript/change-log.js',
    'manuscript/prose-check/metrics.mjs',
    'manuscript/prose-check/detect.mjs',
    'manuscript/prose-check/index.mjs',
    'project/project-view.js',
    'project-transfer/backup.js',
    'project-transfer/transfer-ui.js',
    'story-library/continuity.js',
    'story-library/formal-library.js',
    'story-library/library-view.js',
  ].map((path) => [`/${path}`, [path, 'text/javascript']]),
]);

export function assetFor(pathname) {
  const asset = files.get(pathname);
  if (asset) return [new URL(`../${asset[0]}`, import.meta.url), asset[1]];
  if (!/^\/(review|shared\/ui|writing-rules)\/[A-Za-z0-9/_-]+\.(mjs|js)$/u.test(pathname)) return null;
  return [new URL(`..${pathname}`, import.meta.url), 'text/javascript'];
}

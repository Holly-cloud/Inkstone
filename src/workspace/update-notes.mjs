// 更新说明的纯文本解析：只在展示层拆分标题与条目，不改写清单原文，也不依赖 DOM。
const LIST_MARKER = /^(?:[•·\-*–—]\s*|\d{1,3}(?:[.．]|[、)）])\s*)/u;
const SENTENCE_END = /[。！？!?]/u;
const TITLE_END = /[：:]$/u;

// 更新安装文案按平台走：Mac 打开 DMG 拖入应用程序，Windows 启动安装程序；不改绑定状态机。
export function updatePlatformCopy(platform) {
  if (platform === 'darwin') {
    return {
      readyAction: '打开 DMG',
      readyChip: '新版本已就绪 · 打开 DMG',
      readyCallout: '安装包已下载并通过校验。',
      readyAriaSuffix: 'DMG 已就绪',
      readyHint: '点击「打开 DMG」会挂载安装包；把 Inkstone 拖入「应用程序」覆盖当前版本后重新打开。首次打开被拦截时，在「应用程序」里右键 Inkstone 选「打开」。',
      installNotice: '已打开 DMG。把 Inkstone 拖入「应用程序」覆盖当前版本，再重新打开纸间；正文已保存。',
      emptyHeadline: '暂无 Mac 更新',
      emptyHint: '更新服务已响应，但还没有发布 Mac 更新清单；当前版本可继续使用。',
      noAssetHeadline: '暂无 Mac 更新',
      noAssetHint: '云端版本还没有适用于这台 Mac 的安装包；当前版本可继续使用。',
    };
  }
  return {
    readyAction: '打开安装包',
    readyChip: '新版本已就绪 · 打开安装包',
    readyCallout: '安装包已下载并通过校验。',
    readyAriaSuffix: '安装包已就绪',
    readyHint: '点击「打开安装包」会启动安装程序；按安装程序的提示退出纸间即可完成更新。',
    installNotice: '安装程序已启动。按它的提示退出纸间即可完成更新；正文已保存。',
    emptyHeadline: '云端暂无更新信息',
    emptyHint: '更新服务已响应，但还没有发布更新清单；当前版本可继续使用。',
    noAssetHeadline: '暂无可用更新',
    noAssetHint: '云端版本还没有当前平台可用的安装包；当前版本可继续使用。',
  };
}

export function parseUpdateNotes(notes) {
  if (typeof notes !== 'string' || !notes.trim()) return { title: '本次更新', items: [] };
  const lines = notes.replace(/\r\n?/gu, '\n').split('\n').map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return { title: '本次更新', items: [] };
  let title = '本次更新';
  let rest = lines;
  const first = lines[0];
  if (TITLE_END.test(first) && first.length <= 20 && first.replace(TITLE_END, '').trim()) {
    title = first.replace(TITLE_END, '').trim();
    rest = lines.slice(1);
  } else if (lines.length > 1 && first.length <= 20 && !SENTENCE_END.test(first) && !/[，,；;：:]$/u.test(first)) {
    // { title, items } 经 notesText 拼成纯文本时标题没有冒号；短且无句末标点的首行还原为分区标题。
    title = first;
    rest = lines.slice(1);
  }
  if (!rest.length) return { title, items: [] };
  const items = [];
  if (rest.some((line) => LIST_MARKER.test(line))) {
    for (const line of rest) {
      const text = line.replace(LIST_MARKER, '').trim();
      if (text) items.push(text);
    }
  } else {
    for (const line of rest) items.push(...line.split(/(?<=[。！？!?])/u).map((part) => part.trim()).filter(Boolean));
  }
  return { title, items };
}

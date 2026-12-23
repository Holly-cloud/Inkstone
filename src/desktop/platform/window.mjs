const DEFAULT_SIZE = { width: 1440, height: 960, minWidth: 490, minHeight: 480 };

// 默认窗口尺寸按屏幕工作区收敛，避免小屏（如 13 英寸 MacBook）超出可用区域。
export function defaultWindowSize(workArea, defaults = DEFAULT_SIZE) {
  const area = workArea && Number.isFinite(workArea.width) && Number.isFinite(workArea.height) ? workArea : null;
  if (!area) return { width: defaults.width, height: defaults.height };
  return {
    width: Math.max(defaults.minWidth, Math.min(defaults.width, Math.floor(area.width))),
    height: Math.max(defaults.minHeight, Math.min(defaults.height, Math.floor(area.height))),
  };
}

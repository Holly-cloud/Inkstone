#!/usr/bin/env node
// 按天开发记录追加脚本：零依赖，只写 docs/journal/YYYY-MM-DD.md，不读 .env/git/会话/用户数据。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TYPES = ["新增", "修复", "调整", "文档", "规则", "测试", "发布"];
const VERIFY_STATES = ["通过", "失败", "未运行"];
const DEFAULT_VERIFY = "未运行 — 待补充";
const VALUE_OPTIONS = new Set(["type", "title", "result", "ref", "verify", "todo", "date", "at", "root"]);
const USAGE = `按天开发记录追加脚本（零依赖）

用法：
  node tools/journal/add.mjs --type <类型> --title "标题" --result "一句话结果"
    [--ref "DEC-...；PROD-...；src/..."] [--verify "通过 — 证据"] [--todo "待办"]
    [--date YYYY-MM-DD --at HH:MM [--backfill]] [--root <目录>]

必填：
  --type    记录类型（单选）：${TYPES.join(" / ")}
  --title   条目标题
  --result  一句话结果

可选：
  --ref      关联（DEC/规则/文件/提交）；默认「无」
  --verify   验证（通过 / 失败 / 未运行 开头）；默认「${DEFAULT_VERIFY}」
  --todo     待办
  --date     指定本地日期 YYYY-MM-DD（须与 --at 同时提供）
  --at       指定本地时间 HH:MM（24 小时制，须与 --date 同时提供）
  --backfill 补记：必须同时提供 --date 与 --at，标题前自动加 [补记]
  --root     记录文件所在目录（默认仓库 docs/journal/）
  --help     显示本帮助

默认取本机系统当前本地日期与时间并打印实际时区；拒绝未来本地时间。`;

function fail(message) {
  console.error("错误：" + message);
  console.error("运行 node tools/journal/add.mjs --help 查看用法。");
  process.exit(1);
}

function parseArgs(argv) {
  const out = { backfill: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const item = argv[i];
    if (item === "--help" || item === "-h") { out.help = true; continue; }
    if (item === "--backfill") { out.backfill = true; continue; }
    if (!item.startsWith("--")) fail("不认识的参数：" + item);
    const name = item.slice(2);
    if (!VALUE_OPTIONS.has(name)) fail("不认识的参数：" + item);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) fail("参数 " + item + " 缺少值");
    out[name] = value;
    i++;
  }
  return out;
}

const pad = (n) => String(n).padStart(2, "0");
const localDateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTimeStr = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

function zoneLabel(d = new Date()) {
  let tz = "未知时区";
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || tz; } catch { /* 保持未知 */ }
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const abs = Math.abs(off);
  return `${tz}（UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}）`;
}

function parseDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return { y, mo, d };
}

function parseAt(value) {
  const m = /^(\d{2}):(\d{2})$/.exec(value || "");
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return { h, mi };
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(USAGE);
  process.exit(0);
}

for (const req of ["type", "title", "result"]) {
  if (typeof args[req] !== "string" || !args[req].trim()) fail("缺少必填参数 --" + req);
}
const type = args.type.trim();
if (!TYPES.includes(type)) fail("--type 必须是以下之一：" + TYPES.join(" / "));
const title = args.title.trim();
const result = args.result.trim();
let verify = typeof args.verify === "string" ? args.verify.trim() : "";
if (verify && !VERIFY_STATES.some((s) => verify.startsWith(s))) {
  fail("--verify 必须以验证三态之一开头：" + VERIFY_STATES.join(" / "));
}
if (!verify) verify = DEFAULT_VERIFY;

if (args.backfill && (!args.date || !args.at)) fail("--backfill 必须同时提供 --date YYYY-MM-DD 与 --at HH:MM");
if (Boolean(args.date) !== Boolean(args.at)) fail("--date 与 --at 必须同时提供");

const now = new Date();
let dateStr, timeStr, candidate;
if (args.date) {
  const d = parseDate(args.date);
  if (!d) fail("--date 应为有效的 YYYY-MM-DD，收到：" + args.date);
  const t = parseAt(args.at);
  if (!t) fail("--at 应为 24 小时制 HH:MM，收到：" + args.at);
  dateStr = args.date;
  timeStr = args.at;
  candidate = new Date(d.y, d.mo - 1, d.d, t.h, t.mi);
} else {
  dateStr = localDateStr(now);
  timeStr = localTimeStr(now);
  candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
}
const nowMinute = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
if (candidate.getTime() > nowMinute.getTime()) {
  fail("拒绝未来时间：" + dateStr + " " + timeStr + " 晚于本机当前本地时间 " + localDateStr(now) + " " + localTimeStr(now));
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const journalDir = args.root ? path.resolve(args.root) : path.resolve(scriptDir, "..", "..", "docs", "journal");
const entryTitle = args.backfill && !title.startsWith("[补记]") ? "[补记] " + title : title;
const lines = [
  "## " + timeStr + " " + entryTitle + "（" + type + "）",
  "",
  "- 结果：" + result,
  "- 关联：" + ((args.ref ?? "").trim() || "无"),
  "- 验证：" + verify,
];
if ((args.todo ?? "").trim()) lines.push("- 待办：" + args.todo.trim());
const block = lines.join("\n") + "\n";

fs.mkdirSync(journalDir, { recursive: true });
const file = path.join(journalDir, dateStr + ".md");
let lead;
if (fs.existsSync(file)) {
  const existing = fs.readFileSync(file, "utf8");
  lead = existing.endsWith("\n\n") ? "" : existing.endsWith("\n") ? "\n" : "\n\n";
} else {
  lead = "# " + dateStr + " 开发记录\n\n"
    + "- 时区：" + zoneLabel(now) + "，本机系统本地时间\n"
    + "- 写入：条目由 `tools/journal/add.mjs` 追加，规则见 `docs/journal/README.md`\n\n";
}
fs.appendFileSync(file, lead + block, "utf8");

console.log("已追加到 " + file);
console.log("  记录时间：" + dateStr + " " + timeStr + (args.backfill ? "（补记）" : ""));
console.log("  类型：" + type);
console.log("  本机时区：" + zoneLabel(now));
console.log("  当前本机时间：" + localDateStr(now) + " " + localTimeStr(now));

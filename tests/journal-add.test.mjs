// tools/journal/add.mjs 自检：全部写入临时目录，不触碰真实 docs/journal。
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(root, "tools", "journal", "add.mjs");

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkstone-journal-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function run(args, options = {}) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8", ...options });
}
function localDate(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const baseArgs = (dir, extra = []) => ["--type", "新增", "--title", "条目", "--result", "一句话结果", "--root", dir, ...extra];

test("--help 输出用法并成功退出", () => {
  const r = run(["--help"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /--type/);
  assert.match(r.stdout, /--backfill/);
  assert.match(r.stdout, /--root/);
});

test("缺少必填参数、未知参数与缺值给出中文错误并非零退出", (t) => {
  const dir = tempDir(t);
  assert.notEqual(run(["--root", dir]).status, 0);
  assert.match(run(["--root", dir]).stderr, /缺少必填参数 --type/);
  assert.match(run(["--type", "新增", "--root", dir]).stderr, /缺少必填参数 --title/);
  assert.match(run(["--type", "新增", "--title", "T", "--root", dir]).stderr, /缺少必填参数 --result/);
  assert.match(run([...baseArgs(dir), "--bogus", "x"]).stderr, /不认识的参数/);
  assert.match(run(["--type", "新增", "--title", "--result", "R"]).stderr, /缺少值/);
  assert.equal(fs.readdirSync(dir).length, 0);
});

test("类型枚举与验证三态校验", (t) => {
  const dir = tempDir(t);
  const badType = run(["--type", "其他", "--title", "T", "--result", "R", "--root", dir]);
  assert.notEqual(badType.status, 0);
  assert.match(badType.stderr, /必须是以下之一/);
  const badVerify = run(baseArgs(dir, ["--verify", "完成"]));
  assert.notEqual(badVerify.status, 0);
  assert.match(badVerify.stderr, /验证三态/);
});

test("默认取本机本地日期时间并打印实际时区，新建文件头与默认字段", (t) => {
  const dir = tempDir(t);
  const before = localDate();
  const r = run(baseArgs(dir, ["--title", "默认条目", "--result", "一句话"]));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /本机时区：\S+（UTC[+-]\d{2}:\d{2}）/);
  const date = [before, localDate()].find((d) => fs.existsSync(path.join(dir, d + ".md")));
  assert.ok(date, "应按本机本地日期创建当天文件");
  const text = fs.readFileSync(path.join(dir, date + ".md"), "utf8");
  assert.match(text, new RegExp("^# " + date + " 开发记录"));
  assert.match(text, /- 时区：\S+（UTC[+-]\d{2}:\d{2}），本机系统本地时间/);
  assert.match(text, /## \d{2}:\d{2} 默认条目（新增）/);
  assert.match(text, /- 结果：一句话\n- 关联：无\n- 验证：未运行 — 待补充/);
});

test("追加保留已有内容与单次文件头", (t) => {
  const dir = tempDir(t);
  const date = "2026-01-02";
  const existing = `# ${date} 开发记录\n\n手工已有内容\n`;
  fs.writeFileSync(path.join(dir, date + ".md"), existing, "utf8");
  const r1 = run(["--type", "文档", "--title", "第一条", "--result", "R1", "--date", date, "--at", "09:00", "--root", dir]);
  assert.equal(r1.status, 0, r1.stderr);
  const r2 = run(["--type", "测试", "--title", "第二条", "--result", "R2", "--date", date, "--at", "10:30", "--root", dir]);
  assert.equal(r2.status, 0, r2.stderr);
  const text = fs.readFileSync(path.join(dir, date + ".md"), "utf8");
  assert.ok(text.startsWith(existing), "原内容应完整保留");
  assert.equal((text.match(new RegExp("# " + date + " 开发记录", "g")) || []).length, 1);
  assert.ok(text.indexOf("## 09:00 第一条（文档）") < text.indexOf("## 10:30 第二条（测试）"));
  assert.match(text, /R1\n- 关联：无\n- 验证：未运行 — 待补充\n\n## 10:30/);
});

test("补记必须带 --date 与 --at 并自动加 [补记]", (t) => {
  const dir = tempDir(t);
  assert.notEqual(run(baseArgs(dir, ["--backfill"])).status, 0);
  assert.notEqual(run(baseArgs(dir, ["--backfill", "--date", "2026-01-03"])).status, 0);
  assert.notEqual(run(baseArgs(dir, ["--backfill", "--at", "09:15"])).status, 0);
  const r = run(baseArgs(dir, ["--backfill", "--date", "2026-01-03", "--at", "09:15", "--title", "补一条"]));
  assert.equal(r.status, 0, r.stderr);
  const text = fs.readFileSync(path.join(dir, "2026-01-03.md"), "utf8");
  assert.match(text, /## 09:15 \[补记\] 补一条（新增）/);
});

test("拒绝未来本地时间", (t) => {
  const dir = tempDir(t);
  const future = localDate(2);
  const r1 = run(["--type", "新增", "--title", "未来", "--result", "R", "--date", future, "--at", "23:59", "--root", dir]);
  assert.notEqual(r1.status, 0);
  assert.match(r1.stderr, /拒绝未来时间/);
  const r2 = run(["--type", "新增", "--title", "未来", "--result", "R", "--backfill", "--date", future, "--at", "23:59", "--root", dir]);
  assert.notEqual(r2.status, 0);
  assert.match(r2.stderr, /拒绝未来时间/);
  assert.equal(fs.readdirSync(dir).length, 0);
});

test("--date --at 非补记写入指定日期且不加 [补记]", (t) => {
  const dir = tempDir(t);
  const r = run(["--type", "调整", "--title", "指定时间", "--result", "R", "--date", "2026-01-04", "--at", "08:05", "--root", dir]);
  assert.equal(r.status, 0, r.stderr);
  const text = fs.readFileSync(path.join(dir, "2026-01-04.md"), "utf8");
  assert.match(text, /## 08:05 指定时间（调整）/);
  assert.doesNotMatch(text, /\[补记\]/);
});

test("ref、verify、todo 输出与相对 --root 跨 cwd 可用", (t) => {
  const dir = tempDir(t);
  const r = run([
    "--type", "文档", "--title", "带字段", "--result", "结果说明",
    "--ref", "DEC-X；PROD-Y；src/a.js", "--verify", "通过 — 单测通过", "--todo", "待提交",
    "--root", "./out",
  ], { cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  const file = path.join(dir, "out", localDateAfter(r) + ".md");
  assert.ok(fs.existsSync(file), "相对 --root 应写到 cwd 下");
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /- 关联：DEC-X；PROD-Y；src\/a\.js/);
  assert.match(text, /- 验证：通过 — 单测通过/);
  assert.match(text, /- 待办：待提交/);
});

function localDateAfter(r) {
  const m = /记录时间：(\d{4}-\d{2}-\d{2}) /.exec(r.stdout);
  assert.ok(m, r.stdout);
  return m[1];
}

test("日期与时间格式非法被拒绝", (t) => {
  const dir = tempDir(t);
  assert.match(run(["--type", "新增", "--title", "T", "--result", "R", "--date", "2026-02-30", "--at", "10:00", "--root", dir]).stderr, /有效的 YYYY-MM-DD/);
  assert.match(run(["--type", "新增", "--title", "T", "--result", "R", "--date", "2026-01-02", "--at", "25:00", "--root", dir]).stderr, /24 小时制 HH:MM/);
  assert.match(run(["--type", "新增", "--title", "T", "--result", "R", "--date", "2026-01-02", "--root", dir]).stderr, /必须同时提供/);
});

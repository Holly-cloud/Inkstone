// 文档与规则登记检查：接入现有 npm test（node --test "tests/*.test.mjs"）。
// 非 strict 模式只阻断确定性错误；待复核/冲突（含 status=conflict）只打印提示，高风险门禁交给 npm run docs:strict。
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = (args) => spawnSync(process.execPath, ["tools/docs/check.mjs", ...args], { cwd: root, encoding: "utf8" });

test("文档与规则登记没有确定性错误（非 strict 不因待复核/冲突失败）", () => {
  const r = run(["check"]);
  const out = (r.stdout || "") + (r.stderr || "");
  assert.equal(r.status, 0, out);
  assert.match(out, /确定性错误 0/);
});

test("已登记规则的编号唯一且可从权威文档定位", () => {
  const r = run(["check"]);
  assert.equal(r.status, 0, r.stderr || "");
  assert.doesNotMatch(r.stdout, /\[E002\]/);
  assert.doesNotMatch(r.stdout, /\[E003\]/);
});

test("权威文档本地链接有效", () => {
  const r = run(["check", "--link", "docs/README.md", "--link", "docs/design-system.md", "--link", "README.md"]);
  const out = (r.stdout || "") + (r.stderr || "");
  assert.equal(r.status, 0, out);
  assert.doesNotMatch(out, /\[E006\]/);
});

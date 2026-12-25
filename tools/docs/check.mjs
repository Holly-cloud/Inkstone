#!/usr/bin/env node
// 零依赖文档/规则漂移检查器（Inkstone 轻量 Docs-as-Code）。
// 用法：
//   node tools/docs/check.mjs check [--root REPO] [--rules DIR] [--strict] [--link FILE] [--date YYYY-MM-DD]
//   node tools/docs/check.mjs impact --file <repo相对路径> [--file ...] [--root] [--rules]
//   node tools/docs/check.mjs review --id RULE-ID --note "复核依据" [--status active|conflict|...] [--date YYYY-MM-DD] [--root] [--rules]
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const args = process.argv.slice(2);
const cmd = args[0] || "check";
const opt = (name, def) => { const i = args.indexOf("--" + name); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : def; };
const multi = (name) => args.flatMap((a, i) => (a === "--" + name && args[i + 1] && !args[i + 1].startsWith("--") ? [args[i + 1]] : []));
const flag = (name) => args.includes("--" + name);
const localDate = () => { const d = new Date(); const pad = (n) => String(n).padStart(2, "0"); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };

const root = path.resolve(opt("root", process.cwd()));
const rulesDir = path.resolve(root, opt("rules", "docs/rules"));
const strict = flag("strict");
const toPosix = (p) => p.split(path.sep).join("/");
const abs = (p) => path.resolve(root, p);
const rel = (p) => toPosix(path.relative(root, p));
const STATUSES = new Set(["proposed", "active", "conflict", "superseded", "archived"]);
const LIVE = new Set(["active", "conflict", "superseded"]);
const FORBIDDEN_CANONICAL = ["docs/history/", "docs/archive/", "tests/artifacts/"];

function hashFile(p) {
  const raw = fs.readFileSync(p, "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex");
}
// canonical 是全规则共享的规则正文，不做整文件指纹（否则改一条规则会让全部规则进入待复核）。
function targetsOf(rule) {
  const files = [...(rule.sources || []), ...(rule.tests || []), ...(rule.e2e || []), ...(rule.relatedDocs || []), rule.decisionRef];
  return [...new Set(files.filter(Boolean))];
}
function currentHashes(rule) {
  const out = {};
  for (const f of targetsOf(rule).sort()) {
    const p = abs(f);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) out[f] = hashFile(p);
  }
  return out;
}
function loadRules() {
  const errors = [];
  const rules = [];
  if (!fs.existsSync(rulesDir)) return { rules, errors: ["[E001] 规则目录不存在: " + rel(rulesDir)] };
  const names = fs.readdirSync(rulesDir).filter((n) => n.endsWith(".json")).sort();
  if (!names.length) errors.push("[E001] 规则目录里没有 *.json: " + rel(rulesDir));
  const seen = new Set();
  for (const name of names) {
    let rule;
    try { rule = JSON.parse(fs.readFileSync(path.join(rulesDir, name), "utf8")); }
    catch (e) { errors.push("[E002] JSON 解析失败 " + name + ": " + e.message); continue; }
    const id = rule.id;
    if (!id || name !== id + ".json") errors.push("[E002] 规则 ID 与文件名不一致: " + name + " vs " + id);
    if (seen.has(id)) errors.push("[E002] 规则 ID 重复: " + id);
    seen.add(id);
    if (!STATUSES.has(rule.status)) errors.push("[E002] " + id + " status 非法: " + rule.status);
    if (!rule.canonical?.file || !rule.canonical?.anchor) errors.push("[E002] " + id + " 缺少 canonical.file/anchor");
    const cf = rule.canonical?.file;
    if (cf) {
      const cfPosix = toPosix(cf);
      if (FORBIDDEN_CANONICAL.some((bad) => cfPosix.startsWith(bad))) errors.push("[E003] " + id + " 权威正文不能放在历史/归档/忽略目录: " + cf);
      const p = abs(cf);
      if (!fs.existsSync(p)) errors.push("[E003] " + id + " 权威正文不存在: " + cf);
      else if (!fs.readFileSync(p, "utf8").includes(rule.canonical.anchor)) errors.push("[E003] " + id + " 权威正文缺少锚点文本: " + rule.canonical.anchor);
    }
    if (rule.status === "superseded" && !rule.supersededBy) errors.push("[E005] " + id + " 已 superseded 但缺少 supersededBy");
    if (rule.decisionRef && !fs.existsSync(abs(rule.decisionRef))) errors.push("[E004] " + id + " 引用的决定文件不存在: " + rule.decisionRef);
    rules.push(rule);
  }
  const ids = new Set(rules.map((r) => r.id));
  for (const r of rules) {
    if (r.status === "superseded" && r.supersededBy && !ids.has(r.supersededBy)) errors.push("[E005] " + r.id + " 的 supersededBy 不存在: " + r.supersededBy);
    if (!LIVE.has(r.status)) continue;
    for (const f of targetsOf(r)) {
      if (!fs.existsSync(abs(f))) errors.push("[E004] " + r.id + " 引用的文件不存在: " + f);
    }
  }
  return { rules, errors };
}
function checkLinks(id, file, errors) {
  if (!file || !fs.existsSync(abs(file))) return;
  const text = fs.readFileSync(abs(file), "utf8");
  const re = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let m;
  while ((m = re.exec(text))) {
    const target = m[1].trim();
    if (/^(https?:|mailto:|#)/i.test(target)) continue;
    let clean;
    try { clean = decodeURIComponent(target.split("#")[0]); } catch { clean = target.split("#")[0]; }
    if (!clean) continue;
    const p = clean.startsWith("/") ? abs(clean.slice(1)) : path.resolve(path.dirname(abs(file)), clean);
    if (!fs.existsSync(p)) errors.push("[E006] " + id + " 本地链接失效: " + target + "（" + file + "）");
  }
}
function reviewState(rule, today) {
  if (!LIVE.has(rule.status)) return null;
  const cur = currentHashes(rule);
  const prev = rule.reviewedHashes || {};
  if (!rule.reviewedAt) return { rule, reason: "从未复核", changed: Object.keys(cur), hashes: cur };
  const changed = [];
  for (const k of new Set([...Object.keys(prev), ...Object.keys(cur)])) {
    if (prev[k] !== cur[k]) changed.push(k + (prev[k] && !cur[k] ? " (已删除)" : !prev[k] && cur[k] ? " (新增)" : ""));
  }
  if (changed.length) return { rule, reason: "关联文件已变化", changed, hashes: cur };
  const age = Math.floor((Date.parse(today) - Date.parse(rule.reviewedAt)) / 86400000);
  if (!Number.isFinite(age) || age > (rule.reviewAfterDays || 60)) return { rule, reason: `超过复核期限（${age} 天 > ${rule.reviewAfterDays || 60} 天）`, changed: [], hashes: cur };
  return null;
}

function runCheck() {
  const { rules, errors } = loadRules();
  const today = opt("date", localDate());
  const linkFiles = new Set();
  for (const r of rules) if (r.canonical?.file) linkFiles.add(r.canonical.file);
  for (const extra of multi("link")) {
    const p = toPosix(extra);
    if (fs.existsSync(abs(p))) linkFiles.add(p); else errors.push("[E006] 链接检查文件不存在: " + p);
  }
  for (const f of linkFiles) checkLinks(f, f, errors);
  const reviews = rules.map((r) => reviewState(r, today)).filter(Boolean);
  const conflicts = rules.filter((r) => r.status === "conflict");
  const by = (s) => rules.filter((r) => r.status === s).length;
  console.log(`规则 ${rules.length} 条（active ${by("active")} / conflict ${by("conflict")} / superseded ${by("superseded")} / proposed ${by("proposed")}），确定性错误 ${errors.length}，待复核 ${reviews.length}，冲突 ${conflicts.length}`);
  if (errors.length) { console.log("\n错误（阻断）："); for (const e of errors) console.log("  " + e); }
  if (conflicts.length) {
    console.log("\n冲突待裁定：");
    for (const r of conflicts) console.log(`  [${r.risk || "?"}] ${r.id} ${r.title || ""}（${r.canonical.file}）`);
  }
  if (reviews.length) {
    console.log("\n待复核：");
    for (const { rule, reason, changed } of reviews) {
      console.log(`  [REVIEW] ${rule.id} ${rule.title || ""} — ${reason}`);
      if (changed?.length) console.log("    变化: " + changed.join(", "));
      console.log("    核对: " + rule.canonical.file);
      if (rule.tests?.length || rule.e2e?.length) console.log("    验证: " + [...(rule.tests || []), ...(rule.e2e || [])].join(", "));
      console.log(`    复核: node tools/docs/check.mjs review --id ${rule.id} --note "<为什么规则仍成立或已更新>"`);
    }
  }
  let failed = errors.length > 0;
  if (strict) {
    const gated = reviews.filter((r) => r.rule.risk === "high").concat(conflicts.filter((r) => r.risk === "high").map((r) => ({ rule: r })));
    if (gated.length) { failed = true; console.log("\n严格模式：高风险规则存在待复核或未裁定冲突 -> " + [...new Set(gated.map((g) => g.rule.id))].join(", ")); }
  }
  process.exit(failed ? 1 : 0);
}

function runImpact() {
  const { rules, errors } = loadRules();
  const files = multi("file").map(toPosix);
  if (errors.length) { for (const e of errors) console.log(e); process.exit(1); }
  if (!files.length) { console.log("用 --file 指定准备修改的文件，例如 --file src/project/formal-writing.js"); process.exit(0); }
  let hit = 0;
  for (const r of rules) {
    const targets = targetsOf(r);
    const matched = files.filter((f) => targets.some((t) => (t.endsWith("/") ? f.startsWith(t) : f === t)));
    if (!matched.length) continue;
    hit++;
    console.log(`${r.id} ${r.title || ""} [${r.status}/${r.risk || "?"}]`);
    console.log("  权威: " + r.canonical.file);
    console.log("  命中: " + matched.join(", "));
    if (r.tests?.length || r.e2e?.length) console.log("  验证: " + [...(r.tests || []), ...(r.e2e || [])].join(", "));
  }
  console.log(hit ? `\n共 ${hit} 条相关规则。` : "没有登记规则直接关联这些文件；如改动了产品行为，请补登记或检查是否需要新增规则。");
  process.exit(0);
}

function runReview() {
  const id = opt("id");
  const note = (opt("note", "") || "").trim();
  if (!id || !note) { console.log("用法: review --id RULE-ID --note \"非空的复核依据\" [--status active|conflict|...]"); process.exit(1); }
  const p = path.join(rulesDir, id + ".json");
  if (!fs.existsSync(p)) { console.log("[E008] 找不到规则文件: " + rel(p)); process.exit(1); }
  const originalText = fs.readFileSync(p, "utf8");
  const rule = JSON.parse(originalText);
  const status = opt("status");
  if (status && !STATUSES.has(status)) { console.log("[E008] status 非法: " + status); process.exit(1); }
  if (status) rule.status = status;
  const hashes = currentHashes(rule);
  rule.reviewedAt = opt("date", localDate());
  rule.reviewedHashes = hashes;
  rule.reviewNote = note;
  fs.writeFileSync(p, JSON.stringify(rule, null, 2) + "\n", "utf8");
  const after = currentHashes(JSON.parse(fs.readFileSync(p, "utf8")));
  if (JSON.stringify(after) !== JSON.stringify(hashes)) {
    fs.writeFileSync(p, originalText, "utf8");
    console.log("[E008] 复核期间关联文件再次变化，已回滚，请重新核对: " + id);
    process.exit(1);
  }
  if (rule.status !== "active" && rule.status !== "conflict") console.log(`已复核 ${id}（status=${rule.status}，非 active/conflict 不参与新鲜度检查）`);
  else console.log(`已复核 ${id}（${Object.keys(hashes).length} 个文件指纹，${rule.reviewedAt}）`);
  process.exit(0);
}

if (cmd === "check") runCheck();
else if (cmd === "impact") runImpact();
else if (cmd === "review") runReview();
else { console.log("命令: check | impact | review"); process.exit(1); }

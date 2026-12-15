// PROTOTYPE #226 — throwaway. 用户在桌面版 RDM（BinaryGUID=False）完成编辑/新建后，一条命令判定写路径回流验收。
// 只读库 + 只读 devo；不输出任何密码。
// 用法: node --no-warnings verify-gui.mjs <Proto226.db> [devoContext=proto226] [workspace=Proto226]
import { DatabaseSync } from "node:sqlite";
import { spawnSync } from "node:child_process";

const [dbPath, ctx = "proto226", ws = "Proto226"] = process.argv.slice(2);
const db = new DatabaseSync(dbPath, { readOnly: true });
const q = (sql, ...a) => db.prepare(sql).all(...a);
const row = (name) => q("select typeof(ID) t, ID, Data from Connections where Name = ?", name);

spawnSync("devo", ["--context", ctx, "workspace", "use", ws], { windowsHide: true });
const checks = [];
const check = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail });

const total = q("select count(*) n from Connections")[0].n;
check("条目数为 41（39 原有 + AI 新建 + 人新建）", total === 41, total);
check("全库条目 ID 无二进制 GUID（RDM 未写回 BLOB）", q("select count(*) n from Connections where typeof(ID)='blob'")[0].n === 0);
// 已知：devo 写入会把 DataSourceID 存成 BLOB(16)，只报告不判失败；RDM 能否编辑这类条目由下方「AI 条目编辑落库」判定
console.log("INFO  DataSourceID 为 BLOB 的条目:", q("select Name from Connections where typeof(DataSourceID)='blob'").map((r) => r.Name));
check("无同组同名同类型重复行", q("select Name, count(*) c from Connections group by GroupName, Name, ConnectionType having c > 1").length === 0,
	q("select Name, count(*) c from Connections group by GroupName, Name, ConnectionType having c > 1").map((r) => r.Name));

const ai = row("PROTO226-AI新建");
const devoGet = (name) => JSON.parse(spawnSync("devo", ["--context", ctx, "entry", "get", name, "--json"], { encoding: "utf8", windowsHide: true }).stdout || "{}").data || {};
check("AI 新建条目仍为单行、TEXT ID", ai.length === 1 && ai[0].t === "text", ai.map((r) => r.t));
const aiHost = devoGet("PROTO226-AI新建").host || "";
check("RDM 对 AI 条目的编辑已落库（devo 读到主机 192.0.2.12）", aiHost.startsWith("192.0.2.12"), aiHost);

const human = row("PROTO226-人新建");
check("人新建条目存在且为 TEXT ID", human.length === 1 && human[0].t === "text", human.map((r) => r.t));

// devo 侧：能看到人新建条目
const devo = (...a) => spawnSync("devo", ["--context", ctx, ...a], { encoding: "utf8", windowsHide: true });
devo("workspace", "use", ws);
const list = JSON.parse(devo("entry", "list", "--json").stdout || "{}").data;
const items = Array.isArray(list) ? list : list?.entries || list?.items || [];
check("devo 能列出人新建条目", items.some((e) => e.name === "PROTO226-人新建"));
check("devo 条目数与库一致", items.length === total, `${items.length} vs ${total}`);

for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name}${c.detail !== undefined && !c.ok ? `  (${JSON.stringify(c.detail)})` : ""}`);
process.exit(checks.every((c) => c.ok) ? 0 : 1);

// PROTOTYPE #226 — throwaway. 在指定 devo context 的指定 workspace 上统计：条目数、可解密条目数、密码引用能否经 secret run 注入。
// 只输出计数与条目名，不输出任何密码；secret run 子进程只回报「环境变量非空」的退出码。
// 用法: node --no-warnings verify-devo.mjs <context> <workspace>
import { spawnSync } from "node:child_process";

const [ctx, ws] = process.argv.slice(2);
const devo = (...a) => spawnSync("devo", ["--context", ctx, ...a], { encoding: "utf8", windowsHide: true });
const j = (r) => JSON.parse(r.stdout);

const use = devo("workspace", "use", ws);
if (use.status !== 0) throw new Error(`workspace use failed: ${use.stderr || use.stdout}`);
const list = j(devo("entry", "list", "--json")).data;
const items = Array.isArray(list) ? list : list.entries || list.items || [];
const stat = { entries: items.length, protectedFields: {}, withPasswordRef: 0, secretRunOk: 0, secretRunFail: [] };
for (const it of items) {
	const d = j(devo("entry", "get", "--id", it.id, "--json")).data || {};
	const pf = d.properties?.ProtectedFields || "unprotected";
	stat.protectedFields[pf] = (stat.protectedFields[pf] || 0) + 1;
	const ref = (devo("entry", "references", "--id", it.id).stdout.match(/devo:\/\/\S+\/field\/password\b/) || [])[0];
	if (!ref) continue;
	stat.withPasswordRef++;
	const run = devo("secret", "run", "--env-ref", `P226=${ref}`, "--", "node", "-e", "process.exit(process.env.P226 ? 0 : 3)");
	if (run.status === 0) stat.secretRunOk++;
	else stat.secretRunFail.push(d.name || it.id);
}
console.log(JSON.stringify(stat, null, 1));

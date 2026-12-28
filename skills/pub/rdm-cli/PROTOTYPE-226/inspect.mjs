// PROTOTYPE #226 — throwaway. 只读检查 SQLite 库里的 GUID 存储格式、触发器与历史行数；不读任何密码字段内容。
// 用法: node --no-warnings inspect.mjs <db>
import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync(process.argv[2], { readOnly: true });
const objs = db.prepare("select name, type from sqlite_master where type in ('table','trigger') order by type, name").all();
const out = { triggers: objs.filter((o) => o.type === "trigger").length, tables: {}, blob16: 0, text36: 0 };
for (const { name } of objs.filter((o) => o.type === "table")) {
	const cols = db.prepare(`pragma table_info("${name}")`).all();
	const rows = db.prepare(`select count(*) n from "${name}"`).get().n;
	const blobs = {}, texts = {};
	for (const c of cols) {
		const b = db.prepare(`select count(*) n from "${name}" where typeof("${c.name}")='blob' and length("${c.name}")=16`).get().n;
		const t = db.prepare(`select count(*) n from "${name}" where typeof("${c.name}")='text' and length("${c.name}")=36 and "${c.name}" glob '????????-????-????-????-????????????'`).get().n;
		if (b) blobs[c.name] = b;
		if (t) texts[c.name] = t;
		out.blob16 += b;
		out.text36 += t;
	}
	if (Object.keys(blobs).length || Object.keys(texts).length) out.tables[name] = { rows, blob16: blobs, text36: texts };
}
out.databaseVersion = db.prepare("select DatabaseVersion from DatabaseInfo").get()?.DatabaseVersion;
out.connectionHistoryRows = db.prepare("select count(*) n from sqlite_master where name='ConnectionHistory'").get().n
	? db.prepare("select count(*) n from ConnectionHistory").get().n
	: null;
console.log(JSON.stringify(out, null, 1));

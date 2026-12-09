// PROTOTYPE #226 — throwaway. 把桌面版 RDM 库的副本一次性全库转成 TEXT GUID（配合 RDM SQLite 高级设置 BinaryGUID=False）。
// 只操作 <dst>，从不写 <src>；不读取任何密码字段或 .passphrase 内容（.passphrase 仅做文件复制）。
// 用法: node --no-warnings migrate.mjs <src.db> <dst.db>
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

const [src, dst] = process.argv.slice(2);
if (!src || !dst || fs.existsSync(dst)) throw new Error("need <src> <dst>, dst must not exist");

// .NET Guid.ToByteArray() 混合字节序 -> 小写连字符文本（同 rdm-bridge.mjs blobToDotNetGuid）
function guidText(u8) {
	const h = Buffer.from(u8).toString("hex");
	const r = (s) => s.match(/../g).reverse().join("");
	return `${r(h.slice(0, 8))}-${r(h.slice(8, 12))}-${r(h.slice(12, 16))}-${h.slice(16, 20)}-${h.slice(20)}`;
}

fs.copyFileSync(src, dst);
for (const ext of ["-wal", "-shm"]) if (fs.existsSync(src + ext)) fs.copyFileSync(src + ext, dst + ext);
fs.copyFileSync(src + ".passphrase", dst + ".passphrase");
execFileSync("icacls", [dst + ".passphrase", "/inheritance:r", "/grant:r", `${process.env.USERDOMAIN}\\${process.env.USERNAME}:(F)`], { stdio: "ignore" });

const db = new DatabaseSync(dst);
db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;");
const histBefore = db.prepare("select count(*) n from ConnectionHistory").get().n;
const triggers = db.prepare("select name, sql from sqlite_master where type='trigger'").all();
let converted = 0;
db.exec("BEGIN");
try {
	for (const t of triggers) db.exec(`DROP TRIGGER "${t.name}"`);
	const tables = db.prepare("select name from sqlite_master where type='table'").all().map((r) => r.name);
	for (const tbl of tables) {
		for (const { name: col } of db.prepare(`pragma table_info("${tbl}")`).all()) {
			const rows = db.prepare(`select rowid as _rid, "${col}" v from "${tbl}" where typeof("${col}")='blob' and length("${col}")=16`).all();
			const upd = db.prepare(`update "${tbl}" set "${col}" = ? where rowid = ?`);
			for (const r of rows) {
				upd.run(guidText(r.v), r._rid);
				converted++;
			}
		}
	}
	for (const t of triggers) db.exec(t.sql);
	db.exec("COMMIT");
} catch (e) {
	db.exec("ROLLBACK");
	throw e;
}
const histAfter = db.prepare("select count(*) n from ConnectionHistory").get().n;
const trigAfter = db.prepare("select count(*) n from sqlite_master where type='trigger'").get().n;
db.close();
console.log(JSON.stringify({ dst, converted, triggers: `${triggers.length}->${trigAfter}`, connectionHistory: `${histBefore}->${histAfter}` }));

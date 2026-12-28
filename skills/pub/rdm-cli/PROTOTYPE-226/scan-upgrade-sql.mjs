// PROTOTYPE #226 — throwaway. 在 RDM 程序集的 UTF-16 字符串常量里找 SQLite 升级/建表脚本，
// 判断「schema 升级」是否会以二进制形式写入 GUID（会则破坏全库 TEXT 化方案）。
// 用法: node scan-upgrade-sql.mjs <dll...>
import fs from "node:fs";

const PAT = /(ALTER TABLE|CREATE TABLE|INSERT INTO|UPDATE \w+ SET|randomblob|X'|BinaryGUID|DatabaseVersion)/i;
for (const f of process.argv.slice(2)) {
	const s = fs.readFileSync(f).toString("utf16le") + "\n" + fs.readFileSync(f).subarray(1).toString("utf16le");
	const hits = new Set();
	for (const m of s.matchAll(/[\x20-\x7e\r\n\t]{12,}/g)) if (PAT.test(m[0])) hits.add(m[0].replace(/\s+/g, " ").trim().slice(0, 220));
	console.log(`== ${f.split(/[\\/]/).pop()}: ${hits.size}`);
	for (const h of [...hits].slice(0, +(process.env.MAX || 40))) console.log("  " + h);
}

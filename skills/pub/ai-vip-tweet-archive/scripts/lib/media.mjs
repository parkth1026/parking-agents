// media.mjs — pbs 原图下载（?name=orig 直下，尖刺实证）
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { photoBasename } from "./fx.mjs";

// → {ok:true, file:"assets/X.png", bytes} | {ok:false, file, reason}
export async function downloadPhoto(transport, url, entryDir) {
  const base = photoBasename(url);
  const file = `assets/${base}`;
  if (!base) return { ok: false, file, reason: "bad url" };
  let res;
  try {
    res = await transport.get(url, { headers: { Accept: "image/*" } });
  } catch (e) {
    return { ok: false, file, reason: `network: ${String(e.message || e).slice(0, 80)}` };
  }
  if (res.status !== 200 || !/^image\//i.test(res.contentType)) {
    return { ok: false, file, reason: `HTTP ${res.status} ${res.contentType}` };
  }
  const abs = join(entryDir, file);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, res.body);
  return { ok: true, file, bytes: res.body.length };
}

// 找 engineering-canon 的 canon.mjs。parking-mode 孵化时与它同在 .agents/skills/，
// 晋级后可能分属 skills/ 下不同分类，所以同级找不到时向上逐层找这两种布局。
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SKILL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const CANON_REL = join("engineering-canon", "scripts", "canon.mjs");

function categories(skillsDir) {
  try {
    return readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(skillsDir, e.name));
  } catch {
    return [];
  }
}

export function locateCanon(from = SKILL_DIR) {
  const sibling = join(from, "..", CANON_REL);
  if (existsSync(sibling)) return sibling;
  for (let dir = from; dirname(dir) !== dir; dir = dirname(dir)) {
    const candidates = [join(dir, ".agents", "skills", CANON_REL), ...categories(join(dir, "skills")).map((c) => join(c, CANON_REL))];
    const found = candidates.find((p) => existsSync(p));
    if (found) return found;
  }
  return null;
}

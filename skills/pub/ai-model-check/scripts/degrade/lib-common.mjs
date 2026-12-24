/** 降智检测的公共层：启动上下文与会话里的推理步解析。 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { readJsonSafe, resolveCodexHome, resolveStateDir, shortHash } from "../shared/lib-common.mjs";
import { listRolloutFiles, readCodexAuth, readLineBuffers, readLineHead } from "../shared/lib-codex-io.mjs";

/** config.toml 顶层的 model；没有时取模型目录里的第一个。 */
function readDefaultModel(codexHome) {
  let text = "";
  try {
    text = readFileSync(path.join(codexHome, "config.toml"), "utf8");
  } catch {
    // 没有 config.toml 时用模型目录
  }
  const topLevel = text.split(/^\s*\[/m)[0];
  const configured = topLevel.match(/^\s*model\s*=\s*["']?([^"'#\r\n]+?)["']?\s*(?:#.*)?$/m)?.[1];
  return configured || readJsonSafe(path.join(codexHome, "models_cache.json"))?.models?.[0]?.slug || null;
}

/** degrade-check 的启动上下文。读取登录信息的同时登记凭据，所以必须先于任何输出。 */
export function loadContext(opts) {
  const codexHome = resolveCodexHome(opts.codexHome);
  const auth = readCodexAuth(codexHome);
  const oai = (auth?.idClaims ?? auth?.accessClaims)?.["https://api.openai.com/auth"] || {};
  const accountHash = shortHash(auth?.raw.tokens?.account_id || oai.chatgpt_account_id);
  return {
    codexHome,
    stateDir: resolveStateDir(opts.stateDir),
    accountHash,
    planType: oai.chatgpt_plan_type || null,
    account: !opts.account || opts.account === "current" ? accountHash : opts.account,
    defaultModel: readDefaultModel(codexHome),
  };
}

export function loadSessions(codexHome) {
  return listRolloutFiles(codexHome).map(parseRolloutFile).filter(Boolean);
}

/** 解析单个会话记录：账号哈希、客户端版本，以及按时间排列的推理步。 */
export function parseRolloutFile(filePath) {
  let accountHash = "unknown";
  let cliVersion = null;
  let model = null;
  let effort = null;
  let prevTotalReasoning = 0;
  const steps = [];
  try {
    for (const lineBuf of readLineBuffers(filePath)) {
      const { ts, type, payloadType } = readLineHead(lineBuf);
      const isTokenCount = type === "event_msg" && payloadType === "token_count";
      if (type !== "session_meta" && type !== "turn_context" && !isTokenCount) continue;
      let payload;
      try {
        payload = JSON.parse(lineBuf.toString("utf8")).payload || {};
      } catch {
        continue;
      }
      if (type === "session_meta") {
        if (payload.creator_account_id) accountHash = shortHash(payload.creator_account_id);
        cliVersion = payload.cli_version || cliVersion;
      } else if (type === "turn_context") {
        model = payload.model || model;
        effort = payload.effort || effort;
      } else {
        const total = payload.info?.total_token_usage?.reasoning_output_tokens;
        const last = payload.info?.last_token_usage?.reasoning_output_tokens;
        if (typeof total === "number" && total > prevTotalReasoning) {
          steps.push({
            ts,
            model: model || "unknown",
            effort: effort || "unknown",
            planType: payload.rate_limits?.plan_type || null,
            reasoningTokens: typeof last === "number" ? last : total - prevTotalReasoning,
          });
          prevTotalReasoning = total;
        }
      }
    }
  } catch {
    // 文件在扫描期间被归档移动或被占用：跳过这一个会话，不让整次运行失败
    return null;
  }
  return { filePath, accountHash, cliVersion, steps };
}

export function requireInt(name, value, min, max) {
  if (value === undefined) return;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`--${name} 必须是 ${min}~${max} 之间的整数`);
  }
}

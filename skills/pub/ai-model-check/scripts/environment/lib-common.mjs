/**
 * 环境体检的公共层：把共享层的输出函数固定为“保留回环与私网地址”，便于判断代理是否指向本机。
 * 本模块的一切输出都走这里，不直接用共享层的同名函数。
 */

import * as shared from "../shared/lib-common.mjs";

export const REDACT_OPTS = { preserveLocal: true };

export const redactText = (value) => shared.redactText(value, REDACT_OPTS);
export const redactExcerpt = (text, max) => shared.redactExcerpt(text, max, REDACT_OPTS);
export const appendJsonl = (filePath, data) => shared.appendJsonl(filePath, data, REDACT_OPTS);
export const quotaGate = (opts, plan) => shared.quotaGate(opts, plan, REDACT_OPTS);
export const finishReport = (opts, report, human) => shared.finishReport(opts, report, human, "env", REDACT_OPTS);

/** 只保留 URL 的协议与主机，去掉凭据、路径与查询串。 */
export function urlHost(raw) {
  try {
    const u = new URL(String(raw));
    return { protocol: u.protocol.replace(":", ""), host: u.hostname.toLowerCase(), port: u.port || null, display: `${u.protocol}//${u.host}` };
  } catch {
    return null;
  }
}

// lark-meeting-refine：从用户粘贴的链接或 token 里取 token。asr-fix.mjs 与回归门 verify-asr-fixture.mjs 共用。
// 妙记 token 是 24 位小写字母数字；docx token 是 20 位以上字母数字（取链接里第一段这样的串）。
export const minuteToken = (v) => (String(v).match(/\/minutes\/([a-z0-9]{24})/) || String(v).match(/\b([a-z0-9]{24})\b/) || [])[1];
export const docToken = (v) => (String(v).match(/[A-Za-z0-9]{20,}/) || [])[0];

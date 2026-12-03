# 长评论读取与写入核验

列表使用分页 NDJSON。逐行解析完整记录，确认 glab 退出成功后再输出摘要。以下 PowerShell 示例列出人工评论的 ID 和正文长度。

~~~powershell
$notesPath = "projects/$projectId/issues/$issueIid/notes"
$notes = @(glab api --paginate --output ndjson "${notesPath}?per_page=100" |
    ForEach-Object { $_ | ConvertFrom-Json -ErrorAction Stop })
if ($LASTEXITCODE) { throw "读取评论失败" }
$notes | Where-Object { !$_.system } | Select-Object id, created_at, @{n='chars';e={$_.body.Length}}
~~~

要读某条正文，按 ID 请求 `$notesPath/$noteId`，解析后取 body。模型上下文有限时，在 body 内按标题、行或关键词分段展示，保留 ID 和全文长度。保留 JSON 原文时直接写文件，stderr 独立。对原始响应使用 head -c 会破坏 JSON 边界，也可能截断 UTF-8 字符。

发布经审核的 Markdown 时，从 UTF-8 文件读取全文，使用 JSON 序列化和 glab api --input 提交。提交前分页查找同作者、同正文的既有评论；超时或中断后先重复查询。通过返回的 ID 单独 GET，按双方约定的末尾换行口径核对正文。发布意图相同且已有匹配时复用其链接。此查重适用于单写入者。长正文可在开头给摘要与小标题，保留证据和原文。
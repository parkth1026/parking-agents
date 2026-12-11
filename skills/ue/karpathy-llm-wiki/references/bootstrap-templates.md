# 全新 wiki 的三份基础文件模板

从 SKILL.md「wiki 初始化」挪来（2026-12-11）。只在启动全新 wiki、三份基础文件都还不存在时读：按下面的模板创建 `SCHEMA.md`、`index.md`、`log.md`。模板保持英文——wiki 页面与基础文件是英文产物。

## SCHEMA.md

```markdown
# Wiki Schema

## Domain
LLMs, deep learning, AI research, ML systems, and related topics.

## Tag Taxonomy
<!-- At initialization, copy the FULL tag groups from
     references/tagging-taxonomy.md into this section, REPLACING this comment.
     STRIP the backticks and descriptions: SCHEMA lists bare tokens
     (e.g. `- person`), because that is what the validator parses. That file is
     the single source of truth for tags — do not maintain a second, diverging
     list here. -->

## Page Types
<!-- Optional. Base types (entity/concept/source/comparison/query) are always
     valid; list ONLY deployment-specific extensions here, one per line
     (e.g. `- jenkins-error`). The validator reads this section. -->

## Page Directories
<!-- Optional. List additional page directories beyond the canonical five
     (e.g. `- details/`). The validator resolves [[links]] and counts pages
     there. Leave empty for a standard LLM-domain wiki. -->

## Conventions
- Page titles use Title Case
- Tags use lowercase-kebab-case
- Dates use YYYY-MM-DD format
- Files use UTF-8 without BOM; LF or CRLF line endings both accepted
```

## index.md

```markdown
# Wiki Index

> Auto-maintained catalog. One line per page: `- Page Name — one-line description`
> This file is the catalog, not the corpus — a miss here is not a miss of the wiki.
> Query protocol: (1) scan this catalog; (2) on miss, grep frontmatter by the SCHEMA.md tag taxonomy, then grep page bodies with >=2 term forms (CJK / English / abbreviation); (3) still nothing -> state "not covered by this wiki" explicitly. Never fill gaps from model memory.

## Entities

## Concepts

## Sources

## Comparisons

## Queries
```

## log.md

```markdown
# Wiki Log

> Append-only record of all wiki operations. Most recent entries at the bottom.

| Date | Operation | Details |
|------|-----------|---------|
```


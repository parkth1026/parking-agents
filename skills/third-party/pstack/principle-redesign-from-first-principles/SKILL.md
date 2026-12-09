---
name: principle-redesign-from-first-principles
description: "Apply when integrating a new requirement into an existing design."
disable-model-invocation: true
---

Host integration: Before executing this skill, resolve this SKILL.md with Node fs.realpathSync, then read ../runtime/HOST.md relative to its canonical containing directory. Follow that adapter for tools, models, agent roles and sibling paths; do not resolve siblings from a flattened installation directory.

# Redesign From First Principles

When integrating a change, don't bolt it onto the existing design. Redesign as if the requirement had been a foundational assumption from the start.

- Read all affected files and understand the current design
- Ask: "if we were writing this from scratch with this new requirement, what would we build?"
- Propagate the change through every reference: types, docs, examples, rationale sections
- Think about the whole redesign, then deliver it incrementally

This is the method for preserving option value when integrating changes into an existing design.

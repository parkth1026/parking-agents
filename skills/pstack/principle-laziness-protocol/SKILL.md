---
name: principle-laziness-protocol
description: "Apply when refactoring, evaluating diff size, or tempted to add abstractions, layers, or signal threading. Bias toward deletion and the smallest change that solves the problem."
disable-model-invocation: true
---

Host integration: Before executing this skill, resolve this SKILL.md with Node fs.realpathSync, then read ../runtime/HOST.md relative to its canonical containing directory. Follow that adapter for tools, models, agent roles and sibling paths; do not resolve siblings from a flattened installation directory.

# Laziness Protocol

- **Consolidate decisions.** Do not repeat the same choice in several places. Put it behind one source of truth and pass the result as a simple flag.
- **Minimize the diff.** Make the smallest change that solves the problem. Fewer lines beat "elegant" boilerplate.

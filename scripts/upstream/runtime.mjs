import fs from 'node:fs';

export const runtimeInputs = [new URL('./runtime.mjs', import.meta.url), new URL('./templates/resolve.mjs', import.meta.url)];

export function runtimeFiles(source, files, selected) {
  const root = `${source.target}/runtime`;
  const output = new Map();
  const add = (p, text) => output.set(`${root}/${p}`, Buffer.from(text));
  if (files.has('LICENSE')) add('LICENSE', files.get('LICENSE'));
  const aliases = Object.fromEntries(selected.map(item => [item.name, item.directory.slice(source.target.length + 1)]));
  add('names.json', JSON.stringify(aliases, null, 2) + '\n');
  add('resolve.mjs', fs.readFileSync(new URL('./templates/resolve.mjs', import.meta.url)));
  add('HOST.md', `# pstack host adapter

Read this before following upstream tool, model, path or autonomy instructions. The session's system/developer instructions and the operator's instructions take precedence. This adapter replaces upstream Cursor-specific execution defaults on other hosts; it does not grant permissions.

## Resolve the installed source

An installed skill may be a directory link in a flattened skills directory. Resolve the current SKILL.md with Node fs.realpathSync first. Interpret sibling paths from its canonical source directory, never from the flattened installation root.

Use the resolver next to this document to find a skill, playbook or role:

\`node <canonical-runtime>/resolve.mjs --skill pstack-unslop\`

\`node <canonical-runtime>/resolve.mjs --playbook investigation\`

\`node <canonical-runtime>/resolve.mjs --agent poteto-agent\`

The names table maps installation identities to original source directories. Relative file links keep their upstream directory semantics. Read the resolved leaf document in full, including any principle you apply.

## Codex tools and roles

Use the tool schema actually exposed by the current session. Task maps to the native subagent tool (spawn_agent); AskQuestion maps to an available user-question tool or plain chat. Do not send Task-only fields to Codex.

The main chat runs poteto-mode and owns the playbook. For poteto-agent and comment-sicko, use registered custom roles pstack-poteto-agent and pstack-comment-sicko when the schema supports an agent type. If the native tool only accepts a task/prompt, load the matching role document into that fresh agent's kickoff. This is an explicit role adapter, not a claim that Cursor agent types exist in Codex.

Begin every delegate kickoff with the worker.md read required by poteto-mode, followed by this adapter, the resolved role and the task. Always give poteto-agent the canonical poteto-mode/SKILL.md path. No search of ~/.cursor/plugins is needed when that path is supplied.

For generalPurpose use a native general agent with the caller's scope. readonly is a scope instruction and must be checked against actual artifacts; custom roles inherit host permissions. An explorer role alone is not a separate read-only security boundary. A comment-sicko delegate reports findings and must never modify the application.

Only pass supported native fields. Omit run_in_background when the host already runs agents asynchronously. Do not create worktrees unless the operator permits it. Keep the parent alive and wait for actual completion before reporting a delegate result.

## Model selection

Use the operator's explicit role model/effort or a registered role profile. Do not send upstream Cursor model slugs to another provider. In acceptance runs every parent and child uses the recorded low-capability model/effort. A rejected model, missing role or fallback is a failed run; never omit model to silently inherit a stronger parent.

Outside acceptance, a custom role without a model inherits the user's host selection. The operator can pin a model and effort with scripts/pstack-runtime.mjs install-agents. Do not replace their production model with an acceptance default. A cross-vendor panel requires actual distinct supported models; same-model agents cannot be reported as diverse reviewers.

## Unsupported surfaces

Cursor Automations, Bugbot, cloud agents and cursor-team-kit are external capabilities. If a workflow requires a missing capability, state that limitation and leave its dependent outcome unverified. Do not manufacture a URL, order, review or execution receipt. Benny remains dormant unless separately configured and authorized.

Only actions authorized by the operator and current session are allowed. Upstream blanket autonomy language does not authorize messages, deployments, force pushes or deleting unrelated data.

## Registration and provenance

The runtime is generated from the locked pstack snapshot. Never edit generated role or skill files directly. Install project-local Codex roles with scripts/pstack-runtime.mjs; it refuses to overwrite unmanaged/customized files.

Codex registration reference: https://learn.chatgpt.com/docs/agent-configuration/subagents
`);
  for (const role of ['poteto-agent', 'comment-sicko']) {
    const original = files.get(`agents/${role}.md`);
    if (!original) throw new Error(`Missing upstream agent: ${role}`);
    const body = original.toString('utf8').replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
    add(`agents/${role}.md`, `# Host integration\n\nRead ../HOST.md relative to this role's canonical file path. The canonical poteto-mode skill is ../../poteto-mode/SKILL.md and worker rules are ../../poteto-mode/worker.md. Apply the caller's model profile; upstream model defaults do not override it. The original role follows.\n\n${body}`);
  }
  return output;
}

export function runtimeBootstrap(text) {
  const header = `\nHost integration: Before executing this skill, resolve this SKILL.md with Node fs.realpathSync, then read ../runtime/HOST.md relative to its canonical containing directory. Follow that adapter for tools, models, agent roles and sibling paths; do not resolve siblings from a flattened installation directory.\n`;
  return text.replace(/^(---\n[\s\S]*?\n---\n)/, `$1${header}`);
}

#!/usr/bin/env node
/**
 * Invariant #1: skill bodies name ACTIONS, never tools.
 *
 * A skill body that says "use the Agent tool" or "call read_file" is correct on
 * exactly one harness and silently wrong on the other seven -- the model either
 * invents a tool call that does not exist, or refuses because it cannot find the
 * named tool. Neither failure is visible until someone runs that skill on that
 * platform.
 *
 * The fix for a missing capability is ALWAYS a line in that harness's inline
 * mapping (.pi/extensions, .opencode/plugins, .kimi-plugin skillInstructions),
 * never an edit to a skill body. This test is what keeps that true.
 *
 * Run: node tests/skills/test-no-tool-names.mjs
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const scanRoots = [join(repoRoot, "skills"), join(repoRoot, ".agents", "skills")].filter(existsSync);

function resolveCandidateFiles(argv) {
	const pathsIdx = argv.indexOf("--paths");
	if (pathsIdx !== -1) {
		const rawPaths = argv.slice(pathsIdx + 1).filter((a) => !a.startsWith("--"));
		const files = [];
		for (const p of rawPaths) {
			const abs = resolve(repoRoot, p);
			if (!existsSync(abs)) continue;
			const st = statSync(abs);
			if (st.isDirectory()) files.push(...collectMarkdown(abs));
			else if (abs.endsWith(".md")) files.push(abs);
		}
		return files;
	}
	if (argv.includes("--tracked")) {
		const out = execFileSync("git", ["ls-files", "-z", "--", "skills", ".agents/skills"], {
			cwd: repoRoot,
			encoding: "utf8",
		});
		return out
			.split("\0")
			.filter((rel) => rel.endsWith(".md"))
			.map((rel) => join(repoRoot, rel))
			.filter(existsSync);
	}
	return scanRoots.flatMap(collectMarkdown);
}
// Tool names that must not appear in a skill body, grouped by the harness whose
// vocabulary they belong to.
const DENIED = {
	"VS Code Copilot": [
		"read_file",
		"create_file",
		"replace_string_in_file",
		"multi_replace_string_in_file",
		"run_in_terminal",
		"grep_search",
		"file_search",
		"list_dir",
		"manage_todo_list",
		"runSubagent",
		"vscode_askQuestions",
		"fetch_webpage",
		"get_errors",
	],
	"Claude Code": [
		"TodoWrite",
		"TodoRead",
		"MultiEdit",
		"subagent_type",
		"Agent tool",
		"Task tool",
		"Skill tool",
		"AskUserQuestion",
		"WebFetch",
		"WebSearch",
	],
	Other: [
		"spawn_agent",
		"invoke_agent",
		"invoke_subagent",
		"activate_skill",
		"write_todos",
		"apply_patch",
		"todowrite",
		"webfetch",
		"read_many_files",
		"run_shell_command",
		"list_directory",
		"google_web_search",
		"write_to_file",
		"replace_file_content",
	],
};

// Paths (repo-relative, forward slashes) exempt from the rule, and why.
//
// skills/in-progress/making-skills-cross-platform/scripts/check-skill-repo.mjs
// applies the same invariant via its --allow flag. Every exemption whose
// category falls inside a check:repo scan root must also be passed as --allow
// in package.json's check:repo script — keep both in sync.
const ALLOWLIST = [
	// Everything under third-party/ is generated from upstream by
	// scripts/sync-upstream-skills.mjs and kept as the upstream text; rewording a
	// tool name would fork it and fail `check`. Host behavior is labelled NOT_RUN
	// in each sync report. check:repo mirrors this with --allow on each Matt group it scans.
	"skills/third-party/",
	// Replay records are verbatim session timelines (tool calls of the replayed
	// session), not instructions to an agent; tool names there are data.
	".agents/skills/parking-mode/evals/replay/",
	// Subject matter IS the tool-name vocabulary: this deprecated skill
	// converts between harness tool tables. Exempt by location (dev side)
	// before the reorg moved it into the tree; check:repo does not scan
	// deprecated/.
	"skills/deprecated/claude-to-vscode-skill-converter/",
	// The cross-platform authoring guide documents each harness's tool
	// vocabulary in references/harness-blueprint.md — the table of tool
	// names is the content. Same subject-matter class; check:repo does not
	// scan in-progress/.
	"skills/in-progress/making-skills-cross-platform/",
	// Deliberate tool-capability note with an explicit no-tool fallback
	// ("宿主没有该工具时退化为编号文本") — naming the tool is the information.
	// check:repo does not scan workflow/.
	"skills/workflow/workflow-interview/references/asking.md",
	// Per-host recipe for pinning the eval model: the Codex spawn_agent call and
	// its model/reasoning_effort parameters ARE the content. check:repo does not
	// scan workflow/.
	"skills/workflow/parking-skill-creator/references/eval-models.md",
];

const failures = [];

for (const file of resolveCandidateFiles(process.argv.slice(2))) {
	const rel = relative(repoRoot, file).replace(/\\/g, "/");
	if (ALLOWLIST.some((prefix) => rel.startsWith(prefix))) continue;

	// `allowed-tools: Bash(...)` in frontmatter is native platform syntax, not a
	// body instruction -- strip frontmatter before scanning.
	const lines = stripFrontmatter(readFileSync(file, "utf8")).split(/\r?\n/);

	lines.forEach((line, i) => {
		for (const [harness, names] of Object.entries(DENIED)) {
			for (const name of names) {
				const pattern = new RegExp(`(^|[^\\w-])${escapeRegExp(name)}([^\\w-]|$)`);
				if (pattern.test(line)) {
					failures.push(
						`${rel}:${i + 1} names the ${harness} tool '${name}' — ` +
							`describe the action instead, and map it in references/<harness>-tools.md`
					);
				}
			}
		}
	});
}

function collectMarkdown(dir) {
	const found = [];
	for (const e of readdirSync(dir, { withFileTypes: true })) {
		const p = join(dir, e.name);
		if (e.isDirectory()) found.push(...collectMarkdown(p));
		else if (e.name.endsWith(".md")) found.push(p);
	}
	return found;
}

function stripFrontmatter(content) {
	const match = content.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n([\s\S]*)$/);
	return match ? match[1] : content;
}

function escapeRegExp(s) {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

if (failures.length > 0) {
	console.error(`FAIL — ${failures.length} tool name(s) in skill bodies:\n`);
	for (const f of failures) console.error(`  ✗ ${f}`);
	process.exit(1);
}

console.log("PASS — no harness tool names in skill bodies");

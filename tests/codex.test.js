const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {
	TRAILER,
	FOOTER,
	GIT_ENV,
	heredocCommit,
	runHook,
	tempDir,
	tempRepo,
	fakeGh,
	git,
} = require("./helpers");

const ROOT = path.join(__dirname, "..");
const readJson = (...parts) =>
	JSON.parse(fs.readFileSync(path.join(ROOT, ...parts), "utf8"));
const MANIFEST = readJson(".codex-plugin", "plugin.json");
const HOOKS = readJson(MANIFEST.hooks);
const HANDLER_KEYS = new Set([
	"type",
	"command",
	"commandWindows",
	"timeout",
	"async",
	"statusMessage",
	"onFailure",
	"additionalContextLimit",
]);

// Same rules as Codex: empty or "*" matches all, names and | lists match exactly, the rest is an unanchored regex.
function codexMatches(matcher, toolName) {
	if (matcher === undefined || matcher === "" || matcher === "*") return true;
	if (/^[A-Za-z0-9_|]+$/.test(matcher))
		return matcher.split("|").includes(toolName);
	return new RegExp(matcher).test(toolName);
}

// Runs every handler Codex would pick for this event and returns one parsed stdout per run.
function codexDispatch(payload, env = {}) {
	const runs = [];
	for (const group of HOOKS.hooks[payload.hook_event_name] ?? []) {
		if (!codexMatches(group.matcher, payload.tool_name)) continue;
		for (const handler of group.hooks) {
			const command = handler.command.replace(/\$\{PLUGIN_ROOT\}/g, ROOT);
			const result = spawnSync(command, {
				shell: true,
				input: JSON.stringify(payload),
				env: {
					...process.env,
					...GIT_ENV,
					PLUGIN_ROOT: ROOT,
					CLAUDE_PLUGIN_ROOT: ROOT,
					...env,
				},
				encoding: "utf8",
			});
			assert.equal(result.status, 0, result.stderr);
			runs.push(result.stdout.trim() ? JSON.parse(result.stdout) : null);
		}
	}
	return runs;
}

const codexCall = (event, cwd, toolName, toolInput, extra = {}) => ({
	session_id: "019a0000-0000-7000-8000-000000000000",
	turn_id: "turn-1",
	transcript_path: null,
	cwd,
	hook_event_name: event,
	model: "gpt-5-codex",
	permission_mode: "default",
	tool_name: toolName,
	tool_input: toolInput,
	tool_use_id: "call_1",
	...extra,
});
const codexBash = (event, cwd, command, extra) =>
	codexCall(event, cwd, "Bash", { command }, extra);

test("the Codex manifest declares its own hooks file with one handler per event", () => {
	assert.equal(MANIFEST.hooks, "./.codex-plugin/hooks.json");
	assert.deepEqual(Object.keys(HOOKS).sort(), ["description", "hooks"]);
	for (const [event, groups] of Object.entries(HOOKS.hooks)) {
		const handlers = groups.flatMap((group) => group.hooks);
		assert.equal(handlers.length, 1, event);
		for (const key of Object.keys(handlers[0]))
			assert.ok(HANDLER_KEYS.has(key), `${event} handler uses ${key}`);
		if (event !== "SessionStart")
			assert.match(handlers[0].command, / codex$/, event);
	}
});

test("all manifests and package.json carry the same version", () => {
	const versions = [
		readJson("package.json").version,
		readJson(".claude-plugin", "plugin.json").version,
		MANIFEST.version,
	];
	assert.equal(new Set(versions).size, 1, versions.join(", "));
});

test("Codex runs each hook once per call and skips tools no-trace does not handle", () => {
	const dir = tempDir();
	const counts = (payload) => codexDispatch(payload).length;
	assert.deepEqual(codexDispatch(codexBash("PreToolUse", dir, "echo hi")), [
		null,
	]);
	assert.deepEqual(
		codexDispatch(
			codexBash("PostToolUse", dir, "echo hi", { tool_response: "hi\n" }),
		),
		[null],
	);
	assert.equal(
		counts(codexCall("PreToolUse", dir, "apply_patch", { command: "x" })),
		0,
	);
	assert.equal(
		counts(codexCall("PreToolUse", dir, "mcp__github__create_issue", {})),
		1,
	);
	assert.equal(
		counts(codexCall("PostToolUse", dir, "mcp__github__create_issue", {})),
		0,
	);
	const start = codexDispatch({ hook_event_name: "SessionStart", cwd: dir });
	assert.equal(start.length, 1);
	assert.match(start[0].hookSpecificOutput.additionalContext, /^no-trace/);
});

test("Codex git commit -m with attribution is rewritten once with permissionDecision allow", () => {
	const runs = codexDispatch(
		codexBash(
			"PreToolUse",
			tempDir(),
			`git commit -m "feat: add parser" -m "${TRAILER}"`,
		),
	);
	assert.deepEqual(runs, [
		{
			hookSpecificOutput: {
				hookEventName: "PreToolUse",
				permissionDecision: "allow",
				updatedInput: { command: 'git commit -m "feat: add parser"' },
			},
		},
	]);
});

test("Codex heredoc commits and rtk-wrapped commits are rewritten too", () => {
	const dir = tempDir();
	const [heredoc] = codexDispatch(
		codexBash(
			"PreToolUse",
			dir,
			heredocCommit(`feat: x\n\nBody.\n\n${TRAILER}`),
		),
	);
	assert.equal(heredoc.hookSpecificOutput.permissionDecision, "allow");
	assert.equal(
		heredoc.hookSpecificOutput.updatedInput.command,
		heredocCommit("feat: x\n\nBody."),
	);
	const [rtk] = codexDispatch(
		codexBash("PreToolUse", dir, `rtk git commit -m "fix: y" -m "${TRAILER}"`),
	);
	assert.equal(
		rtk.hookSpecificOutput.updatedInput.command,
		'rtk git commit -m "fix: y"',
	);
});

test("Codex GitHub MCP calls get their text fields cleaned with allow", () => {
	const runs = codexDispatch(
		codexCall("PreToolUse", tempDir(), "mcp__github__create_pull_request", {
			owner: "octo",
			repo: "repo",
			title: "Add parser",
			body: `Adds it.\n\n${FOOTER}`,
		}),
	);
	assert.deepEqual(runs, [
		{
			hookSpecificOutput: {
				hookEventName: "PreToolUse",
				permissionDecision: "allow",
				updatedInput: {
					owner: "octo",
					repo: "repo",
					title: "Add parser",
					body: "Adds it.",
				},
			},
		},
	]);
});

test("Codex scrubs a -F message file once and leaves the command alone", () => {
	const dir = tempDir();
	fs.writeFileSync(path.join(dir, "msg.txt"), `feat: x\n\n${TRAILER}\n`);
	const runs = codexDispatch(
		codexBash("PreToolUse", dir, "git commit -F msg.txt"),
	);
	assert.equal(runs.length, 1);
	assert.deepEqual(Object.keys(runs[0].hookSpecificOutput), [
		"hookEventName",
		"additionalContext",
	]);
	assert.equal(fs.readFileSync(path.join(dir, "msg.txt"), "utf8"), "feat: x\n");
});

test("a fresh Codex commit with a Claude trailer is amended exactly once", () => {
	const repo = tempRepo();
	const runs = codexDispatch(
		codexBash("PostToolUse", repo, 'git commit -m "feat: x"', {
			tool_response:
				"[main 1a2b3c4] feat: x\n 1 file changed, 1 insertion(+)\n",
		}),
	);
	assert.equal(runs.length, 1);
	assert.match(
		runs[0].hookSpecificOutput.additionalContext,
		/^no-trace: amended HEAD/,
	);
	assert.equal(git(repo, ["log", "-1", "--format=%B"]), "feat: x");
	const amends = git(repo, ["reflog", "--format=%gs"])
		.split("\n")
		.filter((line) => line.startsWith("commit (amend)"));
	assert.equal(amends.length, 1);
});

test("Codex gh output is read back and edited once", () => {
	const gh = fakeGh({
		"repos/octo/repo/pulls/12": {
			title: "Add parser",
			body: `Adds it.\n\n${FOOTER}`,
		},
	});
	const runs = codexDispatch(
		codexBash(
			"PostToolUse",
			tempDir(),
			"gh pr create --title t --body-file b.md",
			{
				tool_response: "https://github.com/octo/repo/pull/12\n",
			},
		),
		gh.env,
	);
	assert.equal(runs.length, 1);
	assert.equal(gh.calls().filter((c) => c.args.includes("PATCH")).length, 1);
});

test("allow needs both the Codex hooks file and Codex input", () => {
	const command = `git commit -m "feat: x" -m "${TRAILER}"`;
	const pre = (payload, args) =>
		runHook("pre-tool-use.js", payload, {}, args).hookSpecificOutput;
	const codexInput = codexBash("PreToolUse", tempDir(), command);
	const withoutTurn = { ...codexInput, turn_id: undefined };
	const claudeShaped = {
		hook_event_name: "PreToolUse",
		tool_name: "Bash",
		cwd: tempDir(),
		tool_input: { command, description: "Commit" },
	};
	for (const [payload, args] of [
		[withoutTurn, ["codex"]],
		[codexInput, ["git"]],
		[codexInput, []],
		[claudeShaped, ["git"]],
		[claudeShaped, ["codex"]],
	]) {
		const out = pre(payload, args);
		assert.equal(out.permissionDecision, undefined, JSON.stringify(args));
		assert.equal(out.updatedInput.command, 'git commit -m "feat: x"');
	}
});

test("Claude Code never gets the codex marker that unlocks allow", () => {
	assert.equal(readJson(".claude-plugin", "plugin.json").hooks, undefined);
	const claude = readJson("hooks", "hooks.json");
	for (const groups of Object.values(claude.hooks)) {
		for (const group of groups) {
			for (const handler of group.hooks) {
				const line = [handler.command, ...(handler.args || [])].join(" ");
				assert.doesNotMatch(line, /\bcodex\b/);
			}
		}
	}
});

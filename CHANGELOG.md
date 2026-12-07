# Changelog

## 0.2.0 - 2026-12-07

- Codex support. The plugin ships `.codex-plugin/plugin.json`, which points Codex at its own hooks file. Codex ignores `if` filters, so with `hooks/hooks.json` every shell command started four PreToolUse and three PostToolUse hooks, and one `git commit` was checked three times. In Codex each event now has one handler, and the scripts check the command themselves.
- In Codex, git, gh and glab commands and GitHub MCP calls are now cleaned before they run. Codex rejected the rewritten input without `permissionDecision: "allow"`, so commands were never rewritten and only the message-file scrub, the amend and the GitHub edit worked. The hook now adds `allow` to a rewrite in Codex only. Codex applies its approval policy and sandbox to the new command, the same as if the model had sent it. Output in Claude Code is unchanged.
- Codex users upgrading from 0.1.3: run `/hooks` and trust the three new hooks. Until then Codex runs none of them, and `codex exec` gives no warning.

## 0.1.3 - 2026-09-24

- Subject lines with a component prefix such as `ai-gateway:` or `claude-client:` are kept. Only the trailer keys tools use (`Claude-Session`, `AI-Assisted`, `X-AI-*`) are stripped.
- Trailers of people at AI companies are kept. A tool name now has to appear in the display name, or the address has to be Anthropic's noreply, for a trailer to go.
- Feature descriptions such as "Built with the OpenAI SDK" or "Powered by Gemini" are kept. Only authorship verbs (generated, created, written, drafted, assisted, co-authored) with the tool named nearby count as a footer.
- A command that only mentions git inside a heredoc body, such as writing a notes file, is left untouched.
- Message files that are not valid UTF-8 are skipped instead of rewritten.
- Tests remove their temporary directories.

## 0.1.2 - 2026-09-24

- Trailers that credit a person named Claude, Jules, Devin or Kiro are kept. Only tool identities are stripped (Anthropic addresses, "Claude Code", model names, Copilot, the Jules and Devin bots, Cursor and friends), and names must match whole words, so "Precursor" no longer counts as Cursor.
- `git -C dir commit` and `git -c key=value commit` now reach the post-commit check.
- `-F` is only read as a message file for commit, tag, merge, notes, am, revert and cherry-pick, and for gh and glab pr, mr, issue and release commands. `git grep -F` and `gh api -F` are left alone.
- Text inside heredoc bodies no longer steers command parsing: a `cd` or `git commit` line inside a `cat <<EOF` block does not change which directory or command the hooks act on.
- `cd -P dir` and `cd -L dir` are followed like a plain `cd`.

## 0.1.1 - 2026-09-24

- Hooks now follow cd steps that precede a git or gh command when resolving message files and the commit to inspect. Commands run from a parent directory, such as `cd repo && git commit -F msg.txt`, were missed before.
- Emoji, dash and ellipsis replacement outside heredocs now only touches lines that invoke git, gh or glab. Other lines of a compound command are left alone.

## 0.1.0 - 2026-09-24

Initial release.

- Session rules that stop Claude adding attribution, emoji and typographic punctuation to anything bound for git or GitHub.
- PreToolUse rewrite of git, gh and glab commands, of message files passed with -F, --file, --body-file or --notes-file, and of GitHub MCP text fields.
- PostToolUse safety net: amends fresh unpushed commits and edits GitHub pull requests, issues, comments and releases that still carry attribution.
- NO_TRACE_STYLE, NO_TRACE_AMEND and NO_TRACE_DEBUG switches.

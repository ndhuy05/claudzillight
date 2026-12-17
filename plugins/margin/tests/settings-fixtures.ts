// Output of `node claude/hooks/rules-guard.mjs --describe` and `experimental.mjs --list`; tests cannot spawn node.
import type { Row } from '../hooks/settings-model'

export const DESCRIBE: Omit<Row, 'section'>[] = [
 {
  "path": "rulesGuard.rules.forcePush",
  "kind": "choice",
  "choices": [
   "ask",
   "deny",
   "remind",
   "off"
  ],
  "default": "ask",
  "description": "A force push waits for your Yes in a permission prompt that lists the remote commits it would drop.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.discard",
  "kind": "choice",
  "choices": [
   "ask",
   "deny",
   "remind",
   "off"
  ],
  "default": "ask",
  "description": "reset --hard, clean and stash drop wait for your Yes, listing the changed files, removed files or stash entry they would lose.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.hookBypass",
  "kind": "choice",
  "choices": [
   "ask",
   "deny",
   "remind",
   "off"
  ],
  "default": "ask",
  "description": "git commit --no-verify or -n, and git push --no-verify, wait for your Yes, because they skip the repo's git hooks.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.pushVerify",
  "kind": "choice",
  "choices": [
   "deny",
   "remind",
   "off"
  ],
  "default": "deny",
  "description": "A push or new PR waits until verification ran this turn, followed by a check such as tests or a build.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.prSkill",
  "kind": "choice",
  "choices": [
   "deny",
   "remind",
   "off"
  ],
  "default": "deny",
  "description": "Opening or editing a PR waits until the pr skill ran.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.mainCommit",
  "kind": "choice",
  "choices": [
   "deny",
   "remind",
   "off"
  ],
  "default": "deny",
  "description": "A commit on main or master is held: branch first. allowMain turns it off for a solo repo.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.commitSubject",
  "kind": "choice",
  "choices": [
   "deny",
   "remind",
   "off"
  ],
  "default": "deny",
  "description": "A commit subject longer than subjectMax, or without one of commitTypes, is held.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.writing",
  "kind": "choice",
  "choices": [
   "remind",
   "deny",
   "off"
  ],
  "default": "remind",
  "description": "A commit message, gh pr or gh issue body, or .md edit that breaks writing.md gets a reminder. Set deny to hold the commit or body.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.sessionLink",
  "kind": "choice",
  "choices": [
   "deny",
   "remind",
   "off"
  ],
  "default": "deny",
  "description": "A commit or PR text that holds a Claude session link is held.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.envStaged",
  "kind": "choice",
  "choices": [
   "deny",
   "remind",
   "off"
  ],
  "default": "deny",
  "description": "A commit with a .env file staged is held.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.worktreePath",
  "kind": "choice",
  "choices": [
   "deny",
   "remind",
   "off"
  ],
  "default": "deny",
  "description": "git worktree add inside the repo is held; worktrees go at ../<repo>-<slug>.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.quoteGlob",
  "kind": "choice",
  "choices": [
   "deny",
   "remind",
   "off"
  ],
  "default": "deny",
  "description": "In zsh, an unquoted * or ? in --include= and similar is refused, because zsh stops before grep runs.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.debugTrigger",
  "kind": "choice",
  "choices": [
   "remind",
   "off"
  ],
  "default": "remind",
  "description": "A prompt that reports a bug reminds Claude to start systematic debugging.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.reviewTrigger",
  "kind": "choice",
  "choices": [
   "remind",
   "off"
  ],
  "default": "remind",
  "description": "A prompt that quotes review feedback reminds Claude to use receiving-code-review.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.debugGate",
  "kind": "choice",
  "choices": [
   "remind",
   "off"
  ],
  "default": "remind",
  "description": "On a debug turn, Claude proposes the fix and waits for your go.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.commitBody",
  "kind": "choice",
  "choices": [
   "remind",
   "off"
  ],
  "default": "remind",
  "description": "On git commit, Claude is reminded about long body lines, a Verify line with no result, or a missing Why.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.releaseSync",
  "kind": "choice",
  "choices": [
   "off",
   "remind"
  ],
  "default": "off",
  "description": "Each gh pr merge in a repo with a release/* branch reminds Claude to rebase the newest release branch onto main.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.doneClaim",
  "kind": "choice",
  "choices": [
   "now",
   "flag",
   "off"
  ],
  "default": "now",
  "description": "A \"done\" with no check after the last edit: now sends the reply back for a check, flag adds a note on the next prompt.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.specExclude",
  "kind": "choice",
  "choices": [
   "on",
   "off"
  ],
  "default": "on",
  "description": "Specs and plans under docs/chancery/ or docs/superpowers/ are added to .git/info/exclude when the repo tracks none.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.nearLimit",
  "kind": "choice",
  "choices": [
   "ask",
   "continue"
  ],
  "default": "ask",
  "description": "Bursar: continue gives a notice, not a Decision, for a job that will not fit the limit, and Claude wraps up near the limit. ask keeps the Decision.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.tldr",
  "kind": "choice",
  "choices": [
   "flag",
   "off"
  ],
  "default": "flag",
  "description": "A reply with a table or heading over tldrMinLines lines and no TL;DR label gets flagged on your next prompt.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.nextLabel",
  "kind": "choice",
  "choices": [
   "flag",
   "off"
  ],
  "default": "flag",
  "description": "A reply with a plain Next: or Picks: label, not bold gets flagged on your next prompt.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.emoji",
  "kind": "choice",
  "choices": [
   "flag",
   "off"
  ],
  "default": "flag",
  "description": "A reply with decorative emoji gets flagged on your next prompt.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.brInTable",
  "kind": "choice",
  "choices": [
   "flag",
   "off"
  ],
  "default": "flag",
  "description": "A reply with <br> in a table cell gets flagged on your next prompt.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.boxAlign",
  "kind": "choice",
  "choices": [
   "flag",
   "off"
  ],
  "default": "flag",
  "description": "A reply with a misaligned diagram box edge gets flagged on your next prompt.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.rules.tableWidth",
  "kind": "choice",
  "choices": [
   "flag",
   "off"
  ],
  "default": "flag",
  "description": "A reply with a table wider than the chat gets flagged on your next prompt.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.subjectMax",
  "kind": "number",
  "range": {
   "min": 1,
   "max": 200,
   "step": 1
  },
  "default": 50,
  "description": "Longest commit subject, in characters.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.tldrMinLines",
  "kind": "number",
  "range": {
   "min": 1,
   "max": 100,
   "step": 1
  },
  "default": 10,
  "description": "Lines outside code blocks before a reply with a table or heading needs a TL;DR label.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.allowMain",
  "kind": "bool",
  "default": false,
  "description": "Lets Claude commit to main or master, for a solo repo.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.reviewNudge",
  "kind": "bool",
  "default": true,
  "description": "Shows the weekly /rule-review summary at startup.",
  "applies": "next session",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.autoUpdate",
  "kind": "choice",
  "choices": [
   true,
   "preview",
   false
  ],
  "default": true,
  "description": "At startup, fast-forwards the clone to the newest release tag and re-runs install.sh. preview follows the newest release branch.",
  "applies": "next session",
  "machineOnly": true
 },
 {
  "path": "rulesGuard.trace",
  "kind": "bool",
  "default": true,
  "description": "Keeps the local trace in ~/.claude/claudzilla-trace/, used by /claudzilla report.",
  "applies": "next session",
  "machineOnly": true
 },
 {
  "path": "rulesGuard.compactNudge",
  "kind": "number",
  "range": {
   "min": 0,
   "max": 1000000,
   "step": 10000
  },
  "default": 150000,
  "description": "Context size, in tokens, past which a finished step ends with a Compact line. 0 turns it off.",
  "applies": "next session",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.commitTypes",
  "kind": "list",
  "noun": "word",
  "default": [
   "feat",
   "fix",
   "refactor",
   "chore",
   "docs",
   "test"
  ],
  "description": "Conventional Commits types a subject may start with.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.keywords.debug",
  "kind": "list",
  "noun": "phrase",
  "default": [
   "bug",
   "error",
   "fail",
   "broken",
   "crash",
   "exception",
   "traceback",
   "not working",
   "doesn't work",
   "doesnt work"
  ],
  "description": "Phrases that make a prompt count as a bug report for debugTrigger.",
  "applies": "now",
  "machineOnly": false
 },
 {
  "path": "rulesGuard.keywords.review",
  "kind": "list",
  "noun": "phrase",
  "default": [
   "code review",
   "review comment",
   "review feedback",
   "reviewer said",
   "reviewer says",
   "PR comment"
  ],
  "description": "Phrases that make a prompt count as review feedback for reviewTrigger.",
  "applies": "now",
  "machineOnly": false
 }
]
export const EXPERIMENTAL = [
 {
  "id": "baton",
  "description": "Offers a fresh session with a handoff note at a finished step once context passes compactNudge.",
  "on": true,
  "default": false,
  "since": "1.10",
  "defaultSince": null
 },
 {
  "id": "bursar",
  "description": "Estimates a job's cost before it starts, and asks first when the job is costly.",
  "on": true,
  "default": false,
  "since": "1.11",
  "defaultSince": null
 },
 {
  "id": "chancery",
  "description": "Designs a feature with the `blueprint` skill instead of `superpowers:brainstorming`, and keeps each job's papers in `docs/chancery/`.",
  "on": true,
  "default": true,
  "since": "1.10",
  "defaultSince": "1.11"
 },
 {
  "id": "steward",
  "description": "Picks, per task, whether to delegate to a subagent and at which model and effort.",
  "on": true,
  "default": true,
  "since": "1.8",
  "defaultSince": "1.9"
 },
 {
  "id": "vigil",
  "description": "Warns when a fact in the chat may be stale, so a volatile fact is re-checked before it is claimed or acted on.",
  "on": true,
  "default": false,
  "since": "1.12",
  "defaultSince": null
 }
]

# margin

A side pane that opens on its Overview tab, at session start as the last session left it (open the first time; under 144 columns it waits for room, 110 once you have opened it yourself; a tab key shows it at any width); the History tab lists this chat's prompts, newest first. A row of tabs runs across the pane's top: Overview, History, Git and Notes. The four tabs share the width equally, each showing its name; when the pane is too narrow for all four names, every tab shows only its icon. Memory, Usage and Settings are icon tabs on the close mark's row, left of the close mark. Each shows its tab in a pane of its own, and the icon of the one shown is lit; the margin's own tab there has no name. Click a tab, or use its key, to switch. The Settings tab lists every claudzilla setting with all its choices; click a choice to save it, or use the arrow, Enter and Space keys while the tab shows.

<img src="../../.github/assets/overview.gif" alt="The Overview tab during a fix: sketching a route, then ASK, TAKE and steps that tick off one by one, a named subagent under one of them, until done" width="720">

*3× speed. Each step report is a short tool call; while the Overview tab shows, an Opus request at low effort after each prompt sorts topics.*

<img src="../../.github/assets/git.png" alt="The Git tab: master with one changed file under CHANGES and one commit under COMMITS" width="430">

<img src="../../.github/assets/notes.png" alt="The Notes tab: a release checklist note shown as text" width="430"> <img src="../../.github/assets/memory.png" alt="The Memory tab: four memory cards with their names, descriptions and types" width="430">

- **Click a prompt:** the chat scrolls to it.
- **`↻`:** puts the prompt back in the prompt box.
- **`⟲ rewind`:** opens the `/rewind` picker.
- **`⤓ latest`:** scrolls the chat to its newest row, as ctrl+end does. Both show once there is a prompt, and are hidden while History is empty.
- **Wheel:** scrolls the prompts under the tabs and header. Scrolled, `── ↑ N more ──` under the header, or a new prompt, goes back to the top; `↓ N more` at the bottom turns the page.
- **Lit prompt:** the one whose turn is on screen. Needs the fullscreen layout.
- **Dim prompt:** rewound or compacted (a `Rewound` or `Compacted` line marks where), or not drawn in the chat yet. `↻` still works.
- **Git tab:** the session folder's branch, its type prefix (`feat/`, `fix/` and so on) in that type's colour, with a mark only when it needs you (`↓` behind, `↕` diverged, `✗` gone), a faint `⧉` in a linked worktree, and the last fetch's age, which runs `git fetch origin` when clicked, for up to 10 minutes. While the tab shows, it also fetches on its own once the last fetch is 15 minutes old, skipping a rebase or merge in progress. Git and ssh never prompt in either fetch, but an ssh agent or security key that asks on each use may still show its own prompt. A rebase or merge in progress gets a row, and the branch's GitHub pull request another, with its CI state and pill; two or more PRs share a summary row. Hover a row for a card; click it for a panel with details and actions (branch tree with a `worktrees` view, rebase steps, PR description, checks, commits and files). Lists in a panel show three rows and `show all`. Below: changed files under CHANGES, each with git's two status letters (staged dim, unstaged bright) and line counts. Then recent commits under COMMITS, each with its subject and age; click one for its message and files, with `copy` and, once pushed, a `github` link to its page on GitHub, GitLab, Codeberg or SourceHut. Unpushed commits are bright and counted as `↑N`. The wheel scrolls the list under it; `── ↑ N more ──` goes back to the top of CHANGES or COMMITS, and `↓ N more` turns the page (`↓ more` in COMMITS, which loads in pages). Redraws after each tool call and prompt.
- **Notes tab:** your own notes for a project, saved as you type (1 second after you stop) and on Enter. Enter saves; ctrl+j or alt+enter types a new line. `‹` shows every note as a card you can search and sort, and `+ new` starts another. Each note is the plain text file `.claude/notes/<name>.txt` in the main clone, so worktrees share it, and the first save adds `.claude/notes/` to `.git/info/exclude`, unless git already ignores or tracks that folder. An open note shows as text until you click it to edit. Click its name in the header to rename it. Delete asks first, then moves the note to `.claude/notes/.trash/`, which drops files older than 30 days. `@ mention` puts the note's path in the prompt box. A change from another session reloads the tab.
- **Memory tab:** Claude's memory files for this project as cards, newest first, read-only. Search filters them by name, description, type or text, and `group` folds them under one heading per type. Click a card to read it as Markdown. `@ mention` puts its path in the prompt box, and `index` opens `MEMORY.md`.
- **Overview tab:** the whole chat in one sentence (SESSION, from the same Opus read as TOPIC, up to 4 rows), what your latest prompts are about (TOPIC: Opus groups your prompts, and only your prompts, into topics; a session with none, run by another session, uses the messages that session sent it; after each prompt while the tab shows; past 30 it combines the most closely related; `show all` opens a TOPICS modal with every topic, newest first; while the first read runs, each holds one faint line, such as `naming the thread…`; a later read keeps both and shows `skimming the story so far…` on the SESSION header and `naming the thread…` on TOPIC's in place of `show all`, or `update failed` on the SESSION header, or on TOPIC when there is no summary), how Claude read your request (ASK), its reaction to it (TAKE) and its steps (PLAN), in Claude's own words and in your language, labels aside: the margin adds a hidden `intent` tool and asks Claude to call it first in each turn, and again as each step completes or its reading or steps change. The report comes first in each message, so the tab updates before that message's other tools run; when the turn ends with an answer, every step shows done. Agents Claude starts show under their step, one row each with a mark for planned, working, done, failed or stopped and the name, in its type's colour, then a named agent's description faint in a column; past 3, the earlier ones fold into a count right under the step and the 2 newest show below it, and clicking the count opens them all. Clicking an agent opens its transcript; clicking it again or Esc goes back. The status row reads `working`, `done`, `stopped`, or `waiting` when the turn ended with background agents still running, with an animated glyph while the turn runs. Its middle shows a counter of the whole turn, from your prompt, background agents included: `for 1m 23s` while it runs, then `in 4m 12s at 16:27` when done or `after 2m 10s at 16:27` when stopped; it is left out when the pane is too narrow. With Bursar's meters on, the footer stacks instead and the time bar counts the turn (see Estimate meters). From submit until Claude reports, it reads `planning` and `░/░ steps`; and ASK, TAKE and PLAN hold faint lines, and USED too when last turn used anything, such as `parsing the ask…`; a message you type while the turn runs adds a faint `parsing the new message…` row under ASK until Claude's next full report takes it in; stopping the turn before Claude reports brings last turn's report and USED back; waiting on background agents with no new report dims last turn's report; the current step is lit (blue in the claudzilla theme). Costs a short tool call per report. The `intent` option in `/config` turns it off from the next session. When PLAN runs past the pane's last row, it scrolls in place and follows the step in progress, near the top with one row of the step before it; once you wheel it, it stays put until a new step starts at least 5 seconds after your last scroll, and the next prompt starts it at the top again. Hovering a step or agent row shows its status in a card, plus an agent's description, type, model and effort, and each section label shows a one-sentence card. USED, under PLAN, lists what Claude used this turn, one row per kind (files, memory, web, skills, other; Grep, Glob and every MCP tool except claudzilla's own are other, and a file a Bash `grep`, `cat` or `ls` reaches counts as read) with a count, a dim `+N` for subagent calls and the last names, Claude's own first and the ones only subagents used dim after them; it hides when PLAN would keep fewer than 3 rows. Pressing a USED row opens a modal for that kind: a tree by reader (`Claude` first, then each agent, latest read first), each reader with `N total` at its right and its 3 newest names, then `show all` for the rest in a stacked modal, with `×N` for a re-read, then the source (`search`, `grep`, `bash`, a server), at the right in aligned columns, and `N total` counting uses; the modal is only as wide as its rows; web pages nest under the search that led to them. A row for a note (a `.txt` file in the notes folder) opens in the Notes tab, and one for a memory file (a `.md` file in the memory folder) opens in the Memory tab. A web page is a link. PLAN shows `── ↑ N more ──` and `↓ N more` when rows sit above or below. The footer count reads `N/M steps`.
- **Estimate meters:** with Bursar on, the Overview footer stacks two rows under its rule. State and steps sit on the left, and cost and time bars sit on the right, with figures such as `$10.08 / $14` and `2h 58m / 4h`. The bars stay blue within the estimate, turn orange past it and red at 2.5 times it. Until Claude's report brings the estimate, the right side shows faint empty bars with `░░░░░ / ░░░` figures. Stopping the turn before Claude reports brings last turn's meters back with its report.
- **`⇕` rule:** under CHANGES. Drag it, or turn the wheel over it, to share the rows, each side keeping at least one: the wheel up gives the list above more; click it to move it to the top, and click it there to move it to the bottom.
- **Colours:** run `/claudzilla customize` to recolour the margin.

## Install

claudzillight's `install.sh` installs it. Without claudzilla:

```
/plugin install margin --marketplace ndhuy05/claudzillight
```

## Open it

`/margin` toggles the pane. A tab key (alt+o Overview, alt+h History, alt+g Git, alt+n Notes, alt+m Memory) opens it on that tab, switches to the tab when another shows, and closes it when that tab already shows. The Settings tab has a key too: alt+s runs `/claudzilla-settings`; alt+i from primer opens the guide. claudzilla's `install.sh` binds them unless you bound a key or gave its command another key. Without claudzilla, add this to `~/.claude/keybindings.json`:

```json
{
  "bindings": [
    { "context": "Chat", "bindings": {
      "alt+o": "command:margin-overview",
      "alt+h": "command:margin-history",
      "alt+g": "command:margin-git",
      "alt+n": "command:margin-notes",
      "alt+m": "command:margin-memory",
      "alt+i": "command:claudzilla",
      "alt+s": "command:claudzilla-settings"
    } }
  ]
}
```

On macOS `alt` is Option; your terminal must send it as Meta — see [Option key shortcuts](https://code.claude.com/docs/en/terminal-config#enable-option-key-shortcuts-on-macos).

## Needs

Tested with Claude Code 2.1.312; mod events and methods can change between releases.

`git` (Git tab), `gh` logged in (the Git tab's PR rows; without it they stay hidden), `tail` (`⤓ latest`) and `find` (agent transcripts) on `PATH`, `node`, and `grep`: without it, the list still shows, read whole from the prompt history (up to 4 MiB), and a click finds only prompts already drawn.

## Develop

`claude --plugin-dir plugins/margin` loads it and writes the API types `tsconfig.json` points at; `claude plugin test plugins/margin` runs the tests.

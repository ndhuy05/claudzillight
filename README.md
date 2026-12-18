# claudzillight

My customizations on top of [claudzilla](https://github.com/HT0710/claudzilla). claudzilla stays installed at `~/claudzilla` and keeps its own auto-update; this repo only adds or replaces the parts below.

## What it changes

| part | change |
|---|---|
| Theme | OpenCode colours (`theme.json`, installed as `custom:claudzillight`) |
| Palette | OpenCode accents for the plugins (`claudzilla.json`, merged into `~/.claude/claudzilla.json`) |
| Status line | `statusline/hud-data.mjs` and `statusline/hud-filter.pl`: compact layout, gray path, white model, amber effort, no email or session name |
| margin | Own copy: tabs across the top in a two-row underline bar (Overview, History, Git, Notes), Memory, Usage and Settings as icon tabs on the close mark's row, lit while shown, a Settings tab in place of the chamberlain pane, Material Design icons, History without slash commands; no Explorer, Worlds or Guide tab |
| folio | Own copy: no prompt cards and no rail lines around the answer, so Claude Code's own message shows, and Claude Code's own boxed tables |
| claudzilla parts left out | hud, margin, folio and chamberlain (replaced here), ballot and herald (dropped) |
| Keys | alt+o, alt+h, alt+g, alt+n, alt+m and alt+s open the margin tabs, set in the Global block so claudzilla keeps them |

claudzilla saves the left-out parts in `~/.claude/claudzilla.json` (`install.skip`), so its auto-update and its doctor leave them out too.

## Install

```bash
git clone https://github.com/HT0710/claudzilla ~/claudzilla   # skip if you have it
~/claudzilla/install.sh --yes                                 # once, for the font and truecolor setup
git clone https://github.com/ndhuy05/claudzillight ~/claudzillight
~/claudzillight/install.sh --yes
```

Restart Claude Code afterwards. The script moves claudzilla to its newest release, runs claudzilla's installer without the parts above, links this folder into `~/.claude`, and installs margin and folio from here.

Commit a change here, then run `install.sh` again: margin and folio install from the folder's current commit. The theme, palette and status line apply at once; margin and folio apply after `/reload-plugins` or a restart.

## Updates

- **claudzilla:** its auto-update runs as before. Nothing here edits its clone, so no update is skipped.
- **margin and folio:** these are frozen copies merged with claudzilla 1.12.0. Upstream fixes to those two plugins do not arrive on their own; merge them in with a 3-way merge from the last merged claudzilla tag.

## Undo

Remove the `settings.overrides.json` link and run `~/claudzilla/install.sh --full`, then `claude plugin marketplace remove claudzillight`.

## License

margin and folio come from claudzilla by HT0710 under the MIT license; see `LICENSE.claudzilla`.

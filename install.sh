#!/usr/bin/env bash
# Puts claudzillight on top of claudzilla. Run it again after committing a change here; extra flags go to claudzilla's installer.
set -euo pipefail
# -P: run through the ~/.claude/claudzillight link, a logical path would make that link point to itself.
HERE="$(cd "$(dirname "$0")" && pwd -P)"
DEST="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
CZ="${CLAUDZILLA_DIR:-$HOME/claudzilla}"

[ -d "$CZ/.git" ] || {
  echo "claudzillight: no claudzilla clone at $CZ; first run: git clone https://github.com/HT0710/claudzilla $CZ && $CZ/install.sh" >&2
  exit 1
}

# Our margin and folio replace claudzilla's, so edits to its copies are unused, and they would stop its auto-update.
# Stash them (git stash list in the clone gets them back) instead of discarding.
if ! git -C "$CZ" diff HEAD --quiet -- plugins/margin plugins/folio; then
  git -C "$CZ" stash push -q -m "claudzillight: old margin/folio edits" -- plugins/margin plugins/folio
  echo "claudzillight: stashed edits in $CZ/plugins/margin and plugins/folio"
fi
# Like claudzilla's own updater, move only to the newest release tag, never past it.
{ git -C "$CZ" fetch -q &&
  git -C "$CZ" merge -q --ff-only "$(git -C "$CZ" describe --tags --abbrev=0 --match 'v[0-9]*' '@{u}')"; } ||
  echo "claudzillight: claudzilla update failed; continuing with the current version" >&2

link() {  # $1 source, $2 destination; a real file or folder already there is kept as a backup
  if [ -e "$2" ] && [ ! -L "$2" ]; then
    local bak
    bak="$2.bak.$(date +%Y%m%d-%H%M%S)"
    mv "$2" "$bak"
    echo "claudzillight: moved your existing $2 to $bak" >&2
  fi
  ln -sfn "$1" "$2"
}

mkdir -p "$DEST"
# The status line runs its scripts through this link, so this folder can live at any path.
link "$HERE" "$DEST/claudzillight"
# claudzilla's installer reads this file and merges it into settings.json, so a link keeps edits here live.
link "$HERE/settings.overrides.json" "$DEST/settings.overrides.json"

# claudzilla's installer rewrites claudzilla.json (its "install" key), so merge our keys in instead of linking.
# Keys already there win: a palette or layout changed in the Settings tab stays.
node -e '
const fs=require("fs"),[mine,dst]=process.argv.slice(1);
const read=p=>fs.existsSync(p)?JSON.parse(fs.readFileSync(p,"utf8")):{};
const isObj=v=>v&&typeof v=="object"&&!Array.isArray(v);
const merge=(a,b)=>{const o={...a};for(const k in b)o[k]=isObj(a[k])&&isObj(b[k])?merge(a[k],b[k]):b[k];return o};
fs.writeFileSync(dst+".tmp",JSON.stringify(merge(read(mine),read(dst)),null,2)+"\n");fs.renameSync(dst+".tmp",dst)' \
  "$HERE/claudzilla.json" "$DEST/claudzilla.json"

# claudzilla's parts this repo replaces (hud, margin, folio, chamberlain) or drops (ballot, herald) are left out.
# The choice is saved in claudzilla.json, so its auto-update keeps it, and its doctor stops checking them.
"$CZ/install.sh" --remove ballot,herald,hud,margin,folio,chamberlain "$@"

# After claudzilla's installer, which can rebuild themes/ and drop a link added before it.
mkdir -p "$DEST/themes"
link "$HERE/theme.json" "$DEST/themes/claudzillight.json"
# The theme was named opencode before.
[ "$(readlink "$DEST/themes/opencode.json" 2>/dev/null)" = "$HERE/theme.json" ] && rm "$DEST/themes/opencode.json"

# Our margin and folio, from this folder; update moves an installed copy to this folder's current commit.
claude plugin marketplace add "$HERE" >/dev/null 2>&1 </dev/null || true
claude plugin marketplace update claudzillight >/dev/null 2>&1 </dev/null || true
for p in margin folio; do
  claude plugin install "$p@claudzillight" </dev/null >/dev/null && claude plugin update "$p@claudzillight" </dev/null >/dev/null ||
    echo "claudzillight: $p failed - retry: claude plugin install $p@claudzillight" >&2
done

# The margin keys live in the Global block: claudzilla's installer deletes Chat keys of a part it left out,
# but never touches a key the user set in Chat or Global.
if [ -f "$DEST/keybindings.json" ] && [ ! -L "$DEST/keybindings.json" ]; then
  node -e '
const fs=require("fs"),f=process.argv[1],j=JSON.parse(fs.readFileSync(f,"utf8"));
const keys={"alt+o":"command:margin-overview","alt+h":"command:margin-history","alt+g":"command:margin-git","alt+n":"command:margin-notes","alt+m":"command:margin-memory","alt+s":"command:claudzilla-settings"};
for(const b of j.bindings)if(b.context==="Chat")for(const k in keys)if(b.bindings[k]===keys[k])delete b.bindings[k];
let g=j.bindings.find(b=>b.context==="Global");
if(!g){g={context:"Global",bindings:{}};j.bindings.push(g)}
for(const[k,a]of Object.entries(keys))if(!(k in g.bindings))g.bindings[k]=a;
fs.writeFileSync(f+".tmp",JSON.stringify(j,null,2)+"\n");fs.renameSync(f+".tmp",f)' "$DEST/keybindings.json"
fi

echo "claudzillight installed on claudzilla $(git -C "$CZ" describe --tags --abbrev=0 2>/dev/null || echo '?'); restart Claude to load it"

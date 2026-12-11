#!/usr/bin/env bash
# scripts/test-skill-bundles.sh
#
# Every skill folder must work on its own (issue #148). `npx skills add`
# (skills.sh) installs only skills/<name>/; nothing at the repo root comes
# along, ${CLAUDE_PLUGIN_ROOT} is unset and hooks/ is not installed.
#
# This suite simulates that installer: it copies each skill folder alone into
# a temp dir and checks that everything the skill names at run time is there.
#
#   [1] the committed copies match their sources (sync-skill-bundles.js --check)
#   [2] no skill folder still points at the repo root
#       (${CLAUDE_PLUGIN_ROOT}, ../../, ../../../scripts)
#   [3] each copied-alone skill passes its own bundle guard (verify-bundle.sh)
#   [4] every references/ or scripts/ path its markdown names exists in the copy
#   [5] every relative require() in the copied .js files resolves inside the copy
#   [6] every SKILL.md runs the bundle guard before its first write
#
# Exit 0 on PASS, 1 if any assertion fails.
set -u
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PASS=0; FAIL=0
ok()   { echo "  PASS: $*"; PASS=$((PASS+1)); }
fail() { echo "  FAIL: $*"; FAIL=$((FAIL+1)); }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

echo "[1] copies match their sources"
if out=$(node "$REPO_ROOT/scripts/sync-skill-bundles.js" --check 2>&1); then ok "bundles in sync"
else fail "bundle drift: $out"; fi

echo "[2] no pointer to the repo root inside a skill folder"
hits=$(grep -rnE '\$\{CLAUDE_PLUGIN_ROOT\}|\.\./\.\./' "$REPO_ROOT"/skills/*/SKILL.md \
  "$REPO_ROOT"/skills/*/references "$REPO_ROOT"/skills/*/scripts 2>/dev/null \
  | grep -v '/tests/' | grep -v '__pycache__' || true)
[ -z "$hits" ] && ok "no root pointers" || fail "root pointers left:
$hits"

for d in "$REPO_ROOT"/skills/*/; do
  name=$(basename "$d")
  # The installer leaves out .git, __pycache__ and metadata.json; tests/ are
  # copied but irrelevant, so drop them to keep the simulation strict.
  mkdir -p "$TMP/$name"
  (cd "$d" && tar --exclude='__pycache__' --exclude='metadata.json' --exclude='./tests' -cf - .) \
    | (cd "$TMP/$name" && tar -xf -)
  echo "[3-6] $name (copied alone)"

  if out=$(env -u CLAUDE_PLUGIN_ROOT bash "$TMP/$name/scripts/verify-bundle.sh" 2>&1); then
    ok "$name: bundle guard passes"
  else fail "$name: bundle guard: $out"; fi

  missing=""
  while IFS= read -r p; do
    [ -z "$p" ] && continue
    case "$p" in scripts/test-*|scripts/validate-*|scripts/lib/skill-sets.sh) continue ;; esac
    [ -e "$TMP/$name/$p" ] || missing="$missing $p"
  done < <(cat "$TMP/$name/SKILL.md" $(find "$TMP/$name/references" -name '*.md' 2>/dev/null) \
           | grep -oE '(references|scripts)/[A-Za-z0-9_./-]*[A-Za-z0-9]' \
           | grep -E '\.(md|js|sh|py|json)$' | sort -u)
  [ -z "$missing" ] && ok "$name: every named path resolves" || fail "$name: missing in copy:$missing"

  # Static: every relative require() in a copied .js file must land on a file
  # inside the copy. (Loading the entry points would run their main.)
  badreq=$(node -e '
    const fs=require("fs"),path=require("path");const root=process.argv[1];const bad=[];
    const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const f=path.join(d,e.name);
      if(e.isDirectory()){if(e.name!=="tests")walk(f);continue}
      if(!f.endsWith(".js"))continue;
      for(const m of fs.readFileSync(f,"utf8").matchAll(/require\(\s*["'"'"'](\.{1,2}\/[^"'"'"']+)["'"'"']\s*\)/g)){
        let t=path.resolve(path.dirname(f),m[1]);
        if(!fs.existsSync(t)&&!fs.existsSync(t+".js"))bad.push(path.relative(root,f)+" -> "+m[1]);
        else if(!path.resolve(fs.existsSync(t)?t:t+".js").startsWith(root+path.sep))bad.push(path.relative(root,f)+" -> "+m[1]+" (outside the skill)");
      }}};
    walk(root);console.log(bad.join("\n"));' "$TMP/$name")
  [ -z "$badreq" ] && ok "$name: every require resolves inside the copy" || fail "$name: requires that leave or miss:
$badreq"

  grep -qF 'scripts/verify-bundle.sh' "$TMP/$name/SKILL.md" \
    && ok "$name: SKILL.md runs the bundle guard" || fail "$name: SKILL.md has no bundle guard"
done

echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]

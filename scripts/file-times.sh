#!/usr/bin/env bash
# Keep a note's real creation time across a skill's write (references/skill-log.md,
# "Birthtime Preservation"; issue #142).
#
#   file-times.sh capture <file>                       -> prints the birthtime (epoch)
#   file-times.sh restore <file> <epoch> [YYYY-MM-DD]  -> puts the birthtime back
#
# Measured on APFS (2026-12-10): the Edit/Write tools, sed -i and perl -pi create a
# new inode, so the birthtime jumps to "now"; an in-place write keeps it. restore
# sets the birthtime back to the captured value and leaves the modification time at
# the write time (the note WAS modified). If YAML created names an earlier day than
# the captured birthtime, created (00:00 local) wins: the birthtime was already wrong,
# for example after a clone. A created on the same day keeps the real time of day.
# Linux: birthtime cannot be set; restore is a no-op with a notice.
set -euo pipefail

die() { echo "file-times: $*" >&2; exit 2; }
cmd="${1:-}"; file="${2:-}"
[ -n "$cmd" ] && [ -n "$file" ] || die "usage: file-times.sh capture <file> | restore <file> <epoch> [YYYY-MM-DD]"
[ -f "$file" ] || die "not a file: $file"
darwin=false; [ "$(uname)" = "Darwin" ] && darwin=true

case "$cmd" in
  capture)
    if $darwin; then stat -f %B "$file"; else stat -c %W "$file"; fi ;;
  restore)
    want="${3:-}"; created="${4:-}"
    [[ "$want" =~ ^[0-9]+$ ]] || die "epoch must be a number, got: $want"
    if ! $darwin; then echo "kept (birthtime cannot be set on this system)"; exit 0; fi
    if [ -n "$created" ]; then
      [[ "$created" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || die "created must be YYYY-MM-DD, got: $created"
      if [[ "$created" < "$(date -r "$want" +%Y-%m-%d)" ]]; then
        want=$(date -j -f '%Y-%m-%d %H:%M:%S' "$created 00:00:00" +%s)
      fi
    fi
    now_b=$(stat -f %B "$file"); now_m=$(stat -f %m "$file")
    if [ "$now_b" = "$want" ]; then echo "kept"; exit 0; fi
    # touch -t lowers the birthtime when the new time is older, but also sets mtime;
    # the second touch puts the write time back.
    touch -t "$(date -r "$want" +%Y%m%d%H%M.%S)" "$file"
    touch -m -t "$(date -r "$now_m" +%Y%m%d%H%M.%S)" "$file"
    [ "$(stat -f %B "$file")" = "$want" ] || die "birthtime not restored on $file (wanted $want, have $(stat -f %B "$file"))"
    echo "restored" ;;
  *) die "unknown command: $cmd" ;;
esac

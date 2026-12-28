#!/bin/sh
# portal-claude-statusline 1
#
# Claude Code status line for the Portal. It shows how much of the session
# and weekly limits is used, and saves those two percentages (numbers only)
# so the usage sync can send them to the Portal. Claude Code hands the
# numbers to a status line as it works. Where no status line shows (the
# Claude desktop app, editors), claude-limits.sh reads them instead.
#
# A status line you already had keeps showing: the usage sync saves its
# command beside this script's notes and this script runs it.

input=$(cat)

PORTAL_DIR="${PORTAL_HOME:-$HOME/.portal}"
if [ -n "$CLAUDE_CONFIG_DIR" ]; then
  KEY=$(printf '%s' "${CLAUDE_CONFIG_DIR%/}" | cksum | awk '{ print $1 }')
else
  KEY=default
fi
STATE="$PORTAL_DIR/claude/$KEY"
[ -d "$STATE" ] || mkdir -p "$STATE" 2>/dev/null

line=$(printf '%s' "$input" | awk -v state="$STATE" -v now="$(date +%s)" '
  # The {...} that follows "key", for the flat objects inside rate_limits.
  function obj(s, key,   i, r, j) {
    i = index(s, "\"" key "\"")
    if (!i) return ""
    r = substr(s, i)
    j = index(r, "}")
    return j ? substr(r, 1, j) : ""
  }
  function num(s, key,   i, r) {
    i = index(s, "\"" key "\"")
    if (!i) return "-"
    r = substr(s, i + length(key) + 2, 40)
    sub(/^[ \t]*:[ \t]*/, "", r)
    if (match(r, /^[0-9]+(\.[0-9]+)?/)) return substr(r, 1, RLENGTH)
    return "-"
  }
  function str(s, key,   i, r, j) {
    i = index(s, "\"" key "\"")
    if (!i) return ""
    r = substr(s, i + length(key) + 2, 120)
    if (!sub(/^[ \t]*:[ \t]*"/, "", r)) return ""
    j = index(r, "\"")
    return j ? substr(r, 1, j - 1) : ""
  }
  { all = all $0 " " }
  END {
    five = fr = week = wr = "-"
    i = index(all, "\"rate_limits\"")
    if (i) {
      r = substr(all, i)
      f = obj(r, "five_hour"); w = obj(r, "seven_day")
      five = num(f, "used_percentage"); fr = num(f, "resets_at")
      week = num(w, "used_percentage"); wr = num(w, "resets_at")
    }
    if ((five != "-" || week != "-") && now ~ /^[0-9]+$/) {
      bucket = int(now / 600)
      last = state "/limits.last"
      if ((getline old < last) > 0) {
        n = split(old, o, " ")
        # One reading per ten minutes, plus the last one before a reset.
        if (n == 6 && (o[1] != bucket || o[4] != fr || o[6] != wr))
          print old >> (state "/limits.log")
      }
      close(last)
      print bucket, now, five, fr, week, wr > last
    }
    name = str(all, "display_name")
    out = (name != "" ? "[" name "] " : "")
    if (five != "-") out = out "session " int(five + 0.5) "%"
    if (five != "-" && week != "-") out = out " · "
    if (week != "-") out = out "week " int(week + 0.5) "%"
    print out
  }' 2>/dev/null)

if [ -s "$STATE/statusline-prev" ]; then
  printf '%s' "$input" | sh -c "$(cat "$STATE/statusline-prev")"
else
  printf '%s\n' "$line"
fi

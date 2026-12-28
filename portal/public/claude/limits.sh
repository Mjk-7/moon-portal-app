#!/bin/sh
# portal-claude-limits 1
#
# Saves how much of the session and weekly limits is used (two percentages,
# numbers only) so the usage sync can send them to the Portal. It asks Claude
# Code itself, with its own /usage command, which spends no reply. A status
# line gets these numbers in a terminal only; this also covers the Claude
# desktop app and editors.
#
#   sh claude-limits.sh          as Claude Code's Stop hook: at most one
#                                reading in ten minutes, taken in the background
#   sh claude-limits.sh --now    take one reading now and print how it went
#
# It never reads your Claude login tokens. To leave the hook out:
# touch ~/.portal/no-hook

# The reading is itself a Claude Code run: its own hooks end here.
[ -n "$PORTAL_LIMITS_RUN" ] && exit 0

PORTAL_DIR="${PORTAL_HOME:-$HOME/.portal}"
if [ -n "$CLAUDE_CONFIG_DIR" ]; then
  CLAUDE_DIR=${CLAUDE_CONFIG_DIR%/}
  KEY=$(printf '%s' "$CLAUDE_DIR" | cksum | awk '{ print $1 }')
  CLAUDE_JSON="$CLAUDE_DIR/.claude.json"
else
  KEY=default
  CLAUDE_JSON="$HOME/.claude.json"
fi
STATE="$PORTAL_DIR/claude/$KEY"
[ -d "$STATE" ] || mkdir -p "$STATE" 2>/dev/null
[ -w "$STATE" ] || exit 0

NOW=$(date +%s 2>/dev/null)
case "$NOW" in '' | *[!0-9]*) exit 0 ;; esac

case "$1" in
  --now | --read) ;;
  *)
    # The hook: nothing to do when a reading was taken in the last ten
    # minutes, by this (limits.read) or by the status line (limits.last).
    [ -f "$PORTAL_DIR/no-hook" ] && exit 0
    for at in \
      "$(sed -n 1p "$STATE/limits.read" 2>/dev/null | awk '{ print $1 }')" \
      "$(sed -n 1p "$STATE/limits.last" 2>/dev/null | awk '{ print $2 }')"; do
      case "$at" in '' | *[!0-9]*) continue ;; esac
      [ $((NOW - at)) -ge 0 ] && [ $((NOW - at)) -lt 600 ] && exit 0
    done
    printf '%s wait -\n' "$NOW" >"$STATE/limits.read"
    # Claude Code does not wait for the reading.
    if command -v setsid >/dev/null 2>&1; then
      setsid sh "$0" --read </dev/null >/dev/null 2>&1 &
    else
      nohup sh "$0" --read </dev/null >/dev/null 2>&1 &
    fi
    exit 0
    ;;
esac

TMP=$(mktemp -d 2>/dev/null) || TMP="${TMPDIR:-/tmp}/portal-limits.$$"
mkdir -p "$TMP" 2>/dev/null
trap 'rm -rf "$TMP"' EXIT
trap 'exit 1' INT TERM

done_with() { # how it went, whose reading
  printf '%s %s %s\n' "$NOW" "$1" "${2:--}" >"$STATE/limits.read"
  [ "$MODE" = --now ] && printf '%s\n' "$1"
  exit 0
}
MODE=$1

# The claude command: the one on the PATH or where its installer puts it,
# and the one this session runs on, which can be a newer one.
BIN=
BIN2=
for c in "$(command -v claude 2>/dev/null)" "$HOME/.local/bin/claude"; do
  if [ -n "$c" ] && [ -x "$c" ] && [ ! -d "$c" ]; then
    BIN=$c
    break
  fi
done
c=$CLAUDE_CODE_EXECPATH
if [ -n "$c" ] && [ "$c" != "$BIN" ] && [ -x "$c" ] && [ ! -d "$c" ] &&
  "$c" --version 2>/dev/null </dev/null | grep -q 'Claude Code'; then
  if [ -n "$BIN" ]; then BIN2=$c; else BIN=$c; fi
fi
[ -n "$BIN" ] || done_with noclaude

# Runs /usage with the environment given, for 20 seconds at most. Nothing of
# yours loads in that run (--safe-mode) and it leaves no session behind.
ask() { # env arguments...
  : >"$TMP/out"
  : >"$TMP/err"
  (
    cd "$STATE" 2>/dev/null || exit 1
    exec env "$@" PORTAL_LIMITS_RUN=1 "$BIN" -p /usage --safe-mode \
      --no-session-persistence --output-format stream-json --verbose \
      </dev/null >"$TMP/out" 2>"$TMP/err"
  ) &
  pid=$!
  (
    sleep 20
    kill "$pid" 2>/dev/null
  ) >/dev/null 2>&1 &
  dog=$!
  wait "$pid" 2>/dev/null
  kill "$dog" 2>/dev/null
}

# "five fiveReset week weekReset" from the usage report in the answer; or one
# word: none (no report), nolimits (a report with no plan limits).
reading() {
  awk '
    function str(s, key,   i, r, j) {
      i = index(s, "\"" key "\"")
      if (!i) return ""
      r = substr(s, i + length(key) + 2, 160)
      if (!sub(/^[ \t]*:[ \t]*"/, "", r)) return ""
      j = index(r, "\"")
      return j ? substr(r, 1, j - 1) : ""
    }
    function num(s, key,   i, r) {
      i = index(s, "\"" key "\"")
      if (!i) return "-"
      r = substr(s, i + length(key) + 2, 60)
      sub(/^[ \t]*:[ \t]*/, "", r)
      if (match(r, /^[0-9]+(\.[0-9]+)?/)) return substr(r, 1, RLENGTH)
      return "-"
    }
    # "2026-12-28T15:00:00.000Z" (or with +05:30) as epoch seconds.
    function epoch(s,   y, m, d, t, tz, sign, off, era, yoe, doy, doe) {
      if (s !~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]/) return "-"
      y = substr(s, 1, 4) + 0; m = substr(s, 6, 2) + 0; d = substr(s, 9, 2) + 0
      t = substr(s, 12, 2) * 3600 + substr(s, 15, 2) * 60
      if (substr(s, 17, 1) == ":") t += substr(s, 18, 2) + 0
      off = 0
      if (match(s, /[+-][0-9][0-9]:?[0-9][0-9]$/)) {
        tz = substr(s, RSTART)
        sign = (substr(tz, 1, 1) == "-") ? -1 : 1
        gsub(/[^0-9]/, "", tz)
        off = sign * (substr(tz, 1, 2) * 3600 + substr(tz, 3, 2) * 60)
      }
      if (m <= 2) { y--; m += 12 }
      era = int(y / 400); yoe = y - era * 400
      doy = int((153 * (m - 3) + 2) / 5) + d - 1
      doe = yoe * 365 + int(yoe / 4) - int(yoe / 100) + doy
      return (era * 146097 + doe - 719468) * 86400 + t - off
    }
    function reset(o,   s) {
      s = num(o, "resets_at")
      return (s != "-") ? s : epoch(str(o, "resets_at"))
    }
    function row(o,   kind, group, scoped) {
      kind = str(o, "kind"); group = str(o, "group")
      scoped = (o ~ /"scope"[ \t]*:[ \t]*[{]/)
      if (five == "-" && (kind == "session" || (kind == "" && group == "session" && !scoped))) {
        five = num(o, "percent"); fr = reset(o)
      } else if (week == "-" && (kind == "weekly_all" || (kind == "" && group == "weekly" && !scoped))) {
        week = num(o, "percent"); wr = reset(o)
      }
    }
    { all = all $0 " " }
    END {
      five = fr = week = wr = "-"
      i = index(all, "\"usage_report\"")
      if (!i) { print "none"; exit }
      r = substr(all, i)
      i = index(r, "\"rate_limits\"")
      if (!i) { print "nolimits"; exit }
      r = substr(r, i + 13)
      i = index(r, "\"limits\"")
      if (r ~ /^[ \t]*:[ \t]*null/ || !i) { print "nolimits"; exit }
      r = substr(r, i + 8)
      i = index(r, "[")
      if (r ~ /^[ \t]*:[ \t]*null/ || !i) { print "nolimits"; exit }
      # The rows of the list, one {...} at a time.
      depth = 0; instr = 0; esc = 0; n = length(r)
      for (p = i + 1; p <= n; p++) {
        c = substr(r, p, 1)
        if (instr) {
          if (esc) esc = 0
          else if (c == "\\") esc = 1
          else if (c == "\"") instr = 0
          continue
        }
        if (c == "\"") instr = 1
        else if (c == "{") { if (depth++ == 0) start = p }
        else if (c == "}") { if (--depth == 0) row(substr(r, start, p - start + 1)) }
        else if (c == "]" && depth == 0) break
      }
      if (five == "-" && week == "-") { print "nolimits"; exit }
      print five, fr, week, wr
    }' "$TMP/out"
}

# The account Claude Code is signed in to on this computer, from its own
# notes (the uuid only).
saved_account() {
  [ -f "$CLAUDE_JSON" ] || return 0
  tr -d '\n\r' <"$CLAUDE_JSON" |
    sed -n 's/.*"oauthAccount"[[:space:]]*:[[:space:]]*{//p' |
    sed -e 's/{[^{}]*}/0/g' -e 's/{[^{}]*}/0/g' -e 's/}.*//' |
    sed -n 's/.*"accountUuid"[[:space:]]*:[[:space:]]*"\([A-Za-z0-9-]*\)".*/\1/p'
}

save() { # the reading, whose it is
  # shellcheck disable=SC2086
  set -- $1 "$2"
  printf '%s %s %s %s %s %s %s\n' "$((NOW / 600))" "$NOW" "$1" "$2" "$3" "$4" "${5:--}" >>"$STATE/limits.log"
  done_with ok "$5"
}

WORST=signin
note() { # one answer that was no reading
  case "$1" in
    nolimits) WORST=nolimits ;;
    none)
      if grep -qi 'unknown option' "$TMP/err" 2>/dev/null; then WORST=old; fi
      ;;
  esac
}

# 1. In a session an app signed in (the desktop app), as that session is.
HOSTED=$(printf '%s' "$CLAUDE_CODE_ACCOUNT_UUID" | tr -cd 'A-Za-z0-9-')
if [ -n "$HOSTED" ]; then
  ask
  GOT=$(reading)
  case "$GOT" in
    none | nolimits | '') note "$GOT" ;;
    *) save "$GOT" "$HOSTED" ;;
  esac
fi

# 2. As Claude Code's own sign-in on this computer: without what the app or
# an API key put in this session's environment.
set -- -i "HOME=$HOME" "PATH=$PATH"
for v in USER LOGNAME SHELL LANG LC_ALL TMPDIR CLAUDE_CONFIG_DIR \
  HTTPS_PROXY HTTP_PROXY NO_PROXY ALL_PROXY https_proxy http_proxy no_proxy \
  NODE_EXTRA_CA_CERTS SSL_CERT_FILE SSL_CERT_DIR XDG_CONFIG_HOME XDG_RUNTIME_DIR; do
  eval "val=\${$v-}"
  [ -n "$val" ] && set -- "$@" "$v=$val"
done
FIRST=$BIN
for b in "$BIN" "$BIN2"; do
  [ -n "$b" ] || continue
  BIN=$b
  ask "$@"
  GOT=$(reading)
  case "$GOT" in
    none | nolimits | '') note "$GOT" ;;
    *) save "$GOT" "$(saved_account)" ;;
  esac
done

# No reading. Without a sign-in of its own Claude Code has none to give; with
# one and still no report, it is a Claude Code from before /usage gave them.
if [ "$WORST" = signin ]; then
  AUTH=$(cd "$STATE" 2>/dev/null && env "$@" "$FIRST" auth status 2>/dev/null </dev/null |
    tr -d ' \n\r\t' | sed -n 's/.*"authMethod":"\([^"]*\)".*/\1/p')
  case "$AUTH" in
    claude.ai) WORST=old ;;
    *api*) WORST=nolimits ;;
  esac
fi
done_with "$WORST"

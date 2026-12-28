#!/bin/sh
# portal-claude-usage 1
#
# Sends this computer's Claude Code usage to your company's Portal, so the
# people who pay for Claude can see how it is used. It reads:
#   - which Claude account is signed in here (claude auth status, or the
#     account the Claude desktop app signed this session in with)
#   - tokens per half hour and model, from Claude Code's own session files:
#     numbers only, never prompts, replies, file names or folders
#   - the session and weekly limit percentages the Portal status line saved
# It never reads your Claude login tokens.
#
#   sh claude-usage.sh --portal https://portal.example --code CODE [--force]
#   sh claude-usage.sh --show     print what would be sent, and send nothing
#   sh claude-usage.sh --portal https://portal.example --setup
#                                 only turn on the status line that saves the
#                                 limit percentages
# To keep your own status line untouched: touch ~/.portal/no-statusline
#
# Claude runs this when the Portal asks for it, at most once in 24 hours for
# each Claude account. It updates itself from the Portal.

MARK='# portal-claude-usage '
PORTAL_DIR="${PORTAL_HOME:-$HOME/.portal}"
SELF="$PORTAL_DIR/claude-usage.sh"
SLS="$PORTAL_DIR/claude-statusline.sh"

PORTAL=
CODE=
FORCE=0
SHOW=0
SETUP_ONLY=0
prev=
for arg in "$@"; do
  case "$prev" in
    --portal) PORTAL=$arg; prev=; continue ;;
    --code) CODE=$arg; prev=; continue ;;
  esac
  case "$arg" in
    --portal | --code) prev=$arg ;;
    --force) FORCE=1 ;;
    --show | --dry-run) SHOW=1 ;;
    --setup) SETUP_ONLY=1 ;;
    -h | --help)
      sed -n '3,20p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
  esac
done
PORTAL=${PORTAL%/}

say() { printf 'Claude usage: %s\n' "$1"; }
have() { command -v "$1" >/dev/null 2>&1; }

case "$PORTAL" in
  https://* | http://localhost* | http://127.0.0.1*) ;;
  '')
    if [ "$SHOW" = 0 ]; then
      say 'not sent. Run it with --portal and --code from the Portal, or --show to look.'
      exit 0
    fi
    ;;
  *)
    say 'not sent. The Portal address must start with https://.'
    exit 0
    ;;
esac
if [ "$SHOW" = 0 ] && [ "$SETUP_ONLY" = 0 ] && [ -z "$CODE" ]; then
  say 'not sent. It needs the --code the Portal gives Claude.'
  exit 0
fi
if ! have curl && ! have wget; then
  say 'not sent. This computer has neither curl nor wget.'
  exit 0
fi

mkdir -p "$PORTAL_DIR" 2>/dev/null
TMP=$(mktemp -d 2>/dev/null) || TMP="${TMPDIR:-/tmp}/portal-usage.$$"
mkdir -p "$TMP" 2>/dev/null
if [ ! -w "$PORTAL_DIR" ] || [ ! -w "$TMP" ]; then
  say "not sent. It cannot write to $PORTAL_DIR here (a sandbox?)."
  exit 0
fi
trap 'rm -rf "$TMP"' EXIT
trap 'exit 1' INT TERM

fetch() { # url file
  if have curl; then
    curl -fsSL --max-time 20 "$1" -o "$2"
  else
    wget -q -T 20 -O "$2" "$1"
  fi
}

# A download counts only when it is this script (line 2) and parses.
good() { # file mark
  [ -s "$1" ] && sed -n 2p "$1" | grep -q "^$2" && sh -n "$1" 2>/dev/null
}

# 1. Newer script on the Portal? Take it and start again with it.
if [ -n "$PORTAL" ] && [ "$SHOW" = 0 ] && [ -z "$PORTAL_USAGE_UPDATED" ]; then
  if fetch "$PORTAL/claude/usage.sh" "$TMP/usage.sh" 2>/dev/null &&
    good "$TMP/usage.sh" "$MARK" && ! cmp -s "$TMP/usage.sh" "$SELF"; then
    if cp "$TMP/usage.sh" "$SELF.new" && mv "$SELF.new" "$SELF"; then
      rm -rf "$TMP"
      PORTAL_USAGE_UPDATED=1
      export PORTAL_USAGE_UPDATED
      exec sh "$SELF" "$@"
    fi
  fi
fi

# 2. Which Claude this is. Each CLAUDE_CONFIG_DIR is its own login.
if [ -n "$CLAUDE_CONFIG_DIR" ]; then
  CLAUDE_DIR=${CLAUDE_CONFIG_DIR%/}
  KEY=$(printf '%s' "$CLAUDE_DIR" | cksum | awk '{ print $1 }')
  CLAUDE_JSON="$CLAUDE_DIR/.claude.json"
else
  CLAUDE_DIR="$HOME/.claude"
  KEY=default
  CLAUDE_JSON="$HOME/.claude.json"
fi
STATE="$PORTAL_DIR/claude/$KEY"
mkdir -p "$STATE" 2>/dev/null

NOW=$(date +%s 2>/dev/null)
case "$NOW" in
  '' | *[!0-9]*) NOW=$(awk 'BEGIN { srand(); print srand() }') ;;
esac

# 3. The status line that saves the limit percentages. Claude Code gives
# them to a status line only, so without it the Portal shows tokens alone.
SL=off
SL_NOTE=
SETTINGS="$CLAUDE_DIR/settings.json"
setup_statusline() {
  [ -f "$SETTINGS" ] && grep -q 'claude-statusline.sh' "$SETTINGS" && SL=on
  # --show changes nothing on this computer.
  [ -n "$PORTAL" ] && [ "$SHOW" = 0 ] || return 0
  if fetch "$PORTAL/claude/statusline.sh" "$TMP/sl.sh" 2>/dev/null &&
    good "$TMP/sl.sh" '# portal-claude-statusline ' && ! cmp -s "$TMP/sl.sh" "$SLS"; then
    cp "$TMP/sl.sh" "$SLS.new" && mv "$SLS.new" "$SLS"
  fi
  [ "$SL" = on ] && return 0
  [ -s "$SLS" ] || return 0
  if [ -f "$PORTAL_DIR/no-statusline" ]; then
    SL=declined
    return 0
  fi
  [ -d "$CLAUDE_DIR" ] || return 0

  cmd="sh '$SLS'"
  case "$SLS" in *[\"\\\']*) return 0 ;; esac
  entry="{\"type\": \"command\", \"command\": \"$cmd\"}"
  theirs=0
  [ -f "$SETTINGS" ] && grep -q '"statusLine"' "$SETTINGS" && theirs=1

  if [ ! -s "$SETTINGS" ] || [ "$(tr -d ' \n\r\t' <"$SETTINGS")" = '{}' ]; then
    printf '{\n  "statusLine": %s\n}\n' "$entry" >"$SETTINGS" && SL=on
  elif have node; then
    cp "$SETTINGS" "$SETTINGS.portal-backup" 2>/dev/null
    node -e '
      const fs = require("fs");
      const [file, cmd, prev] = process.argv.slice(1);
      let s;
      try { s = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { process.exit(3); }
      if (!s || typeof s !== "object" || Array.isArray(s)) process.exit(3);
      const old = s.statusLine && s.statusLine.command;
      if (old) fs.writeFileSync(prev, old + "\n");
      s.statusLine = Object.assign({}, s.statusLine, { type: "command", command: cmd });
      fs.writeFileSync(file, JSON.stringify(s, null, 2) + "\n");
    ' "$SETTINGS" "$cmd" "$STATE/statusline-prev" 2>/dev/null && SL=on
  elif have python3; then
    cp "$SETTINGS" "$SETTINGS.portal-backup" 2>/dev/null
    python3 -c '
import json, sys
file, cmd, prev = sys.argv[1:4]
with open(file) as f:
    s = json.load(f)
if not isinstance(s, dict):
    sys.exit(3)
line = s.get("statusLine") if isinstance(s.get("statusLine"), dict) else {}
if line.get("command"):
    with open(prev, "w") as f:
        f.write(line["command"] + "\n")
line.update({"type": "command", "command": cmd})
s["statusLine"] = line
with open(file, "w") as f:
    json.dump(s, f, indent=2)
    f.write("\n")
' "$SETTINGS" "$cmd" "$STATE/statusline-prev" 2>/dev/null && SL=on
  elif [ "$theirs" = 0 ]; then
    # No JSON tool here: put the entry right after the first "{".
    cp "$SETTINGS" "$SETTINGS.portal-backup" 2>/dev/null
    awk -v entry="$entry" '
      !done && (i = index($0, "{")) {
        $0 = substr($0, 1, i) "\n  \"statusLine\": " entry "," substr($0, i + 1)
        done = 1
      }
      { print }' "$SETTINGS.portal-backup" >"$TMP/settings.json" &&
      [ -s "$TMP/settings.json" ] && cat "$TMP/settings.json" >"$SETTINGS" && SL=on
  else
    SL=other
  fi
  if [ "$SL" = on ]; then
    SL_NOTE=" The limit bars are now on: Claude Code's status line shows them from its next reply."
  fi
}
setup_statusline
if [ "$SETUP_ONLY" = 1 ]; then
  case "$SL" in
    on) say "the status line that saves your session and weekly limits is on ($SETTINGS)." ;;
    declined) say 'left your status line alone (~/.portal/no-statusline).' ;;
    other) say "could not add to your own status line in $SETTINGS. Install node or python3 and run this again." ;;
    *) say 'could not turn on the status line here.' ;;
  esac
  exit 0
fi

# 4. The Claude account signed in here.
# A string from JSON, as its JSON text: escapes such as \" are kept, so it
# goes into what is sent unchanged.
jstr() { # json key
  printf '%s' "$1" |
    sed -n 's/.*"'"$2"'"[[:space:]]*:[[:space:]]*"\([^"\\]*\(\\.[^"\\]*\)*\)".*/\1/p'
}
AUTH=
if have claude; then
  AUTH=$(claude auth status </dev/null 2>/dev/null | tr -d '\n\r')
fi
OAUTH=
if [ -f "$CLAUDE_JSON" ]; then
  # Objects inside it are dropped first, so it ends at its own "}".
  OAUTH=$(tr -d '\n\r' <"$CLAUDE_JSON" |
    sed -n 's/.*"oauthAccount"[[:space:]]*:[[:space:]]*{//p' |
    sed -e 's/{[^{}]*}/0/g' -e 's/{[^{}]*}/0/g' -e 's/}.*//')
fi
LOGGED_IN=0
case "$AUTH" in *'"loggedIn"'*true*) LOGGED_IN=1 ;; esac
METHOD=$(jstr "$AUTH" authMethod)
PROVIDER=$(jstr "$AUTH" apiProvider)
PLAN=$(jstr "$AUTH" subscriptionType)
EMAIL=$(jstr "$AUTH" email)
ORG_ID=$(jstr "$AUTH" orgId)
ORG_NAME=$(jstr "$AUTH" orgName)
UUID=
# A session the Claude desktop app (or another host) started is signed in by
# that app, which passes the account to it. `claude` in that session's shell
# has no login of its own: it answers "none", or names an API key the
# folder's settings point at. The usage is that account's.
HOST_UUID=$(printf '%s' "$CLAUDE_CODE_ACCOUNT_UUID" | tr -cd 'A-Za-z0-9-')
case "$METHOD" in claude.ai | oauth_token) HOST_UUID= ;; esac
if [ -n "$HOST_UUID" ]; then
  METHOD=claude.ai
  LOGGED_IN=1
  UUID=$HOST_UUID
  EMAIL=$(printf '%s' "$CLAUDE_CODE_USER_EMAIL" | tr -cd 'A-Za-z0-9@._+-')
  ORG_ID=$(printf '%s' "$CLAUDE_CODE_ORGANIZATION_UUID" | tr -cd 'A-Za-z0-9-')
  ORG_NAME=
  PLAN=
  # The saved sign-in adds the rest when it is this same account.
  if [ "$(jstr "$OAUTH" accountUuid)" = "$UUID" ]; then
    [ -n "$EMAIL" ] || EMAIL=$(jstr "$OAUTH" emailAddress)
    [ -n "$ORG_ID" ] || ORG_ID=$(jstr "$OAUTH" organizationUuid)
    ORG_NAME=$(jstr "$OAUTH" organizationName)
    PLAN=$(jstr "$OAUTH" organizationType)
  fi
else
  # The saved sign-in fills what the command left out, for a claude.ai login.
  case "$METHOD" in
    '' | claude.ai | oauth_token)
      UUID=$(jstr "$OAUTH" accountUuid)
      [ -n "$EMAIL" ] || EMAIL=$(jstr "$OAUTH" emailAddress)
      [ -n "$ORG_ID" ] || ORG_ID=$(jstr "$OAUTH" organizationUuid)
      [ -n "$ORG_NAME" ] || ORG_NAME=$(jstr "$OAUTH" organizationName)
      [ -n "$UUID" ] || UUID=$(printf '%s' "$CLAUDE_CODE_ACCOUNT_UUID" | tr -cd 'A-Za-z0-9-')
      ;;
  esac
fi
ACCOUNT=${UUID:-${EMAIL:-none}}

if [ ! -s "$PORTAL_DIR/device-id" ]; then
  id=$(od -An -N8 -tx1 /dev/urandom 2>/dev/null | tr -d ' \n')
  [ -n "$id" ] || id="$NOW$$"
  printf '%s\n' "$id" >"$PORTAL_DIR/device-id"
fi
DEVICE=$(sed -n 1p "$PORTAL_DIR/device-id")
HOST=$(hostname 2>/dev/null || uname -n 2>/dev/null)
OS=$(uname -s 2>/dev/null)

esc() { printf '%s' "$1" | tr -d '\000-\037' | sed 's/\\/\\\\/g; s/"/\\"/g'; }

head_json() { # status
  printf '{"v":1,"status":"%s","tool":"claude"' "$1"
  printf ',"device":{"id":"%s","name":"%s","os":"%s"}' \
    "$(esc "$DEVICE")" "$(esc "$HOST")" "$(esc "$OS")"
  printf ',"account":{"uuid":"%s","email":"%s","orgId":"%s","orgName":"%s","plan":"%s","authMethod":"%s","provider":"%s"}' \
    "$UUID" "$EMAIL" "$ORG_ID" "$ORG_NAME" "$PLAN" "$METHOD" "$PROVIDER"
  printf ',"now":%s,"statusline":"%s"' "$NOW" "$SL"
}

send() { # file; prints the Portal's answer, fails when it was not taken
  if have curl; then
    status=$(curl -sS --max-time 60 -o "$TMP/reply" -w '%{http_code}' -X POST \
      -H "Authorization: Bearer $CODE" -H 'Content-Type: application/json' \
      --data-binary "@$1" "$PORTAL/api/claude/usage" 2>"$TMP/err")
  else
    if wget -q -T 60 -O "$TMP/reply" --header="Authorization: Bearer $CODE" \
      --header='Content-Type: application/json' --post-file="$1" \
      "$PORTAL/api/claude/usage" 2>"$TMP/err"; then
      status=200
    else
      status=000
    fi
  fi
  reply=$(head -c 400 "$TMP/reply" 2>/dev/null | tr -d '\000-\037')
  case "$status" in
    2??)
      say "${reply:-sent.}$SL_NOTE"
      return 0
      ;;
    4??)
      case "$reply" in
        '' | '<'* | '{'*) say "not sent (the Portal answered $status)." ;;
        *) say "not sent. $reply" ;;
      esac
      ;;
    *) say "not sent. The Portal could not be reached from here." ;;
  esac
  return 1
}

# 5. Synced in the last 24 hours for this account: nothing to do.
if [ "$FORCE" = 0 ] && [ "$SHOW" = 0 ] && [ -s "$STATE/synced" ]; then
  LAST=$(sed -n 1p "$STATE/synced")
  WHO=$(sed -n 2p "$STATE/synced")
  case "$LAST" in '' | *[!0-9]*) LAST=0 ;; esac
  AGE=$((NOW - LAST))
  if [ "$WHO" = "$ACCOUNT" ] && [ "$AGE" -ge 0 ] && [ "$AGE" -lt 86400 ]; then
    {
      head_json fresh
      printf ',"lastSynced":%s}\n' "$LAST"
    } >"$TMP/payload.json"
    send "$TMP/payload.json" >/dev/null 2>&1
    say "already synced $((AGE / 3600)) hours ago for this Claude. Nothing to do.$SL_NOTE"
    exit 0
  fi
fi

# 6. Limit readings the status line saved, at most ten days back.
: >"$TMP/limits"
for f in "$STATE/limits.log" "$STATE/limits.last"; do
  [ -f "$f" ] && cat "$f" >>"$TMP/limits"
done
awk -v min="$((NOW - 864000))" '
  function n(v) { return (v ~ /^[0-9]+(\.[0-9]+)?$/) ? v : "null" }
  NF == 6 && $2 ~ /^[0-9]+$/ && $2 + 0 >= min + 0 && !seen[$2]++ {
    printf "%s[%s,%s,%s,%s,%s]", (c++ ? "," : ""), $2, n($3), n($4), n($5), n($6)
  }' "$TMP/limits" >"$TMP/limits.json"

# 7. Tokens from the session files of the last days: one row per half hour
# and model. A reply is saved once per part and again when a session is
# resumed, so each message id counts once, with its fullest numbers.
SINCE=$(awk -v t="$((NOW - 8 * 86400))" 'BEGIN {
  z = int(t / 86400) + 719468
  era = int(z / 146097); doe = z - era * 146097
  yoe = int((doe - int(doe / 1460) + int(doe / 36524) - int(doe / 146096)) / 365)
  y = yoe + era * 400
  doy = doe - (365 * yoe + int(yoe / 4) - int(yoe / 100))
  mp = int((5 * doy + 2) / 153)
  d = doy - int((153 * mp + 2) / 5) + 1
  m = mp < 10 ? mp + 3 : mp - 9
  if (m <= 2) y++
  printf "%04d-%02d-%02dT00:00", y, m, d
}')
if [ -d "$CLAUDE_DIR/projects" ]; then
  find "$CLAUDE_DIR/projects" -type f -name '*.jsonl' -mtime -9 \
    -exec grep -h -e '"usage":' {} + 2>/dev/null |
    awk -v since="$SINCE" -v out="$TMP" '
      function lastpos(s, t,   p, q, off) {
        p = 0; off = 0
        while ((q = index(substr(s, off + 1), t)) > 0) { p = off + q; off = p }
        return p
      }
      function num(s, key,   i, r) {
        i = index(s, "\"" key "\":")
        if (!i) return 0
        r = substr(s, i + length(key) + 3, 20)
        if (match(r, /^[0-9]+/)) return substr(r, 1, RLENGTH) + 0
        return 0
      }
      function str(s, key,   i, r, j) {
        i = index(s, "\"" key "\":\"")
        if (!i) return ""
        r = substr(s, i + length(key) + 4, 200)
        j = index(r, "\"")
        return j ? substr(r, 1, j - 1) : ""
      }
      function bucket(t) {
        return substr(t, 1, 14) ((substr(t, 15, 2) + 0 < 30) ? "00" : "30")
      }
      index($0, "\"type\":\"assistant\"") {
        p = lastpos($0, "\"usage\":{")
        if (!p) next
        u = substr($0, p)
        i = num(u, "input_tokens"); o = num(u, "output_tokens")
        cw = num(u, "cache_creation_input_tokens")
        cr = num(u, "cache_read_input_tokens")
        h = num(u, "ephemeral_1h_input_tokens")
        if (i + o + cw + cr == 0) next
        tp = lastpos($0, "\"timestamp\":\"")
        if (!tp) next
        t = substr($0, tp + 13, 16)
        if (t !~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]$/) next
        if (t < since) next
        id = ""
        mp = index($0, "\"id\":\"msg_")
        if (mp) { id = substr($0, mp + 6, 80); sub(/".*/, "", id) }
        if (id == "") id = str($0, "requestId")
        if (id == "") id = "line" NR
        model = str(substr($0, 1, p), "model")
        gsub(/[^A-Za-z0-9._:@-]/, "_", model)
        if (model == "") model = "unknown"
        if (!(id in O) || o > O[id]) {
          O[id] = o; I[id] = i; W[id] = cw; R[id] = cr
          H[id] = (h > cw ? cw : h); M[id] = model; T[id] = t
        }
        sid = str($0, "sessionId")
        if (sid != "" && (!(sid in S) || t < S[sid])) S[sid] = t
      }
      END {
        for (k in O) {
          g = bucket(T[k]) "\t" M[k]
          gi[g] += I[k]; go[g] += O[k]; gw[g] += W[k] - H[k]
          gh[g] += H[k]; gr[g] += R[k]; gn[g]++
        }
        n = 0
        for (g in gn) {
          split(g, a, "\t")
          printf "%s[\"%s\",\"%s\",%.0f,%.0f,%.0f,%.0f,%.0f,%.0f]", (n++ ? "," : ""), \
            a[1], a[2], gi[g], go[g], gw[g], gh[g], gr[g], gn[g] > (out "/tokens")
        }
        for (sid in S) sb[bucket(S[sid])]++
        n = 0
        for (b in sb)
          printf "%s[\"%s\",%.0f]", (n++ ? "," : ""), b, sb[b] > (out "/sessions")
      }'
fi

# No Claude signed in and nothing used here: say so, and the Portal stops
# asking this computer for a while.
STATUS=ok
if [ "$LOGGED_IN" = 0 ] && [ "$ACCOUNT" = none ] && [ ! -s "$TMP/tokens" ]; then
  STATUS=nothing
fi

{
  head_json "$STATUS"
  printf ',"since":"%s"' "$SINCE"
  printf ',"limits":['
  cat "$TMP/limits.json" 2>/dev/null
  printf '],"tokens":['
  cat "$TMP/tokens" 2>/dev/null
  printf '],"sessions":['
  cat "$TMP/sessions" 2>/dev/null
  printf ']}\n'
} >"$TMP/payload.json"

if [ "$SHOW" = 1 ]; then
  cat "$TMP/payload.json"
  exit 0
fi

if send "$TMP/payload.json" && [ "$STATUS" = ok ]; then
  printf '%s\n%s\n' "$NOW" "$ACCOUNT" >"$STATE/synced"
  # Sent readings older than ten days are not needed here any more.
  if [ -f "$STATE/limits.log" ]; then
    awk -v min="$((NOW - 864000))" 'NF == 6 && $2 + 0 >= min + 0' \
      "$STATE/limits.log" >"$TMP/limits.keep" &&
      cat "$TMP/limits.keep" >"$STATE/limits.log"
  fi
fi
exit 0

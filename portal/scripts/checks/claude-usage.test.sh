#!/bin/sh
# Tests public/claude/usage.sh, statusline.sh and limits.sh against made-up
# Claude Code files, a pretend `claude` and a stand-in Portal. Needs node (for
# the stand-in) and curl.
#
#   sh scripts/checks/claude-usage.test.sh            with this computer's awk
#   sh scripts/checks/claude-usage.test.sh gawk       with another awk
#   SH=dash sh scripts/checks/claude-usage.test.sh    with another shell
#
# The scripts must work with mawk, gawk, the BSD/macOS awk and busybox awk.

set -u
HERE=$(cd "$(dirname "$0")/../.." && pwd)
SRC="$HERE/public/claude"
AWK=${1:-awk}
RUN=${SH:-sh}
T=$(mktemp -d)
PORT=$((20000 + $$ % 20000))
PORTAL="http://localhost:$PORT"
fails=0

ok() { printf '  ok    %s\n' "$1"; }
bad() { printf '  FAIL  %s\n' "$1"; fails=$((fails + 1)); }
check() { if eval "$2"; then ok "$1"; else bad "$1"; fi; } # name, test

# A PATH with the chosen awk first and a pretend `claude`.
BIN="$T/bin"
mkdir -p "$BIN" "$T/home" "$T/got"
case "$AWK" in
  busybox) printf '#!/bin/sh\nexec %s awk "$@"\n' "$(command -v busybox)" >"$BIN/awk" ;;
  *) printf '#!/bin/sh\nexec %s "$@"\n' "$(command -v "$AWK")" >"$BIN/awk" ;;
esac
cat >"$BIN/claude" <<'EOF'
#!/bin/sh
# `claude -p /usage ...`: the limits, as the usage report of the real one.
if [ "$1 $2" = "-p /usage" ]; then
  env | sed 's/=.*//' | sort >"$HOME/usage-env"
  [ -f "$HOME/old-claude" ] && { echo "error: unknown option '--safe-mode'" >&2; exit 1; }
  # Before /usage gave the limits: the cost summary and nothing else.
  [ -f "$HOME/no-report" ] && { echo '{"type":"assistant","message":{"content":[{"type":"text","text":"Total cost: $0.0000"}]}}'; exit 0; }
  echo '{"type":"system","subtype":"init","apiKeySource":"none","slash_commands":["usage"]}'
  report=
  if [ -n "$CLAUDE_CODE_ACCOUNT_UUID" ]; then
    # A session an app signed in: only some apps can read the plan.
    [ -f "$HOME/host-limits" ] && report=host
  elif [ ! -f "$HOME/signed-out" ]; then
    report=saved
  fi
  [ -f "$HOME/no-plan" ] && [ -n "$report" ] && report=null
  case "$report" in
    '') echo '{"type":"assistant","message":{"content":[{"type":"text","text":"Estimated cost: $0.0000"}]}}' ;;
    null) echo '{"type":"assistant","message":{"content":[]},"usage_report":{"session":{"model_usage":{}},"rate_limits":null}}' ;;
    *)
      five=42.5; [ "$report" = host ] && five=61
      echo '{"type":"assistant","message":{"content":[{"type":"text","text":"said \"usage_report\" and \"limits\":[{"}]},"usage_report":{"session":{"total_cost_usd":0,"model_usage":{}},"rate_limits":{"limits":[{"kind":"weekly_scoped","group":"weekly","percent":9,"resets_at":"2030-01-05T00:00:00+05:30","scope":{"model":{"display_name":"Opus {x}"}},"severity":"normal","is_active":false},{"kind":"session","group":"session","percent":'"$five"',"resets_at":"2030-01-02T10:00:00.000Z","scope":null,"severity":"normal","is_active":true},{"kind":"weekly_all","group":"weekly","percent":17,"resets_at":"2030-01-05T00:00:00+05:30","severity":"normal","is_active":false}],"extra_usage":null}}}'
      ;;
  esac
  echo '{"type":"result","subtype":"success","local_command":"usage"}'
  exit 0
fi
[ "$1 $2" = "auth status" ] || exit 2
[ -f "$HOME/signed-out" ] && { echo '{"loggedIn": false, "authMethod": "none", "apiProvider": "firstParty"}'; exit 1; }
# In a session the desktop app started, `claude` has no login of its own.
[ -f "$HOME/hosted" ] && { echo '{"loggedIn": true, "authMethod": "none", "apiProvider": "firstParty", "apiKeySource": "apiKeyHelper"}'; exit 0; }
[ -f "$HOME/api-key" ] && { echo '{"loggedIn": true, "authMethod": "api_key_helper", "apiProvider": "firstParty", "apiKeySource": "apiKeyHelper"}'; exit 0; }
cat <<JSON
{
  "loggedIn": true,
  "authMethod": "claude.ai",
  "apiProvider": "firstParty",
  "email": "dev@example.com",
  "orgId": "org-1",
  "orgName": "Acme \"Labs\"",
  "subscriptionType": "max"
}
JSON
EOF
chmod +x "$BIN/awk" "$BIN/claude"
export HOME="$T/home" PATH="$BIN:$PATH"
unset CLAUDE_CONFIG_DIR PORTAL_HOME PORTAL_USAGE_UPDATED
unset CLAUDE_CODE_ACCOUNT_UUID CLAUDE_CODE_USER_EMAIL CLAUDE_CODE_ORGANIZATION_UUID
unset CLAUDE_CODE_EXECPATH PORTAL_LIMITS_RUN ANTHROPIC_API_KEY

# The stand-in Portal: serves the scripts, keeps what is posted.
node -e '
  const http = require("http"), fs = require("fs"), path = require("path");
  const [src, got, port] = process.argv.slice(1);
  let n = 0;
  http.createServer((req, res) => {
    if (req.method === "GET" && /^\/claude\/(usage|statusline|limits)\.sh$/.test(req.url)) {
      return res.end(fs.readFileSync(path.join(src, path.basename(req.url))));
    }
    if (req.method === "POST" && req.url === "/api/claude/usage") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        if (req.headers.authorization !== "Bearer pusg_test") {
          res.statusCode = 401;
          return res.end("That code has expired. Ask the Portal for a new one.");
        }
        fs.writeFileSync(path.join(got, "post-" + ++n + ".json"), body);
        res.end("synced for dev@example.com.");
      });
      return;
    }
    res.statusCode = 404; res.end("no");
  }).listen(Number(port), () => fs.writeFileSync(path.join(got, "up"), ""));
' "$SRC" "$T/got" "$PORT" &
SERVER=$!
trap 'kill $SERVER 2>/dev/null; rm -rf "$T"' EXIT
i=0
while [ ! -f "$T/got/up" ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i + 1)); done

# Made-up session files. Times are relative to now.
node -e '
  const fs = require("fs"), path = require("path");
  const home = process.argv[1];
  const at = (h) => new Date(Date.now() - h * 3600e3).toISOString();
  const line = (id, model, usage, hoursAgo, session, extra = {}) => JSON.stringify({
    parentUuid: null, isSidechain: false, cwd: "/work/secret-project", sessionId: session,
    message: { model, id, type: "message", role: "assistant",
      content: [{ type: "text", text: "said \"usage\":{\"output_tokens\":999} and \"model\":\"x\"" },
        { type: "tool_use", id: "toolu_1", name: "Agent", input: { model: "sonnet", timestamp: "nope" } }],
      stop_reason: "end_turn", usage },
    requestId: "req_" + id, type: "assistant", uuid: "u-" + Math.random(), timestamp: at(hoursAgo), ...extra });
  const u = (i, o, cw, cr, h1 = 0) => ({ input_tokens: i, cache_creation_input_tokens: cw,
    cache_read_input_tokens: cr, cache_creation: { ephemeral_5m_input_tokens: cw - h1, ephemeral_1h_input_tokens: h1 },
    output_tokens: o, service_tier: "standard" });
  const user = JSON.stringify({ type: "user", sessionId: "s-a", message: { role: "user",
    content: "what does \"usage\":{\"input_tokens\":5} mean" }, timestamp: at(30) });
  const dir = path.join(home, ".claude", "projects", "-work-secret-project");
  fs.mkdirSync(path.join(dir, "s-a", "subagents"), { recursive: true });
  fs.writeFileSync(path.join(dir, "s-a.jsonl"), [
    user,
    line("msg_1", "claude-fable-5-2", u(10, 5, 1000, 0), 30, "s-a"),      // first part of the reply
    line("msg_1", "claude-fable-5-2", u(10, 120, 1000, 0), 30, "s-a"),    // the full reply
    line("msg_2", "claude-fable-5-2", u(3, 80, 0, 5000), 29.9, "s-a"),
    line("msg_s", "<synthetic>", u(0, 0, 0, 0), 29, "s-a"),
    line("msg_old", "claude-fable-5-2", u(7, 7, 7, 7), 24 * 12, "s-a"),   // before the window
    "{ not json",
  ].join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "s-b.jsonl"), [
    line("msg_1", "claude-fable-5-2", u(10, 120, 1000, 0), 30, "s-b"),    // resumed: the same reply again
    line("msg_3", "claude-opus-5-6", u(20, 300, 4000, 60000, 4000), 2, "s-b"),
  ].join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "s-a", "subagents", "agent-1.jsonl"),
    line("msg_4", "claude-haiku-5-5", u(1, 50, 0, 100), 29.8, "s-a") + "\n");
  fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ numStartups: 4,
    oauthAccount: { accountUuid: "uuid-1", emailAddress: "saved@example.com",
      organizationUuid: "org-saved", ccOnboardingFlags: {}, organizationType: "claude_max",
      organizationName: "Saved" }, projects: {} }, null, 2));
' "$HOME"

echo "awk: $AWK ($("$BIN/awk" --version 2>/dev/null | head -1 || true)), sh: $RUN"

echo "status line"
NOWS=$(date +%s)
IN='{"model":{"id":"claude-fable-5-2","display_name":"Fable 5.2"},"rate_limits":{"five_hour":{"used_percentage":23.5,"resets_at":'$((NOWS + 9000))'},"seven_day":{"resets_at":'$((NOWS + 300000))',"used_percentage":41.2}}}'
OUT=$(printf '%s' "$IN" | $RUN "$SRC/statusline.sh")
check "shows session and week" '[ "$OUT" = "[Fable 5.2] session 24% · week 41%" ]'
S="$HOME/.portal/claude/default"
check "saves the reading" 'grep -q " 23.5 $((NOWS + 9000)) 41.2 $((NOWS + 300000))\$" "$S/limits.last"'
# An older reading in another ten minutes moves to the log.
printf '%s %s 11 %s 30.5 %s\n' "$((NOWS / 600 - 7))" "$((NOWS - 4200))" "$((NOWS + 9000))" "$((NOWS + 300000))" >"$S/limits.last"
printf '%s' "$IN" | $RUN "$SRC/statusline.sh" >/dev/null
check "keeps one reading per ten minutes" '[ "$(wc -l <"$S/limits.log")" -eq 1 ] && grep -q " 11 " "$S/limits.log"'
OUT=$(printf '%s' '{"model":{"display_name":"Opus 5.6"}}' | $RUN "$SRC/statusline.sh")
check "no limits yet: only the model" '[ "$OUT" = "[Opus 5.6] " ] && [ "$(wc -l <"$S/limits.log")" -eq 1 ]'

echo "first run: downloads nothing new, turns on the status line and the hook, sends"
mkdir -p "$HOME/.portal"
cp "$SRC/usage.sh" "$HOME/.portal/claude-usage.sh"
sleep 1 # its own reading is not in the same second as the status line's
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --code pusg_test)
check "says it synced" 'case "$OUT" in "Claude usage: synced for dev@example.com."*"limit bars are now on"*) true ;; *) false ;; esac'
check "settings.json has the status line" 'grep -q "claude-statusline.sh" "$HOME/.claude/settings.json"'
check "settings.json has the Stop hook, still valid JSON" 'node -e "const s = JSON.parse(require(\"fs\").readFileSync(process.argv[1], \"utf8\")); const h = s.hooks.Stop[0].hooks[0]; process.exit(h.type === \"command\" && h.command.includes(\"claude-limits.sh\") && s.statusLine.command.includes(\"claude-statusline.sh\") ? 0 : 1)" "$HOME/.claude/settings.json"'
check "the limits script is downloaded" 'cmp -s "$SRC/limits.sh" "$HOME/.portal/claude-limits.sh"'
P="$T/got/post-1.json"
node -e '
  const p = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  const fail = (m) => { console.log("  FAIL  " + m); process.exitCode = 1; };
  const eq = (name, a, b) => JSON.stringify(a) === JSON.stringify(b) ? console.log("  ok    " + name) : fail(name + ": " + JSON.stringify(a));
  eq("status", p.status, "ok");
  eq("account", p.account, { uuid: "uuid-1", email: "dev@example.com", orgId: "org-1", orgName: "Acme \"Labs\"", plan: "max", authMethod: "claude.ai", provider: "firstParty" });
  const by = {};
  for (const [, model, i, o, cw, h, cr, n] of p.tokens) {
    const m = (by[model] ??= [0, 0, 0, 0, 0, 0]);
    [i, o, cw, h, cr, n].forEach((v, k) => (m[k] += v));
  }
  eq("each reply counted once, fullest numbers", by["claude-fable-5-2"], [13, 200, 1000, 0, 5000, 2]);
  eq("one-hour cache writes apart", by["claude-opus-5-6"], [20, 300, 0, 4000, 60000, 1]);
  eq("subagent files counted", by["claude-haiku-5-5"], [1, 50, 0, 0, 100, 1]);
  eq("no other models", Object.keys(by).sort(), ["claude-fable-5-2", "claude-haiku-5-5", "claude-opus-5-6"]);
  eq("half-hour rows", p.tokens.every((r) => /^\d{4}-\d\d-\d\dT\d\d:[03]0$/.test(r[0])), true);
  eq("sessions started", p.sessions.reduce((s, r) => s + r[1], 0), 2);
  eq("limit readings: the status line and one from /usage now", p.limits.length, 3);
  eq("reading shape", p.limits.find((r) => r[1] === 23.5)?.length, 5);
  eq("the /usage reading, resets as epoch seconds", p.limits.find((r) => r[1] === 42.5)?.slice(1),
    [42.5, Date.parse("2030-01-02T10:00:00Z") / 1000, 17, Date.parse("2030-01-04T18:30:00Z") / 1000]);
  eq("says the limits were read", p.limitsState, "ok");
  eq("old session files: nothing told apart", [p.split, p.others], [0, []]);
  eq("and it says how many replies that is", p.untold, p.tokens.reduce((s, r) => s + r[7], 0));
  eq("nothing private", /secret-project|said|toolu_/.test(JSON.stringify(p)), false);
' "$P" || fails=$((fails + 1))

echo "second run inside 24 hours"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --code pusg_test)
check "does nothing" 'case "$OUT" in *"already synced 0 hours ago"*) true ;; *) false ;; esac'
check "tells the Portal it is fresh" 'grep -q "\"status\":\"fresh\"" "$T/got/post-2.json" && grep -q "\"lastSynced\":" "$T/got/post-2.json"'
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --code pusg_test --force)
check "--force sends again" '[ -f "$T/got/post-3.json" ] && grep -q "\"status\":\"ok\"" "$T/got/post-3.json"'

echo "other cases"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --code wrong --force)
check "a bad code is reported, not fatal" '[ $? -eq 0 ] && [ "$OUT" = "Claude usage: not sent. That code has expired. Ask the Portal for a new one." ]'
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --portal "http://localhost:1" --code pusg_test --force)
check "Portal unreachable is reported, not fatal" '[ $? -eq 0 ] && case "$OUT" in *"could not be reached"*) true ;; *) false ;; esac'
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --show)
check "--show prints and sends nothing" 'case "$OUT" in "{\"v\":1,\"status\":\"ok\""*) [ ! -f "$T/got/post-4.json" ] ;; *) false ;; esac'

# A session the Claude desktop app started: the app signs it in and passes
# the account, while `claude` in its shell says "none".
account_is() { # name, the account as JSON; reads $OUT
  if printf '%s' "$OUT" | node -e '
    const p = JSON.parse(require("fs").readFileSync(0, "utf8"));
    process.exit(JSON.stringify(p.account) === JSON.stringify(JSON.parse(process.argv[1])) ? 0 : 1);
  ' "$2"; then ok "$1"; else bad "$1: $(printf '%s' "$OUT" | sed 's/.*"account":\({[^}]*}\).*/\1/')"; fi
}
echo "sessions a host signs in"
touch "$HOME/hosted"
OUT=$(CLAUDE_CODE_ACCOUNT_UUID=uuid-1 $RUN "$HOME/.portal/claude-usage.sh" --show)
account_is "desktop app session: the saved sign-in of that account" \
  '{"uuid":"uuid-1","email":"saved@example.com","orgId":"org-saved","orgName":"Saved","plan":"claude_max","authMethod":"claude.ai","provider":"firstParty"}'
OUT=$(CLAUDE_CODE_ACCOUNT_UUID=uuid-9 CLAUDE_CODE_USER_EMAIL=host@example.com CLAUDE_CODE_ORGANIZATION_UUID=org-9 \
  $RUN "$HOME/.portal/claude-usage.sh" --show)
account_is "another account than the saved one: only what the app passed" \
  '{"uuid":"uuid-9","email":"host@example.com","orgId":"org-9","orgName":"","plan":"","authMethod":"claude.ai","provider":"firstParty"}'
OUT=$(CLAUDE_CODE_ACCOUNT_UUID='uuid-1"x' CLAUDE_CODE_USER_EMAIL='a"b@example.com' $RUN "$HOME/.portal/claude-usage.sh" --show)
check "what the app passed cannot break the JSON" 'printf "%s" "$OUT" | node -e "JSON.parse(require(\"fs\").readFileSync(0, \"utf8\"))"'
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --show)
account_is "no host: \"none\" stays no account" \
  '{"uuid":"","email":"","orgId":"","orgName":"","plan":"","authMethod":"none","provider":"firstParty"}'
rm "$HOME/hosted"
touch "$HOME/api-key"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --show)
account_is "an API key in a terminal stays an API key" \
  '{"uuid":"","email":"","orgId":"","orgName":"","plan":"","authMethod":"api_key_helper","provider":"firstParty"}'
rm "$HOME/api-key"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --show)
account_is "a claude.ai login is as before" \
  '{"uuid":"uuid-1","email":"dev@example.com","orgId":"org-1","orgName":"Acme \"Labs\"","plan":"max","authMethod":"claude.ai","provider":"firstParty"}'

# Runs under other sign-ins. A session file notes the credential its requests
# went out with; replies after the note are that sign-in's.
echo "runs told apart by sign-in"
node -e '
  const fs = require("fs"), path = require("path");
  const home = process.argv[1];
  const at = (h) => new Date(Date.now() - h * 3600e3).toISOString();
  const route = (session, credential, provider = "anthropic") =>
    JSON.stringify({ type: "api-request-route", provider, credential, sessionId: session });
  const line = (id, model, out, hoursAgo, session) => JSON.stringify({
    parentUuid: null, isSidechain: false, type: "assistant", uuid: "u-" + id, timestamp: at(hoursAgo),
    message: { model, id, type: "message", role: "assistant",
      content: [{ type: "tool_use", id: "toolu_2", name: "Agent", input: { sessionId: "not-this" } }],
      usage: { input_tokens: 1, output_tokens: out, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } },
    requestId: "req_" + id, userType: "external", entrypoint: "sdk-cli", cwd: "/work/agents", sessionId: session, version: "2.1.358" });
  const dir = path.join(home, ".claude", "projects", "-work-agents");
  fs.mkdirSync(path.join(dir, "s-k", "subagents"), { recursive: true });
  // An API key run, with a subagent file that has no note of its own.
  fs.writeFileSync(path.join(dir, "s-k.jsonl"), [route("s-k", "key"), route("s-k", "key"),
    line("msg_k1", "claude-sonnet-5-6", 100, 5, "s-k")].join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "s-k", "subagents", "agent-9.jsonl"),
    line("msg_k2", "claude-sonnet-5-6", 10, 4.9, "s-k") + "\n");
  // One session: the login first, an API key after.
  fs.writeFileSync(path.join(dir, "s-m.jsonl"), [route("s-m", "login"),
    line("msg_m1", "claude-sonnet-5-6", 1000, 4, "s-m"), route("s-m", "token"),
    line("msg_m2", "claude-sonnet-5-6", 20, 3.9, "s-m")].join("\n") + "\n");
  // A session an app (the desktop app) signed in, and one on a cloud provider.
  fs.writeFileSync(path.join(dir, "s-h.jsonl"), [route("s-h", "none"),
    line("msg_h1", "claude-sonnet-5-6", 5000, 3, "s-h")].join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "s-c.jsonl"), [route("s-c", "cloud", "bedrock"),
    line("msg_c1", "us.anthropic.claude-opus-5-6-v1:0", 7, 2, "s-c")].join("\n") + "\n");
' "$HOME"
groups_are() { # name, a JS test on p (the payload) and out(group, model); reads $OUT
  if printf '%s' "$OUT" | node -e '
    const p = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const out = (g, model) => (g?.tokens ?? []).filter((r) => r[1] === model).reduce((s, r) => s + r[3], 0);
    const other = (who) => p.others.find((o) => (o.account.uuid || o.account.authMethod) === who);
    const sessions = (g) => (g?.sessions ?? []).reduce((s, r) => s + r[1], 0);
    process.exit(eval(process.argv[1]) ? 0 : 1);
  ' "$2"; then ok "$1"; else bad "$1: $(printf '%s' "$OUT" | cut -c1-600)"; fi
}
S5="claude-sonnet-5-6"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --show)
groups_are "terminal login: its own runs and the app's stay the account's" \
  'p.account.uuid === "uuid-1" && out(p, "'$S5'") === 6000 && out(p, "claude-fable-5-2") === 200'
groups_are "API key and cloud runs are a record of their own" \
  'p.others.length === 1 && other("api_key").account.email === "" && out(other("api_key"), "'$S5'") === 130 && out(other("api_key"), "us.anthropic.claude-opus-5-6-v1:0") === 7'
groups_are "sessions counted where they started" 'sessions(other("api_key")) === 2 && sessions(p) === 4 && p.split === 1'
groups_are "replies from files with no note are counted, and under the account" \
  'p.untold > 0 && p.untold === p.tokens.reduce((s, r) => s + r[7], 0) - 2'
groups_are "the limits stay with the account" 'p.limits.length >= 3 && other("api_key").limits.length === 0'
touch "$HOME/api-key"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --show)
groups_are "synced from an API key run: the saved sign-in is sent beside it" \
  'p.account.authMethod === "api_key_helper" && out(p, "'$S5'") === 130 && out(p, "claude-fable-5-2") === 200 && out(other("uuid-1"), "'$S5'") === 6000 && other("uuid-1").account.email === "saved@example.com" && other("uuid-1").limits.length >= 3 && p.limits.length === 0'
rm "$HOME/api-key"
touch "$HOME/hosted"
OUT=$(CLAUDE_CODE_ACCOUNT_UUID=uuid-9 CLAUDE_CODE_USER_EMAIL=host@example.com $RUN "$HOME/.portal/claude-usage.sh" --show)
groups_are "desktop app on another account: terminal runs go to the saved sign-in" \
  'p.account.uuid === "uuid-9" && out(p, "'$S5'") === 5000 && out(other("uuid-1"), "'$S5'") === 1000 && out(other("api_key"), "'$S5'") === 130 && p.limits.length === 0 && other("uuid-1").limits.length >= 3'
# A real sync from that session remembers the app's account for later ones.
OUT=$(CLAUDE_CODE_ACCOUNT_UUID=uuid-9 CLAUDE_CODE_USER_EMAIL=host@example.com $RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --code pusg_test --force)
N=$(ls "$T/got" | grep -c '^post-')
check "the app could not give its limits: says the reading is another account's" 'grep -q "\"limitsState\":\"other\"" "$T/got/post-$N.json"'
rm "$HOME/hosted"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --show)
groups_are "back in a terminal: the app's runs go to the account it had" \
  'p.account.uuid === "uuid-1" && out(p, "'$S5'") === 1000 && out(other("uuid-9"), "'$S5'") === 5000 && other("uuid-9").account.email === "host@example.com"'
rm "$HOME/.portal/claude/default/host"

echo "limits from Claude Code's own /usage"
L="$HOME/.portal/claude/default"
rows() { wc -l <"$L/limits.log" | tr -d ' '; }
BEFORE=$(rows)
OUT=$(ANTHROPIC_API_KEY=sk-test $RUN "$HOME/.portal/claude-limits.sh" --now)
check "a reading now, for the saved sign-in" '[ "$OUT" = ok ] && [ "$(rows)" -eq $((BEFORE + 1)) ] && tail -1 "$L/limits.log" | grep -q " 42.5 1893578400 17 1893781800 uuid-1\$"'
check "asked without this session's keys, and marked as its own run" 'grep -q "^PORTAL_LIMITS_RUN\$" "$HOME/usage-env" && ! grep -q "ANTHROPIC_API_KEY" "$HOME/usage-env" && grep -q "^HOME\$" "$HOME/usage-env"'
touch "$HOME/host-limits"
OUT=$(CLAUDE_CODE_ACCOUNT_UUID=uuid-9 $RUN "$HOME/.portal/claude-limits.sh" --now)
check "a session an app signed in: that account's reading, when the app gives it" '[ "$OUT" = ok ] && tail -1 "$L/limits.log" | grep -q " 61 .* uuid-9\$" && grep -q "CLAUDE_CODE_ACCOUNT_UUID" "$HOME/usage-env"'
rm "$HOME/host-limits"
OUT=$(CLAUDE_CODE_ACCOUNT_UUID=uuid-9 $RUN "$HOME/.portal/claude-limits.sh" --now)
check "when it does not: the saved sign-in's, named as such" '[ "$OUT" = ok ] && tail -1 "$L/limits.log" | grep -q " 42.5 .* uuid-1\$"'
BEFORE=$(rows)
touch "$HOME/signed-out"
OUT=$($RUN "$HOME/.portal/claude-limits.sh" --now)
check "not signed in: says so, saves nothing" '[ "$OUT" = signin ] && [ "$(rows)" -eq "$BEFORE" ] && grep -q " signin " "$L/limits.read"'
rm "$HOME/signed-out"
touch "$HOME/no-plan"
OUT=$($RUN "$HOME/.portal/claude-limits.sh" --now)
check "a sign-in with no plan limits" '[ "$OUT" = nolimits ] && [ "$(rows)" -eq "$BEFORE" ]'
rm "$HOME/no-plan"
touch "$HOME/old-claude"
OUT=$($RUN "$HOME/.portal/claude-limits.sh" --now)
check "a Claude Code too old for it" '[ "$OUT" = old ]'
rm "$HOME/old-claude"
touch "$HOME/no-report"
OUT=$($RUN "$HOME/.portal/claude-limits.sh" --now)
check "signed in, but a Claude Code from before /usage gave the limits" '[ "$OUT" = old ]'
touch "$HOME/api-key"
OUT=$($RUN "$HOME/.portal/claude-limits.sh" --now)
check "only an API key on this computer: no limits to read" '[ "$OUT" = nolimits ]'
rm "$HOME/api-key"
# The Claude Code this session runs on is tried too: it can be newer.
{
  echo '#!/bin/sh'
  echo '[ "$1" = "--version" ] && { echo "9.9.9 (Claude Code)"; exit 0; }'
  echo 'rm -f "$HOME/no-report"'
  echo 'exec claude "$@"'
} >"$T/newer"
chmod +x "$T/newer"
OUT=$(CLAUDE_CODE_EXECPATH="$T/newer" $RUN "$HOME/.portal/claude-limits.sh" --now)
check "the session's own Claude Code gives them when the one on the PATH cannot" '[ "$OUT" = ok ]'
rm -f "$HOME/no-report"
printf '#!/bin/sh\necho v22.0.0\n' >"$T/notclaude"
chmod +x "$T/notclaude"
touch "$HOME/signed-out"
OUT=$(CLAUDE_CODE_EXECPATH="$T/notclaude" $RUN "$HOME/.portal/claude-limits.sh" --now)
check "a path that is not Claude Code is left alone" '[ "$OUT" = signin ]'
rm "$HOME/signed-out"
OUT=$(PATH="$T/noclaude:/usr/bin:/bin" $RUN "$HOME/.portal/claude-limits.sh" --now)
check "no claude command" '[ "$OUT" = noclaude ]'

# As the Stop hook: quiet, in the background, once in ten minutes.
rm -f "$L/limits.read" "$L/limits.last"
BEFORE=$(rows)
OUT=$(printf '{"hook_event_name":"Stop"}' | $RUN "$HOME/.portal/claude-limits.sh")
i=0
while [ "$(rows)" -eq "$BEFORE" ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i + 1)); done
check "the hook prints nothing and takes a reading" '[ -z "$OUT" ] && [ "$(rows)" -eq $((BEFORE + 1)) ]'
i=0
while ! grep -q " ok " "$L/limits.read" 2>/dev/null && [ $i -lt 50 ]; do sleep 0.1; i=$((i + 1)); done
$RUN "$HOME/.portal/claude-limits.sh" </dev/null
sleep 0.5
check "not again inside ten minutes" '[ "$(rows)" -eq $((BEFORE + 1)) ]'
rm -f "$L/limits.read"
printf '%s %s 23.5 1 41.2 2\n' "$(($(date +%s) / 600))" "$(date +%s)" >"$L/limits.last"
$RUN "$HOME/.portal/claude-limits.sh" </dev/null
sleep 0.5
check "nor when the status line just saved one" '[ "$(rows)" -eq $((BEFORE + 1)) ] && [ ! -f "$L/limits.read" ]'
rm -f "$L/limits.last"
PORTAL_LIMITS_RUN=1 $RUN "$HOME/.portal/claude-limits.sh" </dev/null
touch "$HOME/.portal/no-hook"
$RUN "$HOME/.portal/claude-limits.sh" </dev/null
sleep 0.5
check "its own run and no-hook: nothing" '[ "$(rows)" -eq $((BEFORE + 1)) ] && [ ! -f "$L/limits.read" ]'
rm "$HOME/.portal/no-hook"

# An older copy of the script replaces itself, then carries on.
sed 's/^# Sends this computer/# OLD Sends this computer/' "$SRC/usage.sh" >"$HOME/.portal/claude-usage.sh"
POSTS=$(ls "$T/got" | grep -c '^post-')
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --code pusg_test --force)
N=$(ls "$T/got" | grep -c '^post-')
check "updates itself from the Portal" 'cmp -s "$SRC/usage.sh" "$HOME/.portal/claude-usage.sh" && [ "$N" -eq $((POSTS + 1)) ]'

# A second Claude login (CLAUDE_CONFIG_DIR) with its own status line.
export CLAUDE_CONFIG_DIR="$T/home/claude-two/"
mkdir -p "$CLAUDE_CONFIG_DIR"
printf '{\n  "model": "opus",\n  "statusLine": {"type": "command", "command": "echo mine", "padding": 0},\n  "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "echo theirs"}]}], "PreToolUse": []}\n}\n' >"$CLAUDE_CONFIG_DIR/settings.json"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --setup)
check "keeps their own status line" 'grep -q "claude-statusline.sh" "$CLAUDE_CONFIG_DIR/settings.json" && grep -q "\"model\": \"opus\"" "$CLAUDE_CONFIG_DIR/settings.json"'
check "keeps their own hooks beside the new one" 'node -e "const s = JSON.parse(require(\"fs\").readFileSync(process.argv[1], \"utf8\")); const c = s.hooks.Stop.map((h) => h.hooks[0].command); process.exit(c.length === 2 && c[0] === \"echo theirs\" && c[1].includes(\"claude-limits.sh\") && Array.isArray(s.hooks.PreToolUse) ? 0 : 1)" "$CLAUDE_CONFIG_DIR/settings.json"'
check "says the hook is on" 'case "$OUT" in *"hook that reads the limits after a reply is on"*) true ;; *) false ;; esac'
$RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --setup >/dev/null
check "and adds it once" '[ "$(grep -c "claude-limits.sh" "$CLAUDE_CONFIG_DIR/settings.json")" -eq 1 ]'
OUT=$(printf '%s' "$IN" | $RUN "$HOME/.portal/claude-statusline.sh")
check "and runs it" '[ "$OUT" = "mine" ]'
K=$(printf '%s' "$T/home/claude-two" | cksum | awk "{ print \$1 }")
check "readings kept per login" '[ -s "$HOME/.portal/claude/$K/limits.last" ]'
touch "$HOME/signed-out"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --code pusg_test)
N=$(ls "$T/got" | grep -c '^post-')
check "no login and no usage: says nothing to send" 'grep -q "\"status\":\"nothing\"" "$T/got/post-$N.json" && [ ! -f "$HOME/.portal/claude/$K/synced" ]'
unset CLAUDE_CONFIG_DIR
rm "$HOME/signed-out"

# No node or python3: the entry is written into settings.json by hand.
BARE="$T/bare"
mkdir -p "$BARE"
for c in sh bash dash busybox cat sed grep tr cksum date mkdir mktemp cp mv rm cmp find od hostname uname head curl wc touch dirname; do
  for d in /usr/bin /bin; do
    [ -x "$d/$c" ] && ln -sf "$d/$c" "$BARE/$c" && break
  done
done
ln -sf "$BIN/awk" "$BARE/awk"
rm -f "$HOME/.claude/settings.json" "$HOME/.claude/settings.json.portal-backup"
printf '{\n  "model": "opus",\n  "env": {"A": "1"}\n}\n' >"$HOME/.claude/settings.json"
OUT=$(PATH="$BARE" $RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --setup)
check "adds the status line and the hook without node or python" 'node -e "const s = JSON.parse(require(\"fs\").readFileSync(process.argv[1], \"utf8\")); process.exit(s.statusLine.command.includes(\"claude-statusline.sh\") && s.hooks.Stop[0].hooks[0].command.includes(\"claude-limits.sh\") && s.model === \"opus\" && s.env.A === \"1\" ? 0 : 1)" "$HOME/.claude/settings.json"'
printf '{\n  "model": "opus",\n  "hooks": {"PreToolUse": []}\n}\n' >"$HOME/.claude/settings.json"
OUT=$(PATH="$BARE" $RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --setup)
check "their own hooks and no JSON tool: the hooks are left alone" 'node -e "const s = JSON.parse(require(\"fs\").readFileSync(process.argv[1], \"utf8\")); process.exit(s.statusLine && !s.hooks.Stop && s.hooks.PreToolUse.length === 0 ? 0 : 1)" "$HOME/.claude/settings.json"'
touch "$HOME/.portal/no-statusline" "$HOME/.portal/no-hook"
rm -f "$HOME/.claude/settings.json"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --setup)
check "no-statusline and no-hook are respected" '[ ! -f "$HOME/.claude/settings.json" ] && case "$OUT" in *"left your status line alone"*) true ;; *) false ;; esac'
rm "$HOME/.portal/no-statusline"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --setup)
check "no-hook alone: the status line only, and says so" 'grep -q "claude-statusline.sh" "$HOME/.claude/settings.json" && ! grep -q "claude-limits.sh" "$HOME/.claude/settings.json" && case "$OUT" in *"left the hook out"*) true ;; *) false ;; esac'

echo
if [ "$fails" -eq 0 ]; then echo "All passed."; else echo "$fails failed."; fi
[ "$fails" -eq 0 ]

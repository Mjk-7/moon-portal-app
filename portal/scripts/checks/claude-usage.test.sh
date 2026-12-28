#!/bin/sh
# Tests public/claude/usage.sh and statusline.sh against made-up Claude Code
# files and a stand-in Portal. Needs node (for the stand-in) and curl.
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

# The stand-in Portal: serves the scripts, keeps what is posted.
node -e '
  const http = require("http"), fs = require("fs"), path = require("path");
  const [src, got, port] = process.argv.slice(1);
  let n = 0;
  http.createServer((req, res) => {
    if (req.method === "GET" && /^\/claude\/(usage|statusline)\.sh$/.test(req.url)) {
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

echo "first run: downloads nothing new, turns on the status line, sends"
mkdir -p "$HOME/.portal"
cp "$SRC/usage.sh" "$HOME/.portal/claude-usage.sh"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --code pusg_test)
check "says it synced" 'case "$OUT" in "Claude usage: synced for dev@example.com."*"limit bars are now on"*) true ;; *) false ;; esac'
check "settings.json has the status line" 'grep -q "claude-statusline.sh" "$HOME/.claude/settings.json"'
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
  eq("limit readings", p.limits.length, 2);
  eq("reading shape", p.limits.find((r) => r[1] === 23.5)?.length, 5);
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

# An older copy of the script replaces itself, then carries on.
sed 's/^# Sends this computer/# OLD Sends this computer/' "$SRC/usage.sh" >"$HOME/.portal/claude-usage.sh"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --code pusg_test --force)
check "updates itself from the Portal" 'cmp -s "$SRC/usage.sh" "$HOME/.portal/claude-usage.sh" && [ -f "$T/got/post-4.json" ]'

# A second Claude login (CLAUDE_CONFIG_DIR) with its own status line.
export CLAUDE_CONFIG_DIR="$T/home/claude-two/"
mkdir -p "$CLAUDE_CONFIG_DIR"
printf '{\n  "model": "opus",\n  "statusLine": {"type": "command", "command": "echo mine", "padding": 0}\n}\n' >"$CLAUDE_CONFIG_DIR/settings.json"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --setup)
check "keeps their own status line" 'grep -q "claude-statusline.sh" "$CLAUDE_CONFIG_DIR/settings.json" && grep -q "\"model\": \"opus\"" "$CLAUDE_CONFIG_DIR/settings.json"'
OUT=$(printf '%s' "$IN" | $RUN "$HOME/.portal/claude-statusline.sh")
check "and runs it" '[ "$OUT" = "mine" ]'
K=$(printf '%s' "$T/home/claude-two" | cksum | awk "{ print \$1 }")
check "readings kept per login" '[ -s "$HOME/.portal/claude/$K/limits.last" ]'
touch "$HOME/signed-out"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --code pusg_test)
check "no login and no usage: says nothing to send" 'grep -q "\"status\":\"nothing\"" "$T/got/post-5.json" && [ ! -f "$HOME/.portal/claude/$K/synced" ]'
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
check "adds the status line without node or python" 'node -e "const s = JSON.parse(require(\"fs\").readFileSync(process.argv[1], \"utf8\")); process.exit(s.statusLine.command.includes(\"claude-statusline.sh\") && s.model === \"opus\" && s.env.A === \"1\" ? 0 : 1)" "$HOME/.claude/settings.json"'
touch "$HOME/.portal/no-statusline"
rm -f "$HOME/.claude/settings.json"
OUT=$($RUN "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --setup)
check "no-statusline is respected" '[ ! -f "$HOME/.claude/settings.json" ] && case "$OUT" in *"left your status line alone"*) true ;; *) false ;; esac'

echo
if [ "$fails" -eq 0 ]; then echo "All passed."; else echo "$fails failed."; fi
[ "$fails" -eq 0 ]

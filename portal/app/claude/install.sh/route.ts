import { NextRequest } from 'next/server';

import { WORKLOG_RULES } from '@/lib/claude/worklogInstructions';

// One-line Claude Code setup for Mac and Linux, shown in Settings:
//   curl -fsSL https://<portal>/claude/install.sh | sh
// It connects the portal MCP server for every project (user scope), saves the
// worklog skill (and the hiring skill with ?hiring=1), and writes the worklog
// rules into the global ~/.claude/CLAUDE.md between markers, so running it
// again updates them in place instead of adding a second copy. It also
// downloads the Claude usage script (public/claude/usage.sh) and lets it
// turn on the status line and the hook that save the limit percentages.
// Public on purpose: it holds no secrets, and sign-in happens later in /mcp.

export const dynamic = 'force-dynamic';

const START = '<!-- portal-worklog:start -->';
const END = '<!-- portal-worklog:end -->';
const EOF = 'PORTAL_WORKLOG_EOF';

const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

export function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  const hiring = request.nextUrl.searchParams.get('hiring') === '1';

  const block = [
    START,
    '# Portal worklog',
    '',
    WORKLOG_RULES,
    "- If the PORTAL connector isn't available, tell me to turn it on first (type /mcp and sign in to portal).",
    END,
  ].join('\n');
  if (block.split('\n').includes(EOF)) {
    return new Response('Instructions clash with the script', { status: 500 });
  }

  const skill = (name: string) =>
    `mkdir -p "$CLAUDE_DIR/skills/${name}"
fetch "$PORTAL/claude/${name}/SKILL.md" "$CLAUDE_DIR/skills/${name}/SKILL.md"
echo "Saved the ${name} skill."`;

  const script = `#!/bin/sh
# Sets up Claude Code to log your work to the portal.
set -e

PORTAL=${quote(origin)}
CLAUDE_DIR="\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"

fetch() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$1" -o "$2"
  else
    wget -qO "$2" "$1"
  fi
}

mkdir -p "$CLAUDE_DIR"

# 1. Skills
${skill('portal-worklog')}
${hiring ? skill('portal-hiring') : ''}

# 2. Worklog instructions in the global CLAUDE.md, read by every session.
MD="$CLAUDE_DIR/CLAUDE.md"
touch "$MD"
TMP=$(mktemp)
# Keep everything else in the file, drop an earlier copy of this block and
# trailing blank lines.
awk -v s=${quote(START)} -v e=${quote(END)} '
  $0 == s { skip = 1; next }
  skip { if ($0 == e) skip = 0; next }
  { lines[++n] = $0 }
  END {
    while (n > 0 && lines[n] ~ /^[[:space:]]*$/) n--
    for (i = 1; i <= n; i++) print lines[i]
  }' "$MD" > "$TMP"
{
  cat "$TMP"
  if [ -s "$TMP" ]; then echo; fi
  cat <<'${EOF}'
${block}
${EOF}
} > "$MD"
rm -f "$TMP"
echo "Saved the worklog instructions in $MD."

# 3. Claude usage: the script Claude runs before a worklog (at most once in
# 24 hours), and the status line and hook that save your session and weekly
# limits.
mkdir -p "$HOME/.portal"
if fetch "$PORTAL/claude/usage.sh" "$HOME/.portal/claude-usage.sh"; then
  sh "$HOME/.portal/claude-usage.sh" --portal "$PORTAL" --setup || true
fi

# 4. The portal connector, for every project on this computer.
if command -v claude >/dev/null 2>&1; then
  claude mcp remove portal --scope user >/dev/null 2>&1 || true
  claude mcp add --scope user --transport http portal "$PORTAL/api/mcp"
  echo ""
  echo "Done. Open Claude Code and type /mcp to sign in to portal."
else
  echo ""
  echo "Claude Code isn't installed yet. Install it, then run:"
  echo "  claude mcp add --scope user --transport http portal $PORTAL/api/mcp"
fi
`;

  return new Response(script, {
    headers: {
      'Content-Type': 'text/x-shellscript; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

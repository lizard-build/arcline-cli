#!/bin/sh
# Arcline CLI installer: curl -fsSL https://arcline.video/install.sh | sh
# Puts `arcline` in ~/.arcline/bin and adds that folder to your PATH. Needs Node.js 18 or newer.
#
# What gets installed is named in https://arcline.video/cli/latest.json (version, url, sha256): the file comes from
# the lizard-build/arcline-cli GitHub release and is installed only if its sha256 matches, so a release changed on
# GitHub alone can't reach anyone. The CLI updates itself the same way.
# What it does, what it touches and how to check it: https://arcline.video/cli/security.md
set -eu
ORIGIN="${ARCLINE_URL:-https://arcline.video}"
DIR="${ARCLINE_HOME:-$HOME/.arcline}/bin"

say() { printf '%s\n' "$*" >&2; }
fail() { say "Error: $*"; exit 1; }

command -v node >/dev/null 2>&1 || fail "Arcline needs Node.js 18 or newer: https://nodejs.org"
major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
[ "$major" -ge 18 ] 2>/dev/null || fail "Arcline needs Node.js 18 or newer (you have $(node -v))."

mkdir -p "$DIR"
chmod 700 "$(dirname "$DIR")" # ~/.arcline holds your keys: only you
tmp="$DIR/.arcline.$$"
trap 'rm -f "$tmp"' EXIT
# Node does the download and the check: same on macOS and Linux, no sha256sum needed.
ARCLINE_MANIFEST="$ORIGIN/cli/latest.json" ARCLINE_OUT="$tmp" node --input-type=module -e '
const m = await (await fetch(process.env.ARCLINE_MANIFEST)).json();
if (!/^https:\/\/github\.com\/lizard-build\/arcline-cli\/releases\/download\//.test(m.url) || !/^[0-9a-f]{64}$/.test(m.sha256)) throw new Error("bad manifest");
const r = await fetch(m.url);
if (!r.ok) throw new Error(`download failed: HTTP ${r.status}`);
const buf = Buffer.from(await r.arrayBuffer());
const sum = (await import("node:crypto")).createHash("sha256").update(buf).digest("hex");
if (sum !== m.sha256) throw new Error(`sha256 mismatch (${sum}): not installing`);
(await import("node:fs")).writeFileSync(process.env.ARCLINE_OUT, buf, {mode: 0o755});
' || fail "could not download the Arcline CLI"
mv "$tmp" "$DIR/arcline"

case ":$PATH:" in
  *":$DIR:"*) ;;
  *)
    line="export PATH=\"$DIR:\$PATH\""
    for rc in "$HOME/.zshrc" "$HOME/.bashrc" "$HOME/.profile"; do
      [ -f "$rc" ] || continue
      grep -qF "$DIR" "$rc" 2>/dev/null || printf '\n# Arcline CLI\n%s\n' "$line" >> "$rc"
    done
    [ -f "$HOME/.zshrc" ] || [ -f "$HOME/.bashrc" ] || printf '\n# Arcline CLI\n%s\n' "$line" >> "$HOME/.profile"
    say "Added $DIR to your PATH. Open a new terminal, or run: $line"
    ;;
esac

say "Installed arcline $("$DIR/arcline" --version)."
say "Next: arcline login, then arcline render <folder>"

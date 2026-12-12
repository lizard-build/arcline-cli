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
base="${ARCLINE_HOME:-$HOME/.arcline}"
DIR="$base/bin"

say() { printf '%s\n' "$*" >&2; }
fail() { say "Error: $*"; exit 1; }

command -v node >/dev/null 2>&1 || fail "Arcline needs Node.js 18 or newer: https://nodejs.org"
major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
[ "$major" -ge 18 ] 2>/dev/null || fail "Arcline needs Node.js 18 or newer (you have $(node -v))."

interactive=false
if [ -t 1 ] && [ -t 2 ] && [ -z "${CI:-}" ]; then
  interactive=true
fi

mkdir -p "$DIR"
chmod 700 "$base" # ~/.arcline holds your keys: only you
tmp="$DIR/.arcline.$$"
trap 'rm -f "$tmp"' EXIT
# Node does the download and the check: same on macOS and Linux, no sha256sum needed.
ARCLINE_MANIFEST="$ORIGIN/cli/latest.json" node --input-type=module - "$tmp" "$DIR/arcline" "$interactive" <<'NODE' || fail "could not install the Arcline CLI"
import {writeFileSync, renameSync} from "node:fs";
import {setTimeout as sleep} from "node:timers/promises";

const [, , tmp, target, interactive] = process.argv;
const {stderr: out, env} = process;
const animate = interactive === "true" && out.columns >= 50 && out.rows >= 7 &&
  env.TERM !== "dumb" && !env.NO_COLOR && !env.ARCLINE_NO_ANIMATION;

async function banner(done) {
  if (!animate) return;
  const arc = [
    "          .-====-.",
    "      .-+**+====+**+-.",
    "    .+*+-.        .-+*+.",
    "   /*+.              .+*\\",
    "  /+                    +\\",
  ];
  const colors = [99, 105, 141, 177, 213];
  for (let x = 0; x <= 30; x += 2) {
    let frame = x || done ? "\x1b[5A" : "";
    for (const [row, line] of arc.entries()) {
      const art = Array.from(line, (ch, col) => {
        if (ch === " " || (!done && col > x)) return " ";
        const glow = x - col >= 0 && x - col < 4;
        const color = glow ? 231 : colors[Math.floor(col / 6)];
        return `\x1b[38;5;${color}m${ch}`;
      }).join("");
      const label = row === 2 ? "\x1b[1mArcline CLI" :
        row === 3 ? (done ? "\x1b[32m[+] Installed" : "Installing...") : "";
      frame += `\r\x1b[K${art}\x1b[0m\x1b[30G${label}\x1b[0m\n`;
    }
    out.write(frame);
    await sleep(24);
  }
}

await banner(false);
const m = await (await fetch(process.env.ARCLINE_MANIFEST)).json();
// Exactly one release file of lizard-build/arcline-cli: no "..", no encoding tricks (the parsed URL must be the same string).
const RELEASE = /^https:\/\/github\.com\/lizard-build\/arcline-cli\/releases\/download\/v\d+\.\d+\.\d+\/arcline\.mjs$/;
if (typeof m.url !== "string" || !RELEASE.test(m.url) || new URL(m.url).href !== m.url || !/^[0-9a-f]{64}$/.test(m.sha256)) throw new Error("bad manifest");
const r = await fetch(m.url);
if (!r.ok) throw new Error(`download failed: HTTP ${r.status}`);
const buf = Buffer.from(await r.arrayBuffer());
const sum = (await import("node:crypto")).createHash("sha256").update(buf).digest("hex");
if (sum !== m.sha256) throw new Error(`sha256 mismatch (${sum}): not installing`);
writeFileSync(tmp, buf, {mode: 0o755, flag: "wx"});
renameSync(tmp, target);
await banner(true);
NODE

case ":$PATH:" in
  *":$DIR:"*) ;;
  *)
    line="export PATH=\"$DIR:\$PATH\""
    [ -f "$HOME/.zshrc" ] || [ -f "$HOME/.bashrc" ] || : >> "$HOME/.profile"
    for rc in "$HOME/.zshrc" "$HOME/.bashrc" "$HOME/.profile"; do
      [ -f "$rc" ] || continue
      grep -qF "$DIR" "$rc" 2>/dev/null || printf '\n# Arcline CLI\n%s\n' "$line" >> "$rc"
    done
    say "Added $DIR to your PATH. Open a new terminal, or run: $line"
    ;;
esac

say "Installed arcline $("$DIR/arcline" --version)."
# curl | sh owns stdin. Give login the terminal and leave the script pipe alone.
has_key() {
  [ -n "${ARCLINE_KEY:-}" ] && return 0
  [ -s "$base/config.json" ] || return 1
  node -e '
    try {
      const {key} = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
      process.exit(key ? 0 : 1);
    } catch { process.exit(1); }
  ' "$base/config.json"
}

login() {
  [ "$interactive" = true ] && [ -z "${ARCLINE_NO_LOGIN:-}" ] || return 1
  terminal=$(tty <&2 2>/dev/null || true)
  [ -c "$terminal" ] && [ -r "$terminal" ] || return 1
  ARCLINE_NO_UPDATE=1 "$DIR/arcline" login < "$terminal"
}

if has_key || login; then
  say "Next: arcline render <folder>"
else
  say "Next: arcline login, then arcline render <folder>"
fi

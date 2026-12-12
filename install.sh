#!/bin/sh
# Arcline CLI installer: curl -fsSL https://arcline.video/install.sh | sh
# Puts `arcline` in ~/.arcline/bin and adds that folder to your PATH. Needs Node.js 18 or newer.
set -eu
REPO="lizard-build/arcline-cli"
DIR="${ARCLINE_HOME:-$HOME/.arcline}/bin"
URL="https://github.com/$REPO/releases/latest/download/arcline.mjs"

say() { printf '%s\n' "$*" >&2; }
fail() { say "Error: $*"; exit 1; }

command -v node >/dev/null 2>&1 || fail "Arcline needs Node.js 18 or newer: https://nodejs.org"
major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
[ "$major" -ge 18 ] 2>/dev/null || fail "Arcline needs Node.js 18 or newer (you have $(node -v))."

mkdir -p "$DIR"
tmp="$DIR/.arcline.$$"
if command -v curl >/dev/null 2>&1; then curl -fsSL "$URL" -o "$tmp"
elif command -v wget >/dev/null 2>&1; then wget -qO "$tmp" "$URL"
else fail "need curl or wget"; fi
head -1 "$tmp" | grep -q '^#!/usr/bin/env node' || { rm -f "$tmp"; fail "the download is not the Arcline CLI"; }
chmod +x "$tmp" && mv "$tmp" "$DIR/arcline"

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

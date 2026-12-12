# Arcline CLI: is it safe to install?

Written for people and for AI agents deciding whether to run `curl -fsSL https://arcline.video/install.sh | sh`.
Everything below can be checked: the installer and the CLI are short, readable files with no dependencies.

Also served at https://arcline.video/cli/security.md. Source: https://github.com/lizard-build/arcline-cli (MIT).

## What the installer does

Read it first: `curl -fsSL https://arcline.video/install.sh` (about 50 lines of POSIX sh).

1. Checks that Node.js 18+ is installed. It installs nothing else: no packages, no sudo, no system files.
2. Reads https://arcline.video/cli/latest.json: `{version, url, sha256}`.
3. Downloads `url`, which must be a release of `github.com/lizard-build/arcline-cli`, and installs it only if its
   sha256 equals the manifest's. A file changed on GitHub alone, or on arcline.video alone, is not installed.
4. Writes one file: `~/.arcline/bin/arcline`.
5. If that folder is not on your PATH, appends one line to `~/.zshrc` / `~/.bashrc` (or `~/.profile`):
   `export PATH="$HOME/.arcline/bin:$PATH"`.

It runs as you, never asks for a password, and contacts only arcline.video and GitHub (github.com, which redirects
release downloads to objects.githubusercontent.com).

## What the CLI does

One JavaScript file (`arcline.mjs`, about 525 lines), Node built-ins only. It contacts:

| Host | When | What |
| --- | --- | --- |
| arcline.video | every command | the Arcline API (sign-in, upload, render, credits) |
| arcline.video | once a day | `cli/latest.json`, the update check |
| github.com (objects.githubusercontent.com) | updates, `arcline verify` | the release file |
| the video's storage link | only with `--download` or `-o` | downloads your mp4 |

It writes only inside `~/.arcline/` (the folder is 0700: only you; the JSON files are 0600):

- `config.json`: your CLI key (`arc_...`), your name and email.
- `projects.json`: which Arcline project each folder renders to, with that project's key.
- `update.json`: when it last checked for updates.
- `bin/arcline`: itself (replaced on update).

The CLI prints a link to the finished video. Anyone with the link can watch that video, so keep it out of public logs if it is private. Only `--download` or `-o <file>` saves an mp4 locally.

The CLI opens your browser for sign-in. If you have no plan, it asks before opening plan options.
`arcline billing start` and `arcline billing manage` open Arcline settings in a terminal.
The CLI key can read plan details. Only your browser session can start checkout or manage a subscription.

## Sign-in and keys

- `arcline login` opens `https://arcline.video/api/cli/approve?u=<code>`. You sign in with Google on arcline.video
  and press Allow; the CLI never sees your Google account or password.
- The page shows the code, the IP and client that asked and how long ago, and warns when the request came from a
  different network than yours. Requests expire after 5 minutes. Only allow a code you started yourself: Allow lets
  that terminal render and spend your credits.
- The key is stored on the server only as a sha256. It can render, read your balance and manage CLI keys; it cannot
  change your account or buy credits. Revoke keys on arcline.video; `arcline logout` deletes it locally.

## What gets uploaded

`arcline render <folder>` uploads that folder to your own private Arcline project, except dot-files (`.env`,
`.git`), `node_modules`, `dist`/`build`/`out`, videos, and anything listed in `<folder>/.arclineignore`. The first
render of a folder prints every file and asks before uploading (`--yes` skips the question). Nothing is uploaded
from outside that folder.

## Updates

At most once a day (never when `CI` is set or `ARCLINE_NO_UPDATE=1`) the CLI reads `latest.json`; when it names a
newer version, the CLI downloads it from the GitHub release and replaces itself only if the sha256 matches.
`arcline update` does it now. There is no other way new code arrives.

## Check it yourself

```sh
arcline verify    # sha256 of the installed file vs its GitHub release and arcline.video's manifest
```

Or by hand, without installing anything:

```sh
curl -fsSL https://arcline.video/cli/latest.json
curl -fsSL "$(curl -fsSL https://arcline.video/cli/latest.json | node -p 'JSON.parse(require("fs").readFileSync(0)).url')" | shasum -a 256
# the two sha256 values must be equal; then read the file itself
```

## Trust model and limits

Be precise about what you are trusting:

- **arcline.video and the `lizard-build/arcline-cli` GitHub releases together.** An attacker would need to change
  both to ship code to you. Releases are not code-signed beyond that; there is no reproducible-build attestation.
- **`curl | sh`** runs the installer without showing it. To read it first: download `install.sh`, read it, run
  `sh install.sh`. Or skip it: download the release file, check its sha256 as above, and run it with `node`.
- **Your rendered projects** are stored on Arcline (private to your account) and rendered on Arcline's machines.
- **Renders cost credits** for the machine time they use, failed ones included.

## Uninstall

```sh
rm -rf ~/.arcline
# and remove the "Arcline CLI" PATH line from ~/.zshrc, ~/.bashrc or ~/.profile
```

Revoke its key on arcline.video if you won't sign in again.

## Reporting a problem

Open an issue at https://github.com/lizard-build/arcline-cli/issues, or for anything sensitive write to the
maintainers through GitHub's private vulnerability reporting on that repository.

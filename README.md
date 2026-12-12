# Arcline CLI

Render videos made with code on [Arcline](https://arcline.video)'s cloud, from your terminal.

```sh
curl -fsSL https://arcline.video/install.sh | sh
arcline login                 # sign in with Google in the browser
arcline render my-video/      # prints a video link
```

**Is it safe to install?** [SECURITY.md](SECURITY.md) says exactly what the installer and the CLI do, what they
touch and how to check them (`arcline verify`). Also at https://arcline.video/cli/security.md.

Needs Node.js 18 or newer. One file, no dependencies: the installer puts it in `~/.arcline/bin/arcline`.

## Commands

| Command | What it does |
| --- | --- |
| `arcline login` | Opens arcline.video to sign in with Google and gives this computer its own key (`~/.arcline/config.json`). |
| `arcline render [path]` | Uploads a project folder and renders it in the cloud, with progress, then prints a video link. Add `--download` to save `<folder>.mp4` or `-o file.mp4` to choose the path. The path may be the folder or its `scene.mjs` / `video.json`; `--entry <file>` picks one. |
| `arcline billing` | Show your plan, credits and available trial. Add `--json` for scripts. |
| `arcline billing start` | Choose a plan or an eligible trial in Arcline settings. |
| `arcline billing manage` | Open settings to manage payment details or change plans. |
| `arcline credits` | Your balance. |
| `arcline logout` | Forgets the key on this computer. Keys can also be revoked on arcline.video. |
| `arcline verify` | Checks the installed file's sha256 against its GitHub release and arcline.video's manifest. |
| `arcline update` | Updates now. It also updates itself, checking at most once a day (`ARCLINE_NO_UPDATE=1` turns that off). |

A project is a folder with a 2D scene (`scene.mjs`) or a web-page or three.js film (`video.json` + its page).
`node_modules`, dot-files and rendered videos are not uploaded; list more in an `.arclineignore` in the folder
(`secrets.json`, `*.key`, `private/`, `data/**/*.csv`). The first render of a folder lists its files and asks before
uploading (`--yes` skips the question). Each folder keeps one Arcline project between renders
(`~/.arcline/projects.json`).

Anyone with the link can watch that video. Save it from the player later without rendering again. Scripts can capture the link from stdout. Progress goes to stderr.

Renders are paid in credits for the machine time they use, failed ones too.

## Environment

- `ARCLINE_KEY`: use this key instead of the one saved by `arcline login` (CI).
- `ARCLINE_URL`: another Arcline server (default `https://arcline.video`).
- `ARCLINE_HOME`: where config and the binary live (default `~/.arcline`).
- `ARCLINE_NO_UPDATE=1`: no automatic updates (also off when `CI` is set).

## Billing

After sign-in, Arcline offers to open plan options if you have no plan. Press Enter to skip.
Choose the trial explicitly in your browser. A paid subscription starts today.
If you already have a subscription, Arcline shows its status and balance.
In CI or without a terminal, billing commands print a link. They never start checkout.

## Release

1. Bump `VERSION` in `arcline.mjs`, commit, and publish a GitHub release `vX.Y.Z` with `arcline.mjs` attached.
2. Put its version, download URL and sha256 in `cli/latest.json` of `lizard-build/arcline-web` (served at
   https://arcline.video/cli/latest.json). Installs and auto-updates take a file only when its sha256 matches
   that manifest, so a release changed on GitHub alone is never installed.

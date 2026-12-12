# Arcline CLI

Render videos made with code on [Arcline](https://arcline.video)'s cloud, from your terminal.

```sh
curl -fsSL https://arcline.video/install.sh | sh
arcline login                 # sign in with Google in the browser
arcline render my-video/      # -> my-video.mp4
```

Needs Node.js 18 or newer. One file, no dependencies: the installer puts it in `~/.arcline/bin/arcline`.

## Commands

| Command | What it does |
| --- | --- |
| `arcline login` | Opens arcline.video to sign in with Google and gives this computer its own key (`~/.arcline/config.json`). |
| `arcline render [path]` | Uploads a project folder and renders it in the cloud, with progress, then saves the mp4 (`-o file.mp4`, default `<folder>.mp4`). The path may be the folder or its `scene.mjs` / `video.json`; `--entry <file>` picks one. |
| `arcline credits` | Your balance. |
| `arcline logout` | Forgets the key on this computer. Keys can also be revoked on arcline.video. |

A project is a folder with a 2D scene (`scene.mjs`) or a web-page or three.js film (`video.json` + its page).
`node_modules`, dot-files and rendered videos are not uploaded. Each folder keeps one Arcline project between
renders (`~/.arcline/projects.json`).

Renders are paid in credits for the machine time they use (1 credit = $0.01), failed ones too.

## Environment

- `ARCLINE_KEY`: use this key instead of the one saved by `arcline login` (CI).
- `ARCLINE_URL`: another Arcline server (default `https://arcline.video`).
- `ARCLINE_HOME`: where config and the binary live (default `~/.arcline`).

## Release

Publish a GitHub release with `arcline.mjs` attached; the installer always takes the latest release's file.

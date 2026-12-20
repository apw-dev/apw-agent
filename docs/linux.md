# Build and run on Linux (CachyOS / Arch)

Releases contain Windows files only. On Linux, build from source.

| Part | Status on Linux |
|---|---|
| `apw` (CLI), `apwd` (daemon) | Cross-compiles for linux/amd64; not yet tested on a CachyOS machine |
| `restricted` sandbox mode | Implemented with `bubblewrap` |
| Desktop app | Experimental: not yet built or tested on Linux |
| In-app update install | Not supported; pull and rebuild instead |

## 1. Install packages

Go 1.27 or newer is required (`go version`).

```bash
sudo pacman -S --needed git go base-devel bubblewrap
```

The desktop app also needs GTK 3 and WebKitGTK 4.1:

```bash
sudo pacman -S --needed gtk3 webkit2gtk-4.1
```

## 2. Build the CLI and daemon

```bash
git clone https://github.com/apw-dev/apw-agent.git
cd apw-agent
mkdir -p ~/.local/bin
go build -o ~/.local/bin/ ./cmd/apw ./cmd/apwd
```

Keep `apw` and `apwd` in the same folder and build them from the same commit.

If `~/.local/bin` is not on your `PATH`, add it. In fish (the CachyOS default shell):

```fish
fish_add_path ~/.local/bin
```

In bash or zsh, add this line to `~/.bashrc` or `~/.zshrc`:

```bash
export PATH="$HOME/.local/bin:$PATH"
```

Check the install:

```bash
apw version
```

## 3. Build the desktop app (experimental)

The web frontend is already built into the repository, so Node.js is not needed here.
From the repository root:

```bash
cd cmd/apw-desktop
go build -tags desktop,production,webkit2_41 -o ~/.local/bin/apw-desktop .
```

Start it with a project folder:

```bash
apw-desktop ~/path/to/project
```

`apw desktop` does not find this binary yet, because it looks only for the Windows
`.exe` names. Run `apw-desktop` directly.

## Update

From the repository root, pull, then repeat the build steps above:

```bash
git pull
```

Stop the running daemon first (`apw daemon stop`) so that the CLI and daemon versions match.

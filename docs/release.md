# Portable Windows release & NSIS installer

Build the portable executables (`apw.exe`, `apwd.exe`, and `APW.exe`) from the same saved source:

```powershell
npm --prefix internal/desktop/web ci
npm --prefix internal/desktop/web run build
python scripts/package_release.py --version 0.1.0-rc.14
```

The output is a new directory and ZIP under `.apw/releases`, a SHA-256 checksum, a file manifest, and matching version/revision/time/source fingerprints embedded in the executables. The builder refuses an existing output directory or source changes during compilation. `--install` additionally installs the matching CLI/daemon pair through Go. On Windows, `scripts/package_release.py` embeds the application icon, version metadata, and manifest into `apw-desktop.exe` using a pinned `github.com/tc-hib/go-winres` module via `go run` (needs network access the first time to fetch the module). A checksum detects changed bytes; this package is not code-signed (unsigned Windows builds trigger a SmartScreen warning).

## Native Desktop (`APW.exe`) and NSIS installer

`APW.exe` is the native Windows Desktop shell built with Wails v2 (`cmd/apw-desktop`). It hosts the workspace's `internal/desktop` server in-process via the Wails AssetServer (no localhost port opened) and embeds the compiled React + TypeScript + Vite frontend (`internal/desktop/web/dist`).

To build the NSIS installer (`APW-Setup-<version>.exe`) with Start Menu shortcut, uninstaller, and optional PATH registration for local testing (needs the Wails CLI and NSIS):

```powershell
cd cmd/apw-desktop
wails build -s -clean -skipbindings
go -C ../.. build -mod=readonly -trimpath -o cmd/apw-desktop/build/bin/cli/apw.exe ./cmd/apw
go -C ../.. build -mod=readonly -trimpath -o cmd/apw-desktop/build/bin/apwd.exe ./cmd/apwd
Copy-Item ../../apw.example.json build/bin/apw.example.json -Force
makensis /DINFO_PRODUCTVERSION="0.1.0" build/windows/installer/project.nsi
```

Do not publish an installer built this way. For a published release, follow the [Maintainer release checklist](#maintainer-release-checklist) below: the installer must pack the binaries from the `scripts/package_release.py` output (not a separate `wails build`) so the installer and the ZIP ship identical bytes.

On a machine without an `apw.json` (and without `ANTHROPIC_API_KEY`), both roles start on the built-in placeholder `apw-builtin`, which cannot plan or edit code. When a workspace opens in `APW.exe` or `apw desktop` while a role still uses it, APW adds the models of connected accounts (AGY, Claude Code, Codex/OpenAI, Ollama) to that workspace's `apw.json`, as `/model` does in the shell; it does not choose the roles. Until the architect and reflex roles name a real model (Settings, `Ctrl+,`), tasks and plans are refused with a message that lists the models found or what to connect. A folder that APW.exe opens for the first time is created untrusted, even when the workspace it copies settings from is trusted: review, preview and unverified work run, but execute and verify (which run the project's install, build and test commands) wait until the user trusts the folder in the workspace popover or with `apw trust`. A workspace that is already trusted keeps its trust. Prerequisites on the target machine: Git, at least one signed-in model account or `ANTHROPIC_API_KEY` or a running Ollama, and the project's own toolchain for verification.

Extract or install `APW.exe`, `apw.exe`, and `apwd.exe` into the same folder. Add that folder to PATH or call `apw.exe` / `APW.exe` by its absolute path. The CLI and Desktop prefer their sibling `apwd.exe` over another version on PATH, and `apw desktop` on Windows automatically launches a sibling `APW.exe` when present (falling back to Edge `--app` only when `APW.exe` is absent or `--port`/`--no-open` is passed). Check the pair with `apw version --json` and `apwd --version`.

Before upgrading, inspect current tasks and stop the daemon for each active workspace with `apw daemon --config <path> stop`. When upgrading with the Windows NSIS installer (`APW-Setup-<version>.exe`), Setup checks for running `APW.exe`, `apwd.exe`, `bin\apw.exe`, and `bin\apwd.exe` processes from the target install folder and prompts to close them (or closes them automatically in `/S` silent mode) before replacing files; APW processes running from other folders are not touched. Keep the existing binaries as a rollback copy and close interactive CLI and `APW.exe` sessions. Replace all binaries together. Preserve the workspace's `apw.json`, `.apw`, `.git` and `.worktrees` directories. Start the replacement CLI or Desktop and inspect tasks before explicitly resuming interrupted work. The CLI rejects a running packaged daemon with a different source fingerprint.

Do not replace an existing configuration with `apw.example.json`. It is a template for a new workspace. This release supports Go verification; a Git worktree does not sandbox malicious build/test code. Trust a repository before allowing its code to execute.

Legacy worktree recovery exports evidence and preserves the old checkout. It does not silently transplant an old snapshot into the current workspace. Review the exported changes before preparing a new verified task.

Release acceptance is recorded in `docs/acceptance.md` in the repository and `ACCEPTANCE.md` in the ZIP. Unconfigured API credentials or chat channels are not claimed as tested. The portable installation check runs on the current Windows host from a fresh extracted folder, keeping the original PATH to test sibling daemon preference; it is not a clean Windows VM certification. A dirty-tree build records its base Git revision and a separate fingerprint of the saved Go sources, rather than claiming to represent a clean commit.

## Maintainer release checklist

Pushing a `v*` tag runs the [Release workflow](../.github/workflows/release.yml), the only supported way to build published files. It builds the portable package with `scripts/package_release.py`, packs the installer from those same binaries, checks them against `manifest.json`, and attaches four files to the GitHub release: the installer, the ZIP, and a `.sha256` for each.

Do not attach locally built files. The workflow uploads with `--clobber`, so it replaces files of the same name and the checksums in your release notes stop matching.

The commands below use these variables:

```powershell
$Repo = "apw-dev/apw-agent"
$Version = "0.1.8"   # replace with the target version, without "v"
$NotesPath = ".apw\releases\release-notes-v$Version.md"
```

1. **Check the preconditions:**
   - You are on `master`, synced with `origin/master`, with a clean `git status`.
   - CI is green for the commit you are about to tag.
   - The tag `vX` does not exist yet, locally or on GitHub.
   - The active `gh` account has write access to the repository.

   ```powershell
   git switch master
   git pull --ff-only origin master
   git status --porcelain                          # must be empty
   git ls-remote --tags origin "v$Version"         # must be empty
   gh run list -R $Repo --workflow ci.yml --commit (git rev-parse HEAD)
   gh repo view $Repo --json viewerPermission      # WRITE, MAINTAIN or ADMIN
   ```

2. **Rehearse the build (recommended when the workflow or the packaging changed):**
   A manual run builds everything but skips the upload, so it publishes nothing.

   ```powershell
   gh workflow run release.yml -R $Repo --ref master -f version=$Version
   ```

3. **Write the release notes to `$NotesPath`:**
   Use the previous release as the template: **Highlights**, **Changes since** the previous version, **Upgrade notes**, **Downloads**, and **Known limitations** (including that the unsigned build triggers SmartScreen). The checksums do not exist yet, so for now let **Downloads** say that the files are being built.

4. **Push the tag and create a pre-release:**
   Create the release right after pushing the tag: the workflow uploads to an existing release and fails if there is none. Keep it a pre-release until the files are verified, because the in-app updater ignores pre-releases.

   ```powershell
   git tag "v$Version"
   git push origin "v$Version"
   gh release create "v$Version" -R $Repo --prerelease --verify-tag --title "APW $Version" --notes-file $NotesPath
   ```

5. **Wait for the workflow to succeed:**

   ```powershell
   gh run list -R $Repo --workflow release.yml --branch "v$Version" --limit 1
   gh run watch <run-id> -R $Repo --exit-status
   ```

6. **Verify the published files:**
   Download them from the release instead of trusting the build log. Every checksum must match, `working_tree_dirty` must be `False`, and the version and revision must be those of the tag.

   ```powershell
   $dl = Join-Path $env:TEMP "apw-release-$Version"
   New-Item -ItemType Directory -Path $dl -ErrorAction Stop | Out-Null
   gh release download "v$Version" -R $Repo -D $dl
   (Get-ChildItem $dl -File).Count                 # must be 4
   foreach ($sum in Get-ChildItem $dl -Filter *.sha256) {
     $hash, $name = (Get-Content $sum.FullName -Raw).Trim() -split '\s+', 2
     $actual = (Get-FileHash (Join-Path $dl $name) -Algorithm SHA256).Hash
     if ($actual -ne $hash) { throw "Checksum mismatch: $name" }
     "$name  $hash"
   }
   Expand-Archive (Get-ChildItem $dl -Filter *.zip).FullName (Join-Path $dl "zip")
   $manifest = Get-Content (Join-Path $dl "zip\manifest.json") -Raw | ConvertFrom-Json
   "dirty=$($manifest.working_tree_dirty) version=$($manifest.build.version) revision=$($manifest.build.revision)"
   git rev-parse "v$Version"                       # must equal the revision above
   & (Join-Path $dl "zip\apwd.exe") --version
   ```

   Optionally install `APW-Setup-X.exe` and open Settings (`Ctrl+,`): the version badge shows `vX`.

7. **Publish:**
   Put the file names and SHA-256 values from step 6 into **Downloads**. For a stable version, mark the release as latest; the in-app updater then offers it. For a `-beta` or `-rc` version, update only the notes and leave it a pre-release.

   ```powershell
   # Stable version
   gh release edit "v$Version" -R $Repo --notes-file $NotesPath --prerelease=false --latest
   # Beta or release candidate
   gh release edit "v$Version" -R $Repo --notes-file $NotesPath
   ```

**If the workflow fails:** leave the release as a pre-release. For a temporary failure, such as a network error, run `gh run rerun <run-id> -R $Repo --failed`. If the code or the workflow needs a fix, merge it and release a new version.

**Never:**
- Move or reuse a pushed tag.
- Rerun the Release workflow for a version that is already published: the new build has a different timestamp, so it replaces the files and their checksums change.
- Publish a package built from a dirty tree, or an installer built separately from the ZIP. The workflow guards against both.

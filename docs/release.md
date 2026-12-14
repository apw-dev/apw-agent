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

To build the NSIS installer (`APW-Setup-<version>.exe`) with Start Menu shortcut, uninstaller, and optional PATH registration:

```powershell
cd cmd/apw-desktop
wails build -s -clean -skipbindings
go -C ../.. build -mod=readonly -trimpath -o cmd/apw-desktop/build/bin/cli/apw.exe ./cmd/apw
go -C ../.. build -mod=readonly -trimpath -o cmd/apw-desktop/build/bin/apwd.exe ./cmd/apwd
Copy-Item ../../apw.example.json build/bin/apw.example.json -Force
makensis /DINFO_PRODUCTVERSION="0.1.0" build/windows/installer/project.nsi
```

For a published release, follow the [Maintainer release checklist (GitHub pre-release)](#maintainer-release-checklist-github-pre-release) below: the installer must pack the binaries from the `scripts/package_release.py` output (not a separate `wails build`) so the installer and the ZIP ship identical bytes.

On a machine without an `apw.json` (and without `ANTHROPIC_API_KEY`), both roles start on the built-in placeholder `apw-builtin`, which cannot plan or edit code. When a workspace opens in `APW.exe` or `apw desktop` while a role still uses it, APW adds the models of connected accounts (AGY, Claude Code, Codex/OpenAI, Ollama) to that workspace's `apw.json`, as `/model` does in the shell; it does not choose the roles. Until the architect and reflex roles name a real model (Settings, `Ctrl+,`), tasks and plans are refused with a message that lists the models found or what to connect. A folder that APW.exe opens for the first time is created untrusted, even when the workspace it copies settings from is trusted: review, preview and unverified work run, but execute and verify (which run the project's install, build and test commands) wait until the user trusts the folder in the workspace popover or with `apw trust`. A workspace that is already trusted keeps its trust. Prerequisites on the target machine: Git, at least one signed-in model account or `ANTHROPIC_API_KEY` or a running Ollama, and the project's own toolchain for verification.

Extract or install `APW.exe`, `apw.exe`, and `apwd.exe` into the same folder. Add that folder to PATH or call `apw.exe` / `APW.exe` by its absolute path. The CLI and Desktop prefer their sibling `apwd.exe` over another version on PATH, and `apw desktop` on Windows automatically launches a sibling `APW.exe` when present (falling back to Edge `--app` only when `APW.exe` is absent or `--port`/`--no-open` is passed). Check the pair with `apw version --json` and `apwd --version`.

Before upgrading, inspect current tasks and stop the daemon for each active workspace with `apw daemon --config <path> stop`. When upgrading with the Windows NSIS installer (`APW-Setup-<version>.exe`), Setup checks for running `APW.exe`, `apwd.exe`, `bin\apw.exe`, and `bin\apwd.exe` processes from the target install folder and prompts to close them (or closes them automatically in `/S` silent mode) before replacing files; APW processes running from other folders are not touched. Keep the existing binaries as a rollback copy and close interactive CLI and `APW.exe` sessions. Replace all binaries together. Preserve the workspace's `apw.json`, `.apw`, `.git` and `.worktrees` directories. Start the replacement CLI or Desktop and inspect tasks before explicitly resuming interrupted work. The CLI rejects a running packaged daemon with a different source fingerprint.

Do not replace an existing configuration with `apw.example.json`. It is a template for a new workspace. This release supports Go verification; a Git worktree does not sandbox malicious build/test code. Trust a repository before allowing its code to execute.

Legacy worktree recovery exports evidence and preserves the old checkout. It does not silently transplant an old snapshot into the current workspace. Review the exported changes before preparing a new verified task.

Release acceptance is recorded in `docs/acceptance.md` in the repository and `ACCEPTANCE.md` in the ZIP. Unconfigured API credentials or chat channels are not claimed as tested. The portable installation check runs on the current Windows host from a fresh extracted folder, keeping the original PATH to test sibling daemon preference; it is not a clean Windows VM certification. A dirty-tree build records its base Git revision and a separate fingerprint of the saved Go sources, rather than claiming to represent a clean commit.

## Maintainer release checklist (GitHub pre-release)

0. **Preconditions:**
   - Be on `master` with a clean `git status`, synced with `origin/master`.
   - Pick the next version `X` (for example, `0.1.0-beta.6`); tag `vX` must not exist (`git tag -l vX`).
   - Required tools: Go, Node.js/`npm`, Python, `gh`, and NSIS at `C:\Program Files (x86)\NSIS\makensis.exe` (not on `PATH` by default).

   ```powershell
   $Version = "0.1.0-beta.6" # replace with target version X
   git checkout master
   git pull --ff-only origin master
   git status --porcelain      # must be empty
   git tag -l "v$Version"      # must be empty
   Test-Path "C:\Program Files (x86)\NSIS\makensis.exe"
   ```

1. **Rebuild the frontend and confirm tracked `internal/desktop/web/dist` is unchanged:**
   If `internal/desktop/web/dist` changes, commit it first. Packaging from a dirty tree records `"working_tree_dirty": true` in `manifest.json` — do not publish that.

   ```powershell
   npm --prefix internal/desktop/web ci
   npm --prefix internal/desktop/web run build
   git status --porcelain      # must be empty
   ```

2. **Run tests:**
   Run the Vitest frontend suite, the root Go module tests, and the `cmd/apw-desktop` tests (`cmd/apw-desktop` is a separate Go module).

   ```powershell
   npm --prefix internal/desktop/web test -- --run
   go test ./...
   go -C cmd/apw-desktop test ./...
   ```

3. **Package (`scripts/package_release.py`):**
   Output goes to `.apw/releases/apw-X-windows-amd64-<fingerprint>/` plus `.zip` and `.zip.sha256`. The script refuses an existing output folder; if a bad build exists, rename it (for example, prefix `dirty-`) rather than deleting evidence. Confirm `manifest.json` inside the output folder shows `"working_tree_dirty": false` and `"revision"` matches `HEAD` (starting with `git rev-parse --short HEAD`).

   ```powershell
   $pkg = python scripts/package_release.py --version $Version | ConvertFrom-Json
   $pkgDir = $pkg.directory
   $zipPath = $pkg.archive
   $zipShaPath = "$zipPath.sha256"
   Get-Content (Join-Path $pkgDir "manifest.json")
   git rev-parse --short HEAD
   ```

4. **Stage installer inputs into `cmd/apw-desktop/build/bin`:**
   `cmd/apw-desktop/build/bin` is gitignored and may be wiped by other builds, so recreate `cli\` if missing. Copy all four files from the `package_release.py` output folder:
   - `apw-desktop.exe` → `cmd/apw-desktop/build/bin/APW.exe`
   - `apwd.exe` → `cmd/apw-desktop/build/bin/apwd.exe`
   - `apw.exe` → `cmd/apw-desktop/build/bin/cli/apw.exe`
   - `apw.example.json` → `cmd/apw-desktop/build/bin/apw.example.json`

   ```powershell
   $binDir = "cmd\apw-desktop\build\bin"
   New-Item -ItemType Directory -Force -Path (Join-Path $binDir "cli") | Out-Null
   Copy-Item -Force (Join-Path $pkgDir "apw-desktop.exe")  (Join-Path $binDir "APW.exe")
   Copy-Item -Force (Join-Path $pkgDir "apwd.exe")         (Join-Path $binDir "apwd.exe")
   Copy-Item -Force (Join-Path $pkgDir "apw.exe")          (Join-Path $binDir "cli\apw.exe")
   Copy-Item -Force (Join-Path $pkgDir "apw.example.json") (Join-Path $binDir "apw.example.json")
   ```

5. **Build the installer from `cmd/apw-desktop`:**
   Run NSIS, copy `APW-Setup-X.exe` to `.apw/releases/`, and write `APW-Setup-X.exe.sha256` containing `<sha256-lowercase>  APW-Setup-X.exe`. Note: from Git Bash, write the switch as `//DINFO_PRODUCTVERSION=X` due to MSYS path conversion.

   ```powershell
   Push-Location cmd\apw-desktop
   & "C:\Program Files (x86)\NSIS\makensis.exe" "/DINFO_PRODUCTVERSION=$Version" build\windows\installer\project.nsi
   if ($LASTEXITCODE -ne 0) { Pop-Location; throw "makensis failed ($LASTEXITCODE)" }
   Pop-Location
   $installerName = "APW-Setup-$Version.exe"
   $installerPath = Join-Path ".apw\releases" $installerName
   Copy-Item -Force (Join-Path "cmd\apw-desktop\build\bin" $installerName) $installerPath
   $installerShaPath = "$installerPath.sha256"
   "$((Get-FileHash $installerPath -Algorithm SHA256).Hash.ToLower())  $installerName" | Set-Content -Encoding ascii $installerShaPath
   ```

6. **Verify before publishing:**
   Confirm `Get-FileHash` for `cmd/apw-desktop/build/bin/APW.exe` and `cmd/apw-desktop/build/bin/cli/apw.exe` equals the corresponding files in the ZIP folder (`apw-desktop.exe` and `apw.exe`), and confirm `apwd.exe --version` reports `X` and the `HEAD` revision. Optionally install `APW-Setup-X.exe` and open Settings (`Ctrl+,`) — the version badge shows `vX`.

   ```powershell
   Get-FileHash "cmd\apw-desktop\build\bin\APW.exe", (Join-Path $pkgDir "apw-desktop.exe")
   Get-FileHash "cmd\apw-desktop\build\bin\cli\apw.exe", (Join-Path $pkgDir "apw.exe")
   Get-FileHash "cmd\apw-desktop\build\bin\apwd.exe", (Join-Path $pkgDir "apwd.exe")
   & (Join-Path $pkgDir "apwd.exe") --version
   ```

7. **Tag and push:**
   If the machine has several `gh` accounts, switch to the account with push rights first (`gh auth switch -u <account>`) and switch back after publishing.

   ```powershell
   gh auth status
   gh auth switch -u <account>   # only if switching among multiple gh accounts
   git tag "v$Version"
   git push origin master
   git push origin "v$Version"
   ```

8. **Publish:**
   Write release notes to a file (for example, `.apw\releases\release-notes-vX.md`) with sections **Highlights**, **Changes since previous beta**, **Assets** (with SHA-256 checksums), and **Known issues** (noting that the unsigned Windows build triggers SmartScreen). Then create the GitHub pre-release and confirm 4 assets are attached:

   ```powershell
   $notesPath = ".apw\releases\release-notes-v$Version.md"
   # Write release notes to $notesPath (Highlights, Changes since previous beta, Assets with SHA-256, Known issues)
   # Use --prerelease for -beta/-rc versions; for a stable version (e.g. 0.1.0) use --latest instead.
   gh release create "v$Version" -R apw-dev/apw-agent --prerelease --verify-tag `
     --title "APW $Version" --notes-file $notesPath `
     $installerPath $installerShaPath $zipPath $zipShaPath
   gh release view "v$Version" -R apw-dev/apw-agent
   gh auth switch -u <previous-account>   # if you switched accounts in Step 7
   ```

9. **Never:**
   Do not overwrite a published tag, publish a dirty-tree build, or rebuild the installer with `wails build` for a release (binary bytes would differ from the ZIP).

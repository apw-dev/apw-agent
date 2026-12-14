# APW auto-update — design

Date: 2026-12-14
Status: draft for review

## Goal

APW tells the user when a newer stable release is out, and installs it in one click, using the GitHub Releases we already publish. It adds no new server, no telemetry, and no admin prompt.

## What exists today

- Releases are published to `apw-dev/apw-agent` on GitHub (see `docs/release.md`). Each stable release has four assets:
  - `APW-Setup-X.exe`
  - `APW-Setup-X.exe.sha256`
  - `apw-X-windows-amd64-<fp>.zip`
  - `apw-X-windows-amd64-<fp>.zip.sha256`
- The installer (`cmd/apw-desktop/build/windows/installer/project.nsi`) already:
  - is per-user (`RequestExecutionLevel user`, `$LOCALAPPDATA\Programs\APW`), so it needs no UAC;
  - supports `/S` (silent);
  - closes running `APW.exe`, `apwd.exe` and `apw.exe` from the install dir before copying (lines 38–59).
- The version comes from `internal/buildinfo` (`Version`, `Revision`), set by `scripts/package_release.py`. A plain `go build` leaves `Revision = "unrecorded"`.
- Settings already shows a version badge (`SettingsView.tsx`, `settings-version-badge`).
- The desktop shell (`cmd/apw-desktop`, Wails) exposes `App` methods to the web UI (`internal/desktop/web/src/lib/shell.ts`). Several APW windows can run as separate processes (`OpenNewWindow`).

## Non-goals

- Updating `apwd` or the CLI on their own. The installer replaces all three binaries together.
- Delta or background patching. APW always runs the full installer.
- Pre-release or beta channels. This can be added later as a setting.
- macOS or Linux. The code compiles there, but the feature is disabled.

## Phases

| Phase | Scope | Ships alone? |
|---|---|---|
| 1 | Check, notify, and open the release page | yes |
| 2 | Download, verify SHA-256, and silent install with relaunch | yes |
| 3 | Signature check (ed25519) on the installer | yes, needs release tooling change |

Phase 1 is useful on its own and carries no install risk. Phases 2 and 3 can be one agy job each.

## Phase 1 — check and notify

### Where it runs

The check runs in the desktop shell (`cmd/apw-desktop`), in a new package `internal/update`, which holds pure logic so it can be tested. It does not run in `apwd`:
- the shell is what the user sees and what must quit for the installer;
- `apwd` can run headless on servers, where the feature should not exist.

### Check

- Request: `GET https://api.github.com/repos/apw-dev/apw-agent/releases/latest`
  - Headers: `Accept: application/vnd.github+json`, `User-Agent: APW-Updater/<version>`.
  - Send `If-None-Match` with the cached ETag. A 304 does not count against the rate limit.
  - HTTP client: 15 s timeout, `http.ProxyFromEnvironment`, and no cookies or auth.
- `/releases/latest` already skips drafts and pre-releases. APW also ignores a response whose `prerelease` or `draft` is true.
- Parse `tag_name` (strip the leading `v`) and compare it with `buildinfo.Version` using semver. The repo has no semver library today, so add a small one in `internal/update` with tests.
  - Pre-release identifiers rank below the release, so `0.1.1-dev.1 < 0.1.1` and a dev build is offered the stable release.
  - A tag that does not parse means "no update" and is logged.
- An update is available when `latest > current` and the release has an asset named exactly `APW-Setup-<latest>.exe`.

### When it runs

- 30 s after the first window is ready, then every 12 h while APW is open.
- At most one check per 6 h across all APW processes, using the cache file below. The "Check now" button ignores this limit.
- It is disabled when any of these is true:
  - `buildinfo.Revision == "unrecorded"` (local dev build);
  - `runtime.GOOS != "windows"`;
  - the user turned it off.

### Cache and preferences

The file is `%APPDATA%\APW\update.json`, shared by all windows. Write it atomically (temp file and rename), the same way `desktop.json` is written:

```json
{
  "auto_check": true,
  "skipped_version": "",
  "last_checked_at": "2026-12-14T08:30:00Z",
  "etag": "\"abc\"",
  "latest": {
    "version": "0.1.2",
    "tag": "v0.1.2",
    "published_at": "...",
    "html_url": "https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2",
    "notes": "...markdown, truncated to 20 KB...",
    "installer": {"name": "APW-Setup-0.1.2.exe", "url": "...", "size": 41319824},
    "checksum":  {"name": "APW-Setup-0.1.2.exe.sha256", "url": "...", "size": 86}
  }
}
```

- `auto_check` defaults to true and is shown as a switch in Settings.
- `skipped_version` hides the banner for that version only. A newer version shows it again.
- Corrupt or missing file: use the defaults and do not crash.

### Shell API (Wails bindings on `App`)

```go
type UpdateState struct {
    Supported       bool   `json:"supported"`        // false on dev builds / non-Windows
    CurrentVersion  string `json:"current_version"`
    AutoCheck       bool   `json:"auto_check"`
    Checking        bool   `json:"checking"`
    LastCheckedAt   string `json:"last_checked_at,omitempty"`
    Available       bool   `json:"available"`        // latest > current and not skipped
    Latest          *ReleaseInfo `json:"latest,omitempty"`
    Error           string `json:"error,omitempty"`  // last check error, user-readable
    // Phase 2:
    Phase           string `json:"phase"`            // idle|downloading|verifying|ready|installing|failed
    DownloadedBytes int64  `json:"downloaded_bytes,omitempty"`
    TotalBytes      int64  `json:"total_bytes,omitempty"`
}

func (a *App) GetUpdateState() UpdateState
func (a *App) CheckForUpdate() UpdateState          // manual, ignores the 6 h limit
func (a *App) SetUpdateAutoCheck(on bool) error
func (a *App) SkipUpdateVersion(version string) error
func (a *App) OpenReleasePage() error               // BrowserOpenURL(latest.html_url) after host check
```

The shell emits the Wails event `apw:update` with an `UpdateState` whenever the state changes. The UI subscribes to it instead of polling.

### UI

- **Top bar banner** (shown only when `available`): "APW 0.1.2 is available" with three actions:
  - **What's new** opens a modal with the rendered release notes;
  - **Update** opens the release page in Phase 1 and installs in Phase 2;
  - **Skip this version**.
  The banner can be dismissed for the session. TH and EN strings follow the existing i18n.
- **Settings → About/version card**, next to `settings-version-badge`:
  - the current version and when it was last checked;
  - a **Check now** button and an "Automatically check for updates" switch;
  - the state: up to date, update available, error with a retry button, or not supported on dev builds.
- Release notes are untrusted markdown. Render them with the existing `MarkdownMessage.tsx`, which builds React nodes, uses no `dangerouslySetInnerHTML` and allows only http(s) links. Links open in the external browser.

### Errors

Errors (offline, rate-limited, 5xx, bad JSON) show as a quiet error line in Settings and never as a popup. Background checks retry on the next interval. Remote error bodies are never logged.

## Phase 2 — one-click install

### Download

1. Fetch the checksum asset, then the installer asset. Use the `browser_download_url` values from the API response.
2. **Host allowlist.** The URL and every redirect target must be `https` and on one of these hosts:
   - `github.com`
   - `objects.githubusercontent.com`
   - `release-assets.githubusercontent.com`
   - `api.github.com`

   Anything else aborts the download. Use a `CheckRedirect` hook and allow at most 5 redirects.
3. The file name must equal `APW-Setup-<version>.exe`. Size limits:
   - installer: max 300 MB, and it must match the asset `size`;
   - checksum: max 4 KB.
4. Save to `%LOCALAPPDATA%\APW\updates\<version>\APW-Setup-<version>.exe.part`. Stream it while computing SHA-256 and report progress through `apw:update`. When done, rename it to the final name.
5. Parse the checksum file as `<64 hex>  <filename>`. The filename must match, and the hash comparison is case-insensitive. On a mismatch, delete the file, set `phase=failed`, and show "Download was damaged, try again".
6. Keep only the newest downloaded version. Delete older folders under `updates\`.
7. Support cancel. Use a context, delete the `.part` file, and go back to `idle`.

### Install

1. When the user clicks **Install and restart**:
   - Check whether any task is running in any open window. Use the existing `running` flags from `GetShellState`, plus a quick `/api/status` on each workspace server the process owns.
   - If any task is running, show a confirm dialog: "N running tasks will stop and can be resumed later. Install now?"
2. Re-verify SHA-256 of the file on disk right before running it. This protects against changes after download.
3. Start the installer detached:
   ```
   APW-Setup-<v>.exe /S /RELAUNCH
   ```
   - Use the `DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP` flags so it is not a child of APW.
   - Use the install dir from `HKCU\Software\APW\APW\InstallDir`, or from `os.Executable()`. Do not pass `/D=`: the installer already reads the registry key.
4. Call `runtime.Quit` on this window. Other APW windows are closed by the installer's existing close and kill logic.
5. If `Start` fails, set `phase=failed` with the error and keep APW running.

### Installer change (`project.nsi`)

- Add a `/RELAUNCH` flag, parsed with `${GetParameters}` and `${GetOptions}` (FileFunc.nsh).
- When the flag is set and the install succeeded, run `Exec '"$INSTDIR\${PRODUCT_EXECUTABLE}"'` at the end of the install section. This works in silent mode too, because the Finish page does not show under `/S`.
- No other behaviour changes. A manual install without `/RELAUNCH` behaves exactly as today.

### After restart

- On startup, if `update.json` has `latest.version == buildinfo.Version`:
  - clear the downloaded folder;
  - show a one-time toast: "Updated to 0.1.2".
- If the version did not change (the install failed or was cancelled), leave the file in place. The banner still shows, so the user can retry.

## Phase 3 — signed installers (ed25519)

The SHA-256 file comes from the same release as the installer. It catches broken downloads, but it does not stop someone who can change the release. Phase 3 closes that gap without buying a code-signing certificate.

- **Release tooling:** a new `scripts/sign_release.py` writes `APW-Setup-X.exe.sig`.
  - The file is base64 ed25519 over the raw SHA-256 of the installer.
  - The private key is read from a path given by `--key`. It is never stored in the repo, and is kept offline or in a password manager.
  - `docs/release.md` adds the step, and the release now has 5 assets.
- **App:** the public key is a constant in `internal/update/pubkey.go`. Phase 2 adds this step: download `.sig` with the same host allowlist and a 1 KB limit, and verify it with `crypto/ed25519`.
  - If it is missing or invalid, **do not install**. Show "Update could not be verified" with a button that opens the release page.
- Key rotation: the app accepts a list of public keys, so a new key can ship one release before the old key is retired.
- Releases before Phase 3 have no `.sig`. Once Phase 3 ships, the app requires `.sig` only for versions **greater than** the one that introduced it. This avoids blocking the first update.

This phase does not remove the SmartScreen warning. Only an Authenticode certificate does, which is a separate decision.

## Security rules (all phases)

- Only `GET` requests to GitHub. No user data, IDs, workspace names or tokens are sent. The `User-Agent` carries only the APW version.
- Use the hard-coded repo `apw-dev/apw-agent`. It cannot be changed through config, except for the test override below.
- **Test override:** `APW_UPDATE_API_BASE` is honoured only when its host is `127.0.0.1`, `localhost` or `[::1]`. In that mode the download allowlist also accepts the same loopback host. Any other value is ignored, with a log line.
- Never run any file that failed a check. Never run a file from outside `%LOCALAPPDATA%\APW\updates\`.
- Never downgrade. Install only when `latest > current`.
- Release notes and asset names are untrusted data. Render them safely and never use them in a shell command line. The installer path is built by APW from the version it parsed.

## Tests

**Go (`internal/update`, using httptest servers):**
- Semver:
  - ordering, including `-dev.N`, `-beta.N` and `-rc.N`;
  - invalid tags;
  - the `v` prefix.
- Check:
  - when an update is available;
  - when APW is already up to date or newer;
  - pre-release or draft responses ignored;
  - a missing installer asset;
  - 304 with an ETag;
  - 403 rate limit;
  - a timeout.
- Throttle: the 6 h limit across calls, bypassed by the manual check.
- Cache:
  - corrupt or missing file;
  - atomic write;
  - `skipped_version` hides that version only.
- Disabled cases: `Revision == "unrecorded"` and non-Windows.
- Download:
  - redirect to a disallowed host is rejected;
  - an http (non-https) URL is rejected;
  - a wrong size or a size over the cap;
  - checksum mismatch, which deletes the file;
  - wrong filename in the checksum file;
  - cancel, which deletes `.part`;
  - progress events.
- Install: the runner is injected. Test that:
  - the arguments are exactly `/S /RELAUNCH`;
  - SHA-256 is re-checked before start;
  - a path outside `updates\` is refused.
- Phase 3: valid signature, wrong key, missing `.sig` (required vs not required by version), and key list rotation.
- The test override is honoured only for loopback hosts.

**Shell (`cmd/apw-desktop`):** the bindings return the right state and emit the event, with a fake updater.

**Vitest:**
- the banner shows and hides, including skip and dismiss;
- the Settings card in every state;
- the progress bar;
- the running-tasks confirm dialog;
- release notes rendered without raw HTML.

**Manual (before the release that ships Phase 2):**
1. Install the previous release, then run a fake feed on `127.0.0.1` with `APW_UPDATE_API_BASE` serving a test installer. Check: banner, download, install, relaunch and the "Updated to" toast.
2. Repeat with two windows open and a running task.
3. Tamper with the checksum or file. Check that nothing runs.
4. Unplug the network. Check that the error is quiet.

## Open questions

1. Is a 12 h background interval and a 6 h minimum gap acceptable, or should APW check only at startup?
2. Should Phase 3 ship together with Phase 2, so APW never installs anything unsigned, or after it?
3. Should the banner sit in the top bar, or only as a dot on the Settings icon?

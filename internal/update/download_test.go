package update

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func makeTestRelease(baseURL, version string, installerSize int64) ReleaseInfo {
	name := "APW-Setup-" + version + ".exe"
	return ReleaseInfo{
		Version: version,
		Tag:     "v" + version,
		HTMLURL: baseURL + "/releases/tag/v" + version,
		Installer: AssetInfo{
			Name: name,
			URL:  baseURL + "/assets/" + name,
			Size: installerSize,
		},
		Checksum: &AssetInfo{
			Name: name + ".sha256",
			URL:  baseURL + "/assets/" + name + ".sha256",
			Size: int64(64 + 2 + len(name) + 1),
		},
	}
}

func TestDownloadSuccessProgressCleanupAndCaseInsensitiveChecksum(t *testing.T) {
	payload := []byte(strings.Repeat("APW-INSTALLER-PAYLOAD-", 1024))
	sumUpper := strings.ToUpper(sha256Hex(payload))
	installerName := "APW-Setup-0.1.2.exe"

	var orderMu sync.Mutex
	var reqOrder []string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		orderMu.Lock()
		reqOrder = append(reqOrder, r.URL.Path)
		orderMu.Unlock()

		switch r.URL.Path {
		case "/assets/" + installerName + ".sha256":
			_, _ = fmt.Fprintf(w, "%s  %s\n", sumUpper, installerName)
		case "/assets/" + installerName:
			w.Header().Set("Content-Length", fmt.Sprintf("%d", len(payload)))
			_, _ = w.Write(payload)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	t.Setenv("APW_UPDATE_API_BASE", srv.URL)

	updatesDir := t.TempDir()
	oldDir := filepath.Join(updatesDir, "0.1.1")
	if err := os.MkdirAll(oldDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(oldDir, "APW-Setup-0.1.1.exe"), []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}

	var progressCalls []int64
	var lastTotal int64
	rel := makeTestRelease(srv.URL, "0.1.2", int64(len(payload)))
	gotPath, err := Download(context.Background(), srv.Client(), rel, updatesDir, func(done, total int64) {
		progressCalls = append(progressCalls, done)
		lastTotal = total
	})
	if err != nil {
		t.Fatalf("Download: %v", err)
	}

	wantPath := filepath.Join(updatesDir, "0.1.2", installerName)
	if gotPath != wantPath {
		t.Fatalf("got path %q, want %q", gotPath, wantPath)
	}
	gotBytes, err := os.ReadFile(gotPath)
	if err != nil {
		t.Fatalf("ReadFile(%q): %v", gotPath, err)
	}
	if string(gotBytes) != string(payload) {
		t.Fatal("downloaded installer contents mismatch")
	}
	if _, err := os.Stat(gotPath + ".part"); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected .part to be removed, stat err = %v", err)
	}
	if _, err := os.Stat(oldDir); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected old version dir %q to be deleted, stat err = %v", oldDir, err)
	}

	orderMu.Lock()
	if len(reqOrder) != 2 || reqOrder[0] != "/assets/"+installerName+".sha256" || reqOrder[1] != "/assets/"+installerName {
		orderMu.Unlock()
		t.Fatalf("unexpected request order: %v", reqOrder)
	}
	orderMu.Unlock()

	if len(progressCalls) == 0 || progressCalls[len(progressCalls)-1] != int64(len(payload)) || lastTotal != int64(len(payload)) {
		t.Fatalf("unexpected progress events: calls=%v lastTotal=%d wantTotal=%d", progressCalls, lastTotal, len(payload))
	}
}

func TestDownloadHostAllowlistAndRedirects(t *testing.T) {
	payload := []byte("installer-bytes")
	sumHex := sha256Hex(payload)
	installerName := "APW-Setup-0.1.2.exe"

	t.Run("rejects http URL without loopback override", func(t *testing.T) {
		t.Setenv("APW_UPDATE_API_BASE", "")
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			t.Fatal("server must not be contacted for disallowed http URL")
		}))
		defer srv.Close()

		rel := makeTestRelease(srv.URL, "0.1.2", int64(len(payload)))
		_, dlErr := Download(context.Background(), srv.Client(), rel, t.TempDir(), nil)
		if dlErr == nil {
			t.Fatal("expected http URL to be rejected without loopback override")
		}
		if got := ErrorCodeOf(dlErr, ""); got != ErrCodeDownloadBlockedHost {
			t.Fatalf("expected error code %q, got %q (err=%v)", ErrCodeDownloadBlockedHost, got, dlErr)
		}
	})

	t.Run("rejects non-loopback override and http github URL", func(t *testing.T) {
		t.Setenv("APW_UPDATE_API_BASE", "https://evil.example.com")
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			t.Fatal("server must not be contacted when override is rejected")
		}))
		defer srv.Close()

		rel := makeTestRelease(srv.URL, "0.1.2", int64(len(payload)))
		if _, err := Download(context.Background(), srv.Client(), rel, t.TempDir(), nil); err == nil {
			t.Fatal("expected http loopback URL to be rejected when override is non-loopback")
		}

		// Even with valid loopback override, http://github.com must be rejected.
		t.Setenv("APW_UPDATE_API_BASE", srv.URL)
		relGH := makeTestRelease("http://github.com", "0.1.2", int64(len(payload)))
		if _, err := Download(context.Background(), srv.Client(), relGH, t.TempDir(), nil); err == nil {
			t.Fatal("expected http://github.com to be rejected")
		}
	})

	t.Run("rejects redirect to disallowed host", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/assets/" + installerName + ".sha256":
				_, _ = fmt.Fprintf(w, "%s  %s\n", sumHex, installerName)
			case "/assets/" + installerName:
				http.Redirect(w, r, "https://evil.example.com/malware.exe", http.StatusFound)
			}
		}))
		defer srv.Close()
		t.Setenv("APW_UPDATE_API_BASE", srv.URL)

		dir := t.TempDir()
		rel := makeTestRelease(srv.URL, "0.1.2", int64(len(payload)))
		_, dlErr := Download(context.Background(), srv.Client(), rel, dir, nil)
		if dlErr == nil {
			t.Fatal("expected redirect to disallowed host to fail")
		}
		if got := ErrorCodeOf(dlErr, ""); got != ErrCodeDownloadBlockedHost {
			t.Fatalf("expected error code %q, got %q (err=%v)", ErrCodeDownloadBlockedHost, got, dlErr)
		}
		if _, err := os.Stat(filepath.Join(dir, "0.1.2", installerName+".part")); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("expected no .part left after redirect failure, got %v", err)
		}
	})

	t.Run("allows up to 5 redirects and rejects 6th redirect", func(t *testing.T) {
		var redirectLimit int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch {
			case r.URL.Path == "/assets/"+installerName+".sha256":
				_, _ = fmt.Fprintf(w, "%s  %s\n", sumHex, installerName)
			case r.URL.Path == "/assets/"+installerName:
				http.Redirect(w, r, "/hop/1", http.StatusFound)
			case strings.HasPrefix(r.URL.Path, "/hop/"):
				var step int
				_, _ = fmt.Sscanf(r.URL.Path, "/hop/%d", &step)
				if step < int(atomic.LoadInt32(&redirectLimit)) {
					http.Redirect(w, r, fmt.Sprintf("/hop/%d", step+1), http.StatusFound)
					return
				}
				w.Header().Set("Content-Length", fmt.Sprintf("%d", len(payload)))
				_, _ = w.Write(payload)
			}
		}))
		defer srv.Close()
		t.Setenv("APW_UPDATE_API_BASE", srv.URL)

		// 5 redirects total (/assets -> /hop/1 -> /hop/2 -> /hop/3 -> /hop/4 -> /hop/5) succeeds.
		atomic.StoreInt32(&redirectLimit, 5)
		rel := makeTestRelease(srv.URL, "0.1.2", int64(len(payload)))
		if _, err := Download(context.Background(), srv.Client(), rel, t.TempDir(), nil); err != nil {
			t.Fatalf("expected 5 redirects to succeed, got: %v", err)
		}

		// 6 redirects total (/assets -> /hop/1 -> ... -> /hop/6) fails.
		atomic.StoreInt32(&redirectLimit, 6)
		if _, err := Download(context.Background(), srv.Client(), rel, t.TempDir(), nil); err == nil {
			t.Fatal("expected 6th redirect to fail")
		}
	})
}

func TestDownloadValidationErrorsAndChecksumFailures(t *testing.T) {
	payload := []byte("valid-installer-payload")
	sumHex := sha256Hex(payload)
	installerName := "APW-Setup-0.1.2.exe"

	t.Run("missing checksum asset fails", func(t *testing.T) {
		rel := ReleaseInfo{
			Version: "0.1.2",
			Installer: AssetInfo{
				Name: installerName,
				URL:  "https://github.com/apw-dev/apw-agent/releases/download/v0.1.2/" + installerName,
				Size: int64(len(payload)),
			},
			Checksum: nil,
		}
		if _, err := Download(context.Background(), nil, rel, t.TempDir(), nil); err == nil {
			t.Fatal("expected error when Checksum is nil")
		}
	})

	t.Run("rejects wrong asset name or invalid version", func(t *testing.T) {
		rel := makeTestRelease("https://github.com", "0.1.2", int64(len(payload)))
		rel.Installer.Name = "../evil.exe"
		if _, err := Download(context.Background(), nil, rel, t.TempDir(), nil); err == nil {
			t.Fatal("expected error for mismatched installer asset name")
		}

		relBadVer := makeTestRelease("https://github.com", "../0.1.2", int64(len(payload)))
		if _, err := Download(context.Background(), nil, relBadVer, t.TempDir(), nil); err == nil {
			t.Fatal("expected error for invalid semver version")
		}
	})

	t.Run("rejects size over 300 MB cap or 4 KB checksum cap", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if strings.HasSuffix(r.URL.Path, ".sha256") {
				_, _ = w.Write([]byte(strings.Repeat("a", MaxChecksumBytes+10)))
			}
		}))
		defer srv.Close()
		t.Setenv("APW_UPDATE_API_BASE", srv.URL)

		relHuge := makeTestRelease(srv.URL, "0.1.2", MaxInstallerBytes+1)
		if _, err := Download(context.Background(), srv.Client(), relHuge, t.TempDir(), nil); err == nil {
			t.Fatal("expected error when installer size exceeds 300 MB cap")
		}

		relBigSum := makeTestRelease(srv.URL, "0.1.2", int64(len(payload)))
		if _, err := Download(context.Background(), srv.Client(), relBigSum, t.TempDir(), nil); err == nil {
			t.Fatal("expected error when checksum response exceeds 4 KB cap")
		}
	})

	t.Run("rejects downloaded size mismatch", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/assets/" + installerName + ".sha256":
				_, _ = fmt.Fprintf(w, "%s  %s\n", sumHex, installerName)
			case "/assets/" + installerName:
				_, _ = w.Write(payload[:len(payload)-3])
			}
		}))
		defer srv.Close()
		t.Setenv("APW_UPDATE_API_BASE", srv.URL)

		dir := t.TempDir()
		rel := makeTestRelease(srv.URL, "0.1.2", int64(len(payload)))
		_, dlErr := Download(context.Background(), srv.Client(), rel, dir, nil)
		if dlErr == nil {
			t.Fatal("expected error on size mismatch")
		}
		if got := ErrorCodeOf(dlErr, ""); got != ErrCodeDownloadDamaged {
			t.Fatalf("expected error code %q, got %q (err=%v)", ErrCodeDownloadDamaged, got, dlErr)
		}
		if _, err := os.Stat(filepath.Join(dir, "0.1.2", installerName+".part")); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("expected .part to be deleted on size mismatch, stat err = %v", err)
		}
	})

	t.Run("checksum mismatch deletes part and reports damaged download", func(t *testing.T) {
		wrongSum := strings.Repeat("0", 64)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/assets/" + installerName + ".sha256":
				_, _ = fmt.Fprintf(w, "%s  %s\n", wrongSum, installerName)
			case "/assets/" + installerName:
				w.Header().Set("Content-Length", fmt.Sprintf("%d", len(payload)))
				_, _ = w.Write(payload)
			}
		}))
		defer srv.Close()
		t.Setenv("APW_UPDATE_API_BASE", srv.URL)

		dir := t.TempDir()
		rel := makeTestRelease(srv.URL, "0.1.2", int64(len(payload)))
		_, err := Download(context.Background(), srv.Client(), rel, dir, nil)
		if err == nil {
			t.Fatal("expected checksum mismatch error")
		}
		if got := ErrorCodeOf(err, ""); got != ErrCodeDownloadDamaged {
			t.Fatalf("expected error code %q, got %q (err=%v)", ErrCodeDownloadDamaged, got, err)
		}
		if !strings.Contains(strings.ToLower(err.Error()), "damaged") {
			t.Fatalf("expected error to mention download was damaged, got %q", err.Error())
		}
		if _, statErr := os.Stat(filepath.Join(dir, "0.1.2", installerName+".part")); !errors.Is(statErr, os.ErrNotExist) {
			t.Fatalf("expected .part deleted on checksum mismatch, stat err = %v", statErr)
		}
		if _, statErr := os.Stat(filepath.Join(dir, "0.1.2", installerName)); !errors.Is(statErr, os.ErrNotExist) {
			t.Fatalf("expected final installer not to exist on checksum mismatch, stat err = %v", statErr)
		}
	})

	t.Run("wrong filename in checksum file fails", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/assets/" + installerName + ".sha256":
				_, _ = fmt.Fprintf(w, "%s  %s\n", sumHex, "APW-Setup-9.9.9.exe")
			case "/assets/" + installerName:
				_, _ = w.Write(payload)
			}
		}))
		defer srv.Close()
		t.Setenv("APW_UPDATE_API_BASE", srv.URL)

		rel := makeTestRelease(srv.URL, "0.1.2", int64(len(payload)))
		if _, err := Download(context.Background(), srv.Client(), rel, t.TempDir(), nil); err == nil {
			t.Fatal("expected error for wrong filename in checksum file")
		}
	})
}

func TestDownloadCancelDeletesPartAndReturnsCanceled(t *testing.T) {
	payload := []byte(strings.Repeat("chunk-", 512))
	sumHex := sha256Hex(payload)
	installerName := "APW-Setup-0.1.2.exe"

	started := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/assets/" + installerName + ".sha256":
			_, _ = fmt.Fprintf(w, "%s  %s\n", sumHex, installerName)
		case "/assets/" + installerName:
			w.Header().Set("Content-Length", fmt.Sprintf("%d", len(payload)))
			_, _ = w.Write(payload[:64])
			if f, ok := w.(http.Flusher); ok {
				f.Flush()
			}
			close(started)
			<-r.Context().Done()
		}
	}))
	defer srv.Close()
	t.Setenv("APW_UPDATE_API_BASE", srv.URL)

	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		<-started
		cancel()
	}()

	dir := t.TempDir()
	rel := makeTestRelease(srv.URL, "0.1.2", int64(len(payload)))
	_, err := Download(ctx, srv.Client(), rel, dir, nil)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got %v", err)
	}
	if _, statErr := os.Stat(filepath.Join(dir, "0.1.2", installerName+".part")); !errors.Is(statErr, os.ErrNotExist) {
		t.Fatalf("expected .part deleted after cancel, stat err = %v", statErr)
	}
}

func TestVerifyFileAndInstallerPathFor(t *testing.T) {
	dir := t.TempDir()
	gotPath, err := InstallerPathFor(dir, "0.1.2")
	if err != nil {
		t.Fatalf("InstallerPathFor: %v", err)
	}
	wantPath := filepath.Join(dir, "0.1.2", "APW-Setup-0.1.2.exe")
	if gotPath != wantPath {
		t.Fatalf("InstallerPathFor = %q, want %q", gotPath, wantPath)
	}

	for _, bad := range []string{"", "../0.1.2", "0.1.2/../../evil", "not-semver", "0.1.2\\..\\evil"} {
		if p, err := InstallerPathFor(dir, bad); err == nil {
			t.Fatalf("InstallerPathFor(%q, %q) succeeded (%q), want error", dir, bad, p)
		}
	}
	if _, err := InstallerPathFor("", "0.1.2"); err == nil {
		t.Fatal("expected InstallerPathFor with empty dir to fail")
	}

	if err := os.MkdirAll(filepath.Dir(gotPath), 0o700); err != nil {
		t.Fatal(err)
	}
	data := []byte("verified-exe-content")
	if err := os.WriteFile(gotPath, data, 0o600); err != nil {
		t.Fatal(err)
	}
	goodHex := sha256Hex(data)
	if err := VerifyFile(gotPath, strings.ToUpper(goodHex)); err != nil {
		t.Fatalf("VerifyFile valid uppercase hex: %v", err)
	}
	if err := VerifyFile(gotPath, strings.Repeat("f", 64)); err == nil {
		t.Fatal("expected VerifyFile mismatch to fail")
	}
	if err := VerifyFile(gotPath, "short"); err == nil {
		t.Fatal("expected VerifyFile invalid hex to fail")
	}
}

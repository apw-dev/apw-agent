package update

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestIsSupported(t *testing.T) {
	if !IsSupported("abc1234", "windows") {
		t.Fatal("expected windows release revision to be supported")
	}
	if IsSupported("unrecorded", "windows") {
		t.Fatal("expected unrecorded revision to be unsupported")
	}
	if IsSupported("", "windows") {
		t.Fatal("expected empty revision to be unsupported")
	}
	if IsSupported("abc1234", "linux") {
		t.Fatal("expected linux to be unsupported")
	}
	if IsSupported("abc1234", "darwin") {
		t.Fatal("expected darwin to be unsupported")
	}
}

func TestResolveAPIBase(t *testing.T) {
	cases := []struct {
		raw      string
		wantBase string
		wantOvr  bool
	}{
		{raw: "", wantBase: DefaultAPIBase, wantOvr: false},
		{raw: "   ", wantBase: DefaultAPIBase, wantOvr: false},
		{raw: "http://127.0.0.1:18080", wantBase: "http://127.0.0.1:18080", wantOvr: true},
		{raw: "http://127.0.0.1:18080/", wantBase: "http://127.0.0.1:18080", wantOvr: true},
		{raw: "http://localhost:8080", wantBase: "http://localhost:8080", wantOvr: true},
		{raw: "https://[::1]:8443", wantBase: "https://[::1]:8443", wantOvr: true},
		{raw: "https://evil.example.com", wantBase: DefaultAPIBase, wantOvr: false},
		{raw: "http://192.168.1.50:8080", wantBase: DefaultAPIBase, wantOvr: false},
		{raw: "http://127.0.0.1.evil.com:8080", wantBase: DefaultAPIBase, wantOvr: false},
		{raw: "http://user:pass@127.0.0.1:8080", wantBase: DefaultAPIBase, wantOvr: false},
		{raw: "ftp://127.0.0.1:8080", wantBase: DefaultAPIBase, wantOvr: false},
		{raw: "not-a-url", wantBase: DefaultAPIBase, wantOvr: false},
	}

	for _, tc := range cases {
		gotBase, gotOvr := ResolveAPIBase(tc.raw)
		if gotBase != tc.wantBase || gotOvr != tc.wantOvr {
			t.Fatalf("ResolveAPIBase(%q) = (%q, %v), want (%q, %v)", tc.raw, gotBase, gotOvr, tc.wantBase, tc.wantOvr)
		}
	}
}

func TestValidateReleasePageURL(t *testing.T) {
	validNoOverride := []string{
		"https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2",
		"https://github.com/apw-dev/apw-agent/releases/latest",
	}
	for _, u := range validNoOverride {
		if err := ValidateReleasePageURL(u, ""); err != nil {
			t.Fatalf("ValidateReleasePageURL(%q, \"\") = %v, want nil", u, err)
		}
	}

	invalidNoOverride := []string{
		"",
		"http://github.com/apw-dev/apw-agent/releases/tag/v0.1.2",
		"https://github.com/apw-dev/other/releases/tag/v0.1.2",
		"https://github.com/other/apw-agent/releases/tag/v0.1.2",
		"https://evil.com/apw-dev/apw-agent/releases/tag/v0.1.2",
		"https://user:pass@github.com/apw-dev/apw-agent/releases/tag/v0.1.2",
		"https://github.com/apw-dev/apw-agent/releases/../../other",
		"http://127.0.0.1:9090/releases/tag/v0.1.2",
		"javascript:alert(1)",
	}
	for _, u := range invalidNoOverride {
		if err := ValidateReleasePageURL(u, ""); err == nil {
			t.Fatalf("ValidateReleasePageURL(%q, \"\") succeeded, want error", u)
		}
	}

	// With loopback override, http://127.0.0.1:<port>/... is also allowed, while evil hosts remain blocked.
	if err := ValidateReleasePageURL("http://127.0.0.1:4567/releases/tag/v0.1.2", "http://127.0.0.1:4567"); err != nil {
		t.Fatalf("expected loopback release URL to be allowed under override: %v", err)
	}
	if err := ValidateReleasePageURL("http://127.0.0.1/releases/tag/v0.1.2", "http://127.0.0.1:4567"); err == nil {
		t.Fatal("expected loopback URL without port to be rejected")
	}
	if err := ValidateReleasePageURL("http://evil.com:4567/releases/tag/v0.1.2", "http://127.0.0.1:4567"); err == nil {
		t.Fatal("expected non-loopback http URL to be rejected even under override")
	}
}

func TestNewHTTPClientConfiguration(t *testing.T) {
	c := NewHTTPClient()
	if c.Timeout != 15*time.Second {
		t.Fatalf("Timeout = %v, want 15s", c.Timeout)
	}
	if c.Jar != nil {
		t.Fatal("expected nil CookieJar")
	}
	tr, ok := c.Transport.(*http.Transport)
	if !ok || tr.Proxy == nil {
		t.Fatal("expected http.Transport with ProxyFromEnvironment")
	}
}

func TestFetchLatestCases(t *testing.T) {
	t.Run("available update with headers and assets", func(t *testing.T) {
		var gotMethod, gotPath, gotAccept, gotUA, gotCookie, gotAuth string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			gotMethod = r.Method
			gotPath = r.URL.Path
			gotAccept = r.Header.Get("Accept")
			gotUA = r.Header.Get("User-Agent")
			gotCookie = r.Header.Get("Cookie")
			gotAuth = r.Header.Get("Authorization")
			w.Header().Set("ETag", `"etag-1"`)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name":     "v0.1.2",
				"draft":        false,
				"prerelease":   false,
				"html_url":     "https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2",
				"published_at": "2026-12-14T08:00:00Z",
				"body":         "## Notes\n- Fixed bugs",
				"assets": []map[string]any{
					{
						"name":                 "APW-Setup-0.1.2.exe",
						"browser_download_url": "https://github.com/apw-dev/apw-agent/releases/download/v0.1.2/APW-Setup-0.1.2.exe",
						"size":                 41319824,
					},
					{
						"name":                 "APW-Setup-0.1.2.exe.sha256",
						"browser_download_url": "https://github.com/apw-dev/apw-agent/releases/download/v0.1.2/APW-Setup-0.1.2.exe.sha256",
						"size":                 86,
					},
				},
			})
		}))
		defer srv.Close()

		res, err := FetchLatest(context.Background(), srv.Client(), srv.URL, "0.1.1", "")
		if err != nil {
			t.Fatalf("FetchLatest: %v", err)
		}
		if gotMethod != http.MethodGet || gotPath != LatestReleasePath {
			t.Fatalf("request = %s %s", gotMethod, gotPath)
		}
		if gotAccept != "application/vnd.github+json" {
			t.Fatalf("Accept = %q", gotAccept)
		}
		if gotUA != "APW-Updater/0.1.1" {
			t.Fatalf("User-Agent = %q", gotUA)
		}
		if gotCookie != "" || gotAuth != "" {
			t.Fatalf("unexpected Cookie=%q or Authorization=%q", gotCookie, gotAuth)
		}
		if res.ETag != `"etag-1"` || res.Release == nil {
			t.Fatalf("unexpected result: %+v", res)
		}
		if res.Release.Version != "0.1.2" || res.Release.Tag != "v0.1.2" {
			t.Fatalf("unexpected version/tag: %+v", res.Release)
		}
		if res.Release.Installer.Name != "APW-Setup-0.1.2.exe" || res.Release.Checksum == nil {
			t.Fatalf("unexpected assets: %+v", res.Release)
		}
	})

	t.Run("304 with ETag", func(t *testing.T) {
		var gotIfNoneMatch string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			gotIfNoneMatch = r.Header.Get("If-None-Match")
			w.WriteHeader(http.StatusNotModified)
		}))
		defer srv.Close()

		res, err := FetchLatest(context.Background(), srv.Client(), srv.URL, "0.1.1", `"etag-1"`)
		if err != nil {
			t.Fatalf("FetchLatest 304: %v", err)
		}
		if gotIfNoneMatch != `"etag-1"` {
			t.Fatalf("If-None-Match = %q, want %q", gotIfNoneMatch, `"etag-1"`)
		}
		if !res.NotModified {
			t.Fatalf("expected NotModified=true, got %+v", res)
		}
	})

	t.Run("ignores prerelease, draft, invalid tag, and missing installer asset", func(t *testing.T) {
		cases := []struct {
			name    string
			payload map[string]any
		}{
			{
				name: "prerelease",
				payload: map[string]any{
					"tag_name":   "v0.2.0-rc.1",
					"prerelease": true,
					"assets":     []map[string]any{{"name": "APW-Setup-0.2.0-rc.1.exe", "browser_download_url": "https://example/a.exe", "size": 1}},
				},
			},
			{
				name: "draft",
				payload: map[string]any{
					"tag_name": "v0.2.0",
					"draft":    true,
					"assets":   []map[string]any{{"name": "APW-Setup-0.2.0.exe", "browser_download_url": "https://example/a.exe", "size": 1}},
				},
			},
			{
				name: "invalid tag",
				payload: map[string]any{
					"tag_name": "nightly-2026",
					"assets":   []map[string]any{{"name": "APW-Setup-nightly-2026.exe", "browser_download_url": "https://example/a.exe", "size": 1}},
				},
			},
			{
				name: "missing installer asset",
				payload: map[string]any{
					"tag_name": "v0.2.0",
					"assets":   []map[string]any{{"name": "apw-0.2.0-windows-amd64.zip", "browser_download_url": "https://example/a.zip", "size": 1}},
				},
			},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					_ = json.NewEncoder(w).Encode(tc.payload)
				}))
				defer srv.Close()

				res, err := FetchLatest(context.Background(), srv.Client(), srv.URL, "0.1.0", "")
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				if !res.Ignored || res.Release != nil {
					t.Fatalf("expected Ignored=true and nil Release, got %+v", res)
				}
			})
		}
	})

	t.Run("403 rate limit", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"message":"API rate limit exceeded for secret-ip"}`))
		}))
		defer srv.Close()

		_, err := FetchLatest(context.Background(), srv.Client(), srv.URL, "0.1.0", "")
		if err == nil {
			t.Fatal("expected error for 403")
		}
		if got := ErrorCodeOf(err, ""); got != ErrCodeCheckRateLimited {
			t.Fatalf("expected error code %q, got %q (err=%v)", ErrCodeCheckRateLimited, got, err)
		}
		if strings.Contains(err.Error(), "secret-ip") {
			t.Fatalf("error must not leak response body: %v", err)
		}
		if !strings.Contains(strings.ToLower(err.Error()), "rate limit") && !strings.Contains(err.Error(), "403") {
			t.Fatalf("expected rate limit / 403 error, got %v", err)
		}
	})

	t.Run("timeout", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			time.Sleep(150 * time.Millisecond)
			w.WriteHeader(http.StatusOK)
		}))
		defer srv.Close()

		client := &http.Client{Timeout: 25 * time.Millisecond}
		_, err := FetchLatest(context.Background(), client, srv.URL, "0.1.0", "")
		if err == nil {
			t.Fatal("expected timeout error")
		}
		if got := ErrorCodeOf(err, ""); got != ErrCodeCheckTimeout {
			t.Fatalf("expected error code %q, got %q (err=%v)", ErrCodeCheckTimeout, got, err)
		}
	})
}

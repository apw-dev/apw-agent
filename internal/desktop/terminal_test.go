package desktop

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestInferScriptDefaultPort(t *testing.T) {
	cases := []struct {
		name       string
		relDir     string
		scriptName string
		scriptBody string
		wantPort   int
	}{
		{
			name:       "vite dev",
			scriptName: "dev",
			scriptBody: "vite",
			wantPort:   5173,
		},
		{
			name:       "vite preview",
			scriptName: "preview",
			scriptBody: "vite preview",
			wantPort:   4173,
		},
		{
			name:       "vite build in build script gets no port",
			scriptName: "build",
			scriptBody: "tsc && vite build",
			wantPort:   0,
		},
		{
			name:       "test with vitest gets no port",
			scriptName: "test",
			scriptBody: "vitest run",
			wantPort:   0,
		},
		{
			name:       "check script gets no port",
			scriptName: "check",
			scriptBody: "svelte-check",
			wantPort:   0,
		},
		{
			name:       "lint script with eslint gets no port",
			scriptName: "lint",
			scriptBody: "eslint .",
			wantPort:   0,
		},
		{
			name:       "typecheck with tsc only gets no port",
			scriptName: "typecheck",
			scriptBody: "tsc --noEmit",
			wantPort:   0,
		},
		{
			name:       "dev script that is tsc only gets no port",
			scriptName: "dev",
			scriptBody: "tsc",
			wantPort:   0,
		},
		{
			name:       "dev script with vitest gets no port",
			scriptName: "dev",
			scriptBody: "vitest",
			wantPort:   0,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := inferScriptDefaultPort(tc.relDir, tc.scriptName, tc.scriptBody)
			if got != tc.wantPort {
				t.Errorf("inferScriptDefaultPort(%q, %q, %q) = %d, want %d", tc.relDir, tc.scriptName, tc.scriptBody, got, tc.wantPort)
			}
		})
	}
}

func TestDiscoverWorkspaceScripts_Tauri(t *testing.T) {
	dir := t.TempDir()
	pkgJSON := `{
  "name": "mycelium",
  "scripts": {
    "dev": "vite",
    "build": "tsc && vite build",
    "preview": "vite preview",
    "tauri": "tauri"
  }
}`
	if err := os.WriteFile(filepath.Join(dir, "package.json"), []byte(pkgJSON), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "src-tauri"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "src-tauri", "tauri.conf.json"), []byte(`{}`), 0644); err != nil {
		t.Fatal(err)
	}

	scripts := discoverWorkspaceScripts(dir, map[int]bool{})
	if len(scripts) == 0 {
		t.Fatal("expected discovered scripts, got none")
	}

	// 1. First script must be npm run tauri dev
	first := scripts[0]
	if first.Command != "npm run tauri dev" {
		t.Errorf("expected first script to be 'npm run tauri dev', got %q", first.Command)
	}
	if first.Category != "app" {
		t.Errorf("expected category 'app', got %q", first.Category)
	}
	if first.DefaultPort != 0 {
		t.Errorf("expected default port 0 for tauri dev, got %d", first.DefaultPort)
	}
	if first.Description != "Run the Tauri desktop app" {
		t.Errorf("expected description 'Run the Tauri desktop app', got %q", first.Description)
	}

	// 2. build script must get no port
	var foundBuild bool
	for _, sc := range scripts {
		if sc.Command == "npm run build" {
			foundBuild = true
			if sc.DefaultPort != 0 {
				t.Errorf("expected build script to have DefaultPort 0, got %d", sc.DefaultPort)
			}
			if sc.TargetPort != 0 {
				t.Errorf("expected build script to have TargetPort 0, got %d", sc.TargetPort)
			}
		}
	}
	if !foundBuild {
		t.Error("expected to find 'npm run build' script")
	}
}

func TestRunTerminal_RefusesUnvalidatedCommand(t *testing.T) {
	ws := t.TempDir()
	// Create a package.json in ws for valid run command testing
	pkgJSON := `{"name": "test-ws", "scripts": {"dev": "vite"}}`
	if err := os.WriteFile(filepath.Join(ws, "package.json"), []byte(pkgJSON), 0644); err != nil {
		t.Fatal(err)
	}

	cfgPath := filepath.Join(t.TempDir(), "apw.json")
	cfg := `{"workspace": ` + mustQuote(ws) + `, "policy": {"trusted": true}, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgPath, []byte(cfg), 0o644); err != nil {
		t.Fatal(err)
	}

	srv := NewServer(cfgPath, "test")

	// 1. source:"run_command" with invalid commands must be refused with 400 unvalidated_command
	unvalidatedCmds := []string{
		"calc",
		"rm -rf /",
		"npm run non-existent-xyz",
		"npm run dev; calc",
		"$(evil)",
	}

	for _, cmd := range unvalidatedCmds {
		body, _ := json.Marshal(map[string]any{
			"command": cmd,
			"mode":    "integrated",
			"source":  "run_command",
		})
		req := httptest.NewRequest("POST", "/api/terminal/run", strings.NewReader(string(body)))
		req.Host = "127.0.0.1"
		req.Header.Set("Authorization", "Bearer "+srv.Token)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(rec, req)

		if rec.Code != http.StatusBadRequest {
			t.Errorf("POST /api/terminal/run with source:run_command %q: expected status 400, got %d (resp: %s)", cmd, rec.Code, rec.Body.String())
		}
		var errResp struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &errResp)
		if errResp.Error != "unvalidated_command" {
			t.Errorf("expected error 'unvalidated_command', got %q (resp: %s)", errResp.Error, rec.Body.String())
		}
	}

	// 2. source:"run_command" with valid "npm run dev" in workspace must be accepted (200)
	{
		body, _ := json.Marshal(map[string]any{
			"command": "npm run dev",
			"mode":    "integrated",
			"source":  "run_command",
		})
		req := httptest.NewRequest("POST", "/api/terminal/run", strings.NewReader(string(body)))
		req.Host = "127.0.0.1"
		req.Header.Set("Authorization", "Bearer "+srv.Token)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Errorf("POST /api/terminal/run with valid npm run dev: expected status 200, got %d (resp: %s)", rec.Code, rec.Body.String())
		}
		var okResp struct {
			Session struct {
				ID string `json:"id"`
			} `json:"session"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &okResp)
		if okResp.Session.ID != "" {
			globalTerminalManager.stop(okResp.Session.ID)
		}
	}

	// 3. Chat-style commands with no source are NOT refused by validation
	chatCmds := []string{
		"git status",
		"echo a ; echo b",
	}
	for _, cmd := range chatCmds {
		body, _ := json.Marshal(map[string]any{
			"command": cmd,
			"mode":    "integrated",
		})
		req := httptest.NewRequest("POST", "/api/terminal/run", strings.NewReader(string(body)))
		req.Host = "127.0.0.1"
		req.Header.Set("Authorization", "Bearer "+srv.Token)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(rec, req)

		var resp struct {
			Error   string `json:"error"`
			Session struct {
				ID string `json:"id"`
			} `json:"session"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &resp)
		if resp.Error == "unvalidated_command" {
			t.Errorf("chat command %q unexpectedly refused by validation: %s", cmd, rec.Body.String())
		}
		if rec.Code == http.StatusBadRequest {
			t.Errorf("chat command %q unexpectedly returned 400: %s", cmd, rec.Body.String())
		}
		if resp.Session.ID != "" {
			globalTerminalManager.stop(resp.Session.ID)
		}
	}
}

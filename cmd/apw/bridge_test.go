package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBridgeCommand_UsageAndSubcommands(t *testing.T) {
	cases := [][]string{
		{"bridge"},
		{"bridge", "unknown"},
		{"bridge", "run"},
		{"bridge", "once"},
		{"bridge", "status"},
		{"bridge", "check"},
	}

	for _, args := range cases {
		var stdout, stderr bytes.Buffer
		code := run(args, &stdout, &stderr)
		if code != 2 {
			t.Errorf("args=%v exit code = %d, want 2 (stderr=%s)", args, code, stderr.String())
		}
		msg := stderr.String()
		if !strings.Contains(msg, "run|once|status|check|ticket-lint") {
			t.Errorf("args=%v usage missing subcommand list: %s", args, msg)
		}
		if !strings.Contains(strings.ToLower(msg), "only ticket-lint") {
			t.Errorf("args=%v usage should note only ticket-lint is implemented: %s", args, msg)
		}
	}
}

func TestBridgeTicketLintCLI(t *testing.T) {
	dir := t.TempDir()

	goodContent := `---
apw_ticket: 1
id: 20261210-0001
repo: apw-agent
mode: review
title: Lint test ticket
---

Check that bridge ticket-lint works offline.
`
	goodPath := filepath.Join(dir, "T-20261210-0001.md")
	if err := os.WriteFile(goodPath, []byte(goodContent), 0o600); err != nil {
		t.Fatal(err)
	}

	cfgContent := `{
  "drive_root": "G:\\My Drive\\APW-Bridge",
  "repos": {
    "apw-agent": {
      "config": "D:\\APW_Project\\apw-agent\\apw.json",
      "allowed_modes": ["review"]
    }
  }
}`
	cfgPath := filepath.Join(dir, "bridge.json")
	if err := os.WriteFile(cfgPath, []byte(cfgContent), 0o600); err != nil {
		t.Fatal(err)
	}

	t.Run("ok without bridge-config prints allowlist skipped note", func(t *testing.T) {
		var stdout, stderr bytes.Buffer
		code := run([]string{"bridge", "ticket-lint", goodPath}, &stdout, &stderr)
		if code != 0 {
			t.Fatalf("exit code = %d, want 0; stderr: %s", code, stderr.String())
		}
		if got := strings.TrimSpace(stdout.String()); got != "OK T-20261210-0001 repo=apw-agent mode=review" {
			t.Fatalf("stdout = %q", got)
		}
		if !strings.Contains(strings.ToLower(stderr.String()), "allowlist") {
			t.Fatalf("expected allowlist skipped note on stderr, got: %q", stderr.String())
		}
	})

	t.Run("ok with bridge-config after file", func(t *testing.T) {
		var stdout, stderr bytes.Buffer
		code := run([]string{"bridge", "ticket-lint", goodPath, "--bridge-config", cfgPath}, &stdout, &stderr)
		if code != 0 {
			t.Fatalf("exit code = %d, want 0; stderr: %s", code, stderr.String())
		}
		if got := strings.TrimSpace(stdout.String()); got != "OK T-20261210-0001 repo=apw-agent mode=review" {
			t.Fatalf("stdout = %q", got)
		}
		if stderr.Len() != 0 {
			t.Fatalf("expected empty stderr with config, got: %q", stderr.String())
		}
	})

	t.Run("ok with bridge-config before file", func(t *testing.T) {
		var stdout, stderr bytes.Buffer
		code := run([]string{"bridge", "ticket-lint", "--bridge-config", cfgPath, goodPath}, &stdout, &stderr)
		if code != 0 {
			t.Fatalf("exit code = %d, want 0; stderr: %s", code, stderr.String())
		}
		if got := strings.TrimSpace(stdout.String()); got != "OK T-20261210-0001 repo=apw-agent mode=review" {
			t.Fatalf("stdout = %q", got)
		}
	})

	t.Run("reject with line number returns exit 1", func(t *testing.T) {
		badPath := filepath.Join(dir, "T-bad-01.md")
		badContent := "---\napw_ticket: 1\nid: bad-01\nrepo: apw-agent\nmode: preview\ntitle: Disallowed preview\n---\n\nbody\n"
		if err := os.WriteFile(badPath, []byte(badContent), 0o600); err != nil {
			t.Fatal(err)
		}
		var stdout, stderr bytes.Buffer
		code := run([]string{"bridge", "ticket-lint", badPath, "--bridge-config", cfgPath}, &stdout, &stderr)
		if code != 1 {
			t.Fatalf("exit code = %d, want 1; stderr: %s", code, stderr.String())
		}
		if stdout.Len() != 0 {
			t.Fatalf("expected empty stdout on reject, got: %q", stdout.String())
		}
		errLine := strings.TrimSpace(stderr.String())
		if !strings.HasPrefix(errLine, "REJECT mode_not_allowed line 5: ") {
			t.Fatalf("stderr = %q, want prefix %q", errLine, "REJECT mode_not_allowed line 5: ")
		}
	})

	t.Run("reject without line omits line in output", func(t *testing.T) {
		emptyBodyPath := filepath.Join(dir, "T-empty-01.md")
		content := "---\napw_ticket: 1\nid: empty-01\nrepo: apw-agent\nmode: review\ntitle: Empty body\n---\n"
		if err := os.WriteFile(emptyBodyPath, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		var stdout, stderr bytes.Buffer
		code := run([]string{"bridge", "ticket-lint", emptyBodyPath}, &stdout, &stderr)
		if code != 1 {
			t.Fatalf("exit code = %d, want 1; stderr: %s", code, stderr.String())
		}
		errLine := strings.TrimSpace(stderr.String())
		if !strings.HasPrefix(errLine, "REJECT empty_body: ") {
			t.Fatalf("stderr = %q, want prefix %q", errLine, "REJECT empty_body: ")
		}
	})

	t.Run("IO and usage errors return exit 2", func(t *testing.T) {
		var stdout, stderr bytes.Buffer
		if code := run([]string{"bridge", "ticket-lint"}, &stdout, &stderr); code != 2 {
			t.Errorf("missing file arg exit = %d, want 2", code)
		}
		stdout.Reset()
		stderr.Reset()
		if code := run([]string{"bridge", "ticket-lint", filepath.Join(dir, "T-missing.md")}, &stdout, &stderr); code != 2 {
			t.Errorf("missing file IO exit = %d, want 2", code)
		}
		stdout.Reset()
		stderr.Reset()
		if code := run([]string{"bridge", "ticket-lint", goodPath, "--bridge-config", filepath.Join(dir, "missing.json")}, &stdout, &stderr); code != 2 {
			t.Errorf("missing config IO exit = %d, want 2", code)
		}
		badCfgPath := filepath.Join(dir, "bad_bridge.json")
		if err := os.WriteFile(badCfgPath, []byte(`{"drive_root":"C:\\b","repos":{"apw":{"allowed_modes":["execute"]}}}`), 0o600); err != nil {
			t.Fatal(err)
		}
		stdout.Reset()
		stderr.Reset()
		if code := run([]string{"bridge", "ticket-lint", goodPath, "--bridge-config", badCfgPath}, &stdout, &stderr); code != 2 {
			t.Errorf("invalid config exit = %d, want 2", code)
		}
		stdout.Reset()
		stderr.Reset()
		if code := run([]string{"bridge", "ticket-lint", dir}, &stdout, &stderr); code != 2 {
			t.Errorf("directory instead of file exit = %d, want 2", code)
		}
		stdout.Reset()
		stderr.Reset()
		if code := run([]string{"bridge", "ticket-lint", goodPath, "--unknown"}, &stdout, &stderr); code != 2 {
			t.Errorf("unknown flag exit = %d, want 2", code)
		}
		stdout.Reset()
		stderr.Reset()
		if code := run([]string{"bridge", "ticket-lint", goodPath, "--bridge-config"}, &stdout, &stderr); code != 2 {
			t.Errorf("missing --bridge-config value exit = %d, want 2", code)
		}
		stdout.Reset()
		stderr.Reset()
		if code := run([]string{"bridge", "ticket-lint", goodPath, goodPath}, &stdout, &stderr); code != 2 {
			t.Errorf("extra positional arg exit = %d, want 2", code)
		}
		stdout.Reset()
		stderr.Reset()
		if code := run([]string{"bridge", "ticket-lint", "-h"}, &stdout, &stderr); code != 2 {
			t.Errorf("ticket-lint -h exit = %d, want 2", code)
		}
	})
}

func TestBridgeHelpListedInMainHelp(t *testing.T) {
	var buf bytes.Buffer
	printHelp(&buf)
	if !strings.Contains(buf.String(), "bridge <subcommand>") {
		t.Fatalf("main help output missing bridge entry:\n%s", buf.String())
	}
}

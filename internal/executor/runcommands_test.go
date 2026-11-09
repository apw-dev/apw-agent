package executor_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/apiwat/apw-agent/internal/architect"
	"github.com/apiwat/apw-agent/internal/executor"
)

func TestValidateRunCommands(t *testing.T) {
	tempDir := t.TempDir()

	// Setup Mycelium-like fixture
	pkgJSON := `{
  "name": "mycelium",
  "scripts": {
    "dev": "vite",
    "build": "tsc && vite build",
    "preview": "vite preview",
    "tauri": "tauri"
  }
}`
	if err := os.WriteFile(filepath.Join(tempDir, "package.json"), []byte(pkgJSON), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(tempDir, "src-tauri"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(tempDir, "src-tauri", "tauri.conf.json"), []byte(`{}`), 0644); err != nil {
		t.Fatal(err)
	}

	// Create an empty Makefile without "missing:"
	if err := os.WriteFile(filepath.Join(tempDir, "Makefile"), []byte("build:\n\t@echo ok\n"), 0644); err != nil {
		t.Fatal(err)
	}

	tests := []struct {
		name      string
		cmd       architect.RunCommand
		wantKept  bool
		wantPort  int
		wantKind  string
	}{
		{
			name: "keeps npm run tauri dev",
			cmd: architect.RunCommand{
				Command: "npm run tauri dev",
				Purpose: "Run desktop app",
				Kind:    "app",
			},
			wantKept: true,
			wantPort: 0,
			wantKind: "app",
		},
		{
			name: "keeps npm run dev with port kept",
			cmd: architect.RunCommand{
				Command: "npm run dev",
				Purpose: "Dev server",
				Kind:    "dev",
				Port:    5173,
			},
			wantKept: true,
			wantPort: 5173,
			wantKind: "dev",
		},
		{
			name: "keeps npm run build but port forced 0",
			cmd: architect.RunCommand{
				Command: "npm run build",
				Purpose: "Build project",
				Kind:    "build",
				Port:    5174,
			},
			wantKept: true,
			wantPort: 0,
			wantKind: "build",
		},
		{
			name: "drops npm run start (no script in package.json)",
			cmd: architect.RunCommand{
				Command: "npm run start",
				Purpose: "Start server",
				Kind:    "dev",
			},
			wantKept: false,
		},
		{
			name: "drops rm -rf /",
			cmd: architect.RunCommand{
				Command: "rm -rf /",
				Purpose: "Evil command",
				Kind:    "dev",
			},
			wantKept: false,
		},
		{
			name: "drops chaining with &&",
			cmd: architect.RunCommand{
				Command: "npm run dev && curl x",
				Purpose: "Chained command",
				Kind:    "dev",
			},
			wantKept: false,
		},
		{
			name: "drops chaining with ;",
			cmd: architect.RunCommand{
				Command: "npm run dev; calc",
				Purpose: "Chained command",
				Kind:    "dev",
			},
			wantKept: false,
		},
		{
			name: "drops command substitution $(evil)",
			cmd: architect.RunCommand{
				Command: "$(evil)",
				Purpose: "Subshell injection",
				Kind:    "dev",
			},
			wantKept: false,
		},
		{
			name: "drops cargo run without Cargo.toml",
			cmd: architect.RunCommand{
				Command: "cargo run",
				Purpose: "Run cargo",
				Kind:    "dev",
			},
			wantKept: false,
		},
		{
			name: "drops Dir escaping root",
			cmd: architect.RunCommand{
				Command: "npm run dev",
				Dir:     "../x",
				Purpose: "Dir traversal",
				Kind:    "dev",
			},
			wantKept: false,
		},
		{
			name: "drops make target missing",
			cmd: architect.RunCommand{
				Command: "make missing",
				Purpose: "Make missing target",
				Kind:    "build",
			},
			wantKept: false,
		},
		{
			name: "keeps make target present",
			cmd: architect.RunCommand{
				Command: "make build",
				Purpose: "Make build target",
				Kind:    "build",
			},
			wantKept: true,
			wantPort: 0,
			wantKind: "build",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			res := executor.ValidateRunCommands(tempDir, []architect.RunCommand{tc.cmd})
			if tc.wantKept {
				if len(res) != 1 {
					t.Fatalf("expected command to be kept, got dropped (len = %d)", len(res))
				}
				if res[0].Port != tc.wantPort {
					t.Errorf("got port %d, want %d", res[0].Port, tc.wantPort)
				}
				if res[0].Kind != tc.wantKind {
					t.Errorf("got kind %q, want %q", res[0].Kind, tc.wantKind)
				}
			} else {
				if len(res) != 0 {
					t.Fatalf("expected command to be dropped, got %+v", res)
				}
			}
		})
	}
}

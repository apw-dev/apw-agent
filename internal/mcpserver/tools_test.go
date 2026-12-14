package mcpserver

import (
	"strings"
	"testing"
)

func TestValidateMCPCommandBlocksInlineCode(t *testing.T) {
	tests := []struct {
		name        string
		argv        []string
		wantBlocked bool
		wantSubstr  string
	}{
		// Blocked: git global config options
		{
			name:        "git -c exact",
			argv:        []string{"git", "-c", "x=y", "status"},
			wantBlocked: true,
			wantSubstr:  "git -c",
		},
		{
			name:        "git -c attached alias",
			argv:        []string{"git", "-calias.x=!calc", "status"},
			wantBlocked: true,
			wantSubstr:  "git -c",
		},
		{
			name:        "git --config-env separate arg",
			argv:        []string{"git", "--config-env", "FOO=BAR", "status"},
			wantBlocked: true,
			wantSubstr:  "git --config-env",
		},
		{
			name:        "git --config-env equals form",
			argv:        []string{"git", "--config-env=FOO=BAR", "status"},
			wantBlocked: true,
			wantSubstr:  "git --config-env",
		},
		{
			name:        "git -C sub then -c",
			argv:        []string{"git", "-C", "sub", "-c", "x=y", "status"},
			wantBlocked: true,
			wantSubstr:  "git -c",
		},
		{
			name:        "git --git-dir then -c",
			argv:        []string{"git", "--git-dir", "/tmp/repo", "-c", "x=y", "status"},
			wantBlocked: true,
			wantSubstr:  "git -c",
		},
		{
			name:        "git --work-tree= then --config-env=",
			argv:        []string{"git", "--work-tree=/tmp/wt", "--config-env=A=B", "status"},
			wantBlocked: true,
			wantSubstr:  "git --config-env",
		},
		{
			name:        "GIT.EXE uppercase binary with -c",
			argv:        []string{"GIT.EXE", "-c", "x=y", "status"},
			wantBlocked: true,
			wantSubstr:  "git -c",
		},

		// Blocked: existing git subcommands and flags (including after global options)
		{
			name:        "git push",
			argv:        []string{"git", "push"},
			wantBlocked: true,
			wantSubstr:  "git push",
		},
		{
			name:        "git -C sub push",
			argv:        []string{"git", "-C", "sub", "push"},
			wantBlocked: true,
			wantSubstr:  "git push",
		},
		{
			name:        "git --git-dir remote",
			argv:        []string{"git", "--git-dir", "/tmp/repo", "remote", "-v"},
			wantBlocked: true,
			wantSubstr:  "git remote",
		},
		{
			name:        "git --exec-path space config",
			argv:        []string{"git", "--exec-path", "/usr/lib/git-core", "config", "user.name"},
			wantBlocked: true,
			wantSubstr:  "git config",
		},
		{
			name:        "git --exec-path= push",
			argv:        []string{"git", "--exec-path=/usr/lib/git-core", "push"},
			wantBlocked: true,
			wantSubstr:  "git push",
		},
		{
			name:        "git --namespace credential",
			argv:        []string{"git", "--namespace", "ns", "credential", "fill"},
			wantBlocked: true,
			wantSubstr:  "git credential",
		},
		{
			name:        "git -C sub submodule",
			argv:        []string{"git", "-C", "sub", "submodule", "status"},
			wantBlocked: true,
			wantSubstr:  "git submodule",
		},
		{
			name:        "git reset --hard",
			argv:        []string{"git", "reset", "--hard"},
			wantBlocked: true,
			wantSubstr:  "git reset",
		},
		{
			name:        "git -C sub reset --hard",
			argv:        []string{"git", "-C", "sub", "reset", "--hard"},
			wantBlocked: true,
			wantSubstr:  "git reset",
		},
		{
			name:        "git -C sub clean -fd",
			argv:        []string{"git", "-C", "sub", "clean", "-fd"},
			wantBlocked: true,
			wantSubstr:  "git clean",
		},

		// Blocked: existing blocked executables
		{
			name:        "powershell -c x",
			argv:        []string{"powershell", "-c", "x"},
			wantBlocked: true,
			wantSubstr:  "powershell",
		},

		// Blocked: python inline code
		{
			name:        "python -c",
			argv:        []string{"python", "-c", "print(1)"},
			wantBlocked: true,
			wantSubstr:  "python",
		},
		{
			name:        "python3 -c",
			argv:        []string{"python3", "-c", "print(1)"},
			wantBlocked: true,
			wantSubstr:  "python",
		},
		{
			name:        "python3.12 -c",
			argv:        []string{"python3.12", "-c", "pass"},
			wantBlocked: true,
			wantSubstr:  "python",
		},
		{
			name:        "python3.12.exe -c",
			argv:        []string{"python3.12.exe", "-c", "pass"},
			wantBlocked: true,
			wantSubstr:  "python",
		},
		{
			name:        "windows python path -c",
			argv:        []string{`C:\Python312\python.exe`, "-c", "pass"},
			wantBlocked: true,
			wantSubstr:  "python",
		},
		{
			name:        "pythonw -c",
			argv:        []string{"pythonw", "-c", "pass"},
			wantBlocked: true,
			wantSubstr:  "python",
		},
		{
			name:        "python3.12w -c",
			argv:        []string{"python3.12w", "-c", "pass"},
			wantBlocked: true,
			wantSubstr:  "python",
		},
		{
			name:        "python -cm inline code",
			argv:        []string{"python", "-cm"},
			wantBlocked: true,
			wantSubstr:  "-cm",
		},
		{
			name:        "py -c",
			argv:        []string{"py", "-c", "pass"},
			wantBlocked: true,
			wantSubstr:  "python",
		},
		{
			name:        "pyw -c",
			argv:        []string{"pyw", "-c", "pass"},
			wantBlocked: true,
			wantSubstr:  "python",
		},
		{
			name:        "python -Ic cluster",
			argv:        []string{"python", "-Ic", "pass"},
			wantBlocked: true,
			wantSubstr:  "-Ic",
		},
		{
			name:        "python -Bc cluster",
			argv:        []string{"python", "-Bc", "pass"},
			wantBlocked: true,
			wantSubstr:  "-Bc",
		},
		{
			name:        "python -X skips value before -c",
			argv:        []string{"python", "-X", "utf8", "-c", "pass"},
			wantBlocked: true,
			wantSubstr:  "-c",
		},
		{
			name:        "python -W skips value before -c",
			argv:        []string{"python", "-W", "ignore", "-c", "pass"},
			wantBlocked: true,
			wantSubstr:  "-c",
		},

		// Blocked: node inline code
		{
			name:        "node -e",
			argv:        []string{"node", "-e", "console.log(1)"},
			wantBlocked: true,
			wantSubstr:  "node -e",
		},
		{
			name:        "node -p",
			argv:        []string{"node", "-p", "1+1"},
			wantBlocked: true,
			wantSubstr:  "node -p",
		},
		{
			name:        "node -pe cluster",
			argv:        []string{"node", "-pe", "1+1"},
			wantBlocked: true,
			wantSubstr:  "node -pe",
		},
		{
			name:        "node --eval",
			argv:        []string{"node", "--eval", "1"},
			wantBlocked: true,
			wantSubstr:  "node --eval",
		},
		{
			name:        "node --eval=",
			argv:        []string{"node", "--eval=1"},
			wantBlocked: true,
			wantSubstr:  "node --eval",
		},
		{
			name:        "node.exe --eval=",
			argv:        []string{"node.exe", "--eval=1"},
			wantBlocked: true,
			wantSubstr:  "node --eval",
		},
		{
			name:        "node --print",
			argv:        []string{"node", "--print", "1"},
			wantBlocked: true,
			wantSubstr:  "node --print",
		},
		{
			name:        "node --print=",
			argv:        []string{"node", "--print=1"},
			wantBlocked: true,
			wantSubstr:  "node --print",
		},
		{
			name:        "nodejs -e",
			argv:        []string{"nodejs", "-e", "1"},
			wantBlocked: true,
			wantSubstr:  "node -e",
		},
		{
			name:        "node -r skips value before -e",
			argv:        []string{"node", "-r", "./preload.js", "-e", "1"},
			wantBlocked: true,
			wantSubstr:  "node -e",
		},
		{
			name:        "node --require skips value before -p",
			argv:        []string{"node", "--require", "./preload.js", "-p", "1"},
			wantBlocked: true,
			wantSubstr:  "node -p",
		},
		{
			name:        "node --require= does not skip -e",
			argv:        []string{"node", "--require=./preload.js", "-e", "1"},
			wantBlocked: true,
			wantSubstr:  "node -e",
		},
		{
			name:        "node --import skips value before --eval=",
			argv:        []string{"node", "--import", "./preload.mjs", "--eval=1"},
			wantBlocked: true,
			wantSubstr:  "node --eval",
		},
		{
			name:        "node --loader skips value before --print=",
			argv:        []string{"node", "--loader", "./loader.mjs", "--print=1"},
			wantBlocked: true,
			wantSubstr:  "node --print",
		},
		{
			name:        "node --experimental-loader skips value before -pe",
			argv:        []string{"node", "--experimental-loader", "./loader.mjs", "-pe", "1"},
			wantBlocked: true,
			wantSubstr:  "node -pe",
		},

		// Allowed commands
		{
			name: "go test",
			argv: []string{"go", "test", "./..."},
		},
		{
			name: "npm test",
			argv: []string{"npm", "test"},
		},
		{
			name: "git status",
			argv: []string{"git", "status"},
		},
		{
			name: "git diff",
			argv: []string{"git", "diff"},
		},
		{
			name: "git -C sub status",
			argv: []string{"git", "-C", "sub", "status"},
		},
		{
			name: "git --exec-path= status",
			argv: []string{"git", "--exec-path=/usr/lib/git-core", "status"},
		},
		{
			name: "git --git-dir= --work-tree= diff",
			argv: []string{"git", "--git-dir=/tmp/repo/.git", "--work-tree=/tmp/wt", "diff"},
		},
		{
			name: "git log -c after subcommand",
			argv: []string{"git", "log", "-c"},
		},
		{
			name: "python -m pytest",
			argv: []string{"python", "-m", "pytest"},
		},
		{
			name: "python -m pytest -c pytest.ini",
			argv: []string{"python", "-m", "pytest", "-c", "pytest.ini"},
		},
		{
			name: "python -Im pytest -c pytest.ini",
			argv: []string{"python", "-Im", "pytest", "-c", "pytest.ini"},
		},
		{
			name: "python -mc module named c",
			argv: []string{"python", "-mc"},
		},
		{
			name: "python script.py",
			argv: []string{"python", "script.py"},
		},
		{
			name: "python script.py -c x",
			argv: []string{"python", "script.py", "-c", "x"},
		},
		{
			name: "python -- stops scanning",
			argv: []string{"python", "--", "-c", "x"},
		},
		{
			name: "python -X utf8 script.py -c x",
			argv: []string{"python", "-X", "utf8", "script.py", "-c", "x"},
		},
		{
			name: "python -W ignore script.py -c x",
			argv: []string{"python", "-W", "ignore", "script.py", "-c", "x"},
		},
		{
			name: "python -Xtracemalloc attached value",
			argv: []string{"python", "-Xtracemalloc", "script.py"},
		},
		{
			name: "python -Wonce attached value",
			argv: []string{"python", "-Wonce", "script.py"},
		},
		{
			name: "pytest -c pytest.ini is not python",
			argv: []string{"pytest", "-c", "pytest.ini"},
		},
		{
			name: "node script.js",
			argv: []string{"node", "script.js"},
		},
		{
			name: "node script.js -e x",
			argv: []string{"node", "script.js", "-e", "x"},
		},
		{
			name: "node --test",
			argv: []string{"node", "--test"},
		},
		{
			name: "node -- stops scanning",
			argv: []string{"node", "--", "-e", "x"},
		},
		{
			name: "node -r preload then script.js",
			argv: []string{"node", "-r", "./eval.js", "script.js"},
		},
		{
			name: "node --require= then script.js",
			argv: []string{"node", "--require=./eval.js", "script.js"},
		},
		{
			name: "node uppercase -E allowed",
			argv: []string{"node", "-E", "script.js"},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			err := validateMCPCommand(tc.argv)
			if tc.wantBlocked {
				if err == nil {
					t.Fatalf("expected error for %v, got nil", tc.argv)
				}
				if !strings.Contains(strings.ToLower(err.Error()), "blocked") {
					t.Fatalf("expected error containing \"blocked\" for %v, got %q", tc.argv, err.Error())
				}
				if tc.wantSubstr != "" && !strings.Contains(err.Error(), tc.wantSubstr) {
					t.Fatalf("expected error containing %q for %v, got %q", tc.wantSubstr, tc.argv, err.Error())
				}
				return
			}
			if err != nil {
				t.Fatalf("expected nil error for %v, got %v", tc.argv, err)
			}
		})
	}
}

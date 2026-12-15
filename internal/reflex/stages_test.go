package reflex

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/apw-dev/apw-agent/internal/project"
)

// TestHelperProcess is not a real test: stage tests run the test binary itself as
// a portable fake tool. APW_HELPER_OUT is printed, APW_HELPER_EXIT is the exit code
// and each run appends a line to APW_HELPER_LOG.
func TestHelperProcess(t *testing.T) {
	if os.Getenv("APW_HELPER") != "1" {
		return
	}
	if log := os.Getenv("APW_HELPER_LOG"); log != "" {
		f, _ := os.OpenFile(log, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0644)
		fmt.Fprintln(f, os.Getenv("APW_HELPER_NAME")+" CI="+os.Getenv("CI"))
		f.Close()
	}
	fmt.Print(os.Getenv("APW_HELPER_OUT"))
	if exitFile := os.Getenv("APW_HELPER_EXIT_FILE"); exitFile != "" {
		if data, err := os.ReadFile(exitFile); err == nil {
			if strings.TrimSpace(string(data)) == "1" {
				os.Exit(1)
			}
			os.Exit(0)
		}
	}
	if os.Getenv("APW_HELPER_EXIT") == "1" {
		os.Exit(1)
	}
	os.Exit(0)
}

func helperStage(name, out string, fail bool, log string, extra ...string) project.Stage {
	exit := "0"
	if fail {
		exit = "1"
	}
	env := append([]string{"APW_HELPER=1", "APW_HELPER_NAME=" + name, "APW_HELPER_OUT=" + out, "APW_HELPER_EXIT=" + exit, "APW_HELPER_LOG=" + log}, extra...)
	return project.Stage{Name: name, Command: []string{os.Args[0], "-test.run=^TestHelperProcess$"}, Env: env}
}

func readLog(t *testing.T, path string) []string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	return strings.Fields(strings.ReplaceAll(string(data), "\n", " "))
}

func TestStagesRunInOrderAndStopAtFirstFailure(t *testing.T) {
	t.Setenv("CI", "") // CI runners export CI=true; the helper logs the inherited value.
	root := t.TempDir()
	log := filepath.Join(t.TempDir(), "log")
	p := project.Profile{Kind: "node", Summary: "fixture", Stages: []project.Stage{
		helperStage("lint", "", false, log),
		helperStage("typecheck", "src/App.tsx(3,7): error TS2322: Type 'number' is not assignable to type 'string'.\n", true, log),
		helperStage("test", "", false, log),
	}}
	res := NewVerifierForProfile(root, p).Verify(context.Background())
	if res.Passed || res.FailedStage != "typecheck" {
		t.Fatalf("result: %+v", res)
	}
	if len(res.Diagnostics) == 0 || res.Diagnostics[0].File != "src/App.tsx" || res.Diagnostics[0].Line != 3 || res.Diagnostics[0].Col != 7 {
		t.Fatalf("tsc diagnostic not parsed: %+v", res.Diagnostics)
	}
	if got := strings.Join(readLog(t, log), " "); got != "lint CI= typecheck CI=" {
		t.Fatalf("stage order/stop: %q", got)
	}
}

func TestStageEnvironmentAndSkipIfMissing(t *testing.T) {
	root := t.TempDir()
	log := filepath.Join(t.TempDir(), "log")
	missing := project.Stage{Name: "fmt", Command: []string{"apw-definitely-not-installed-tool"}, SkipIfMissing: true}
	p := project.Profile{Kind: "custom", Stages: []project.Stage{missing, helperStage("test", "", false, log, "CI=true")}}
	if res := NewVerifierForProfile(root, p).Verify(context.Background()); !res.Passed {
		t.Fatalf("result: %+v", res)
	}
	if got := strings.Join(readLog(t, log), " "); got != "test CI=true" {
		t.Fatalf("env not passed: %q", got)
	}
	required := project.Stage{Name: "lint", Command: []string{"apw-definitely-not-installed-tool"}}
	res := NewVerifierForProfile(root, project.Profile{Stages: []project.Stage{required}}).Verify(context.Background())
	if res.Passed || res.FailedStage != "lint" || !strings.Contains(res.Diagnostics[0].Message, "not installed") {
		t.Fatalf("missing required tool must fail clearly: %+v", res)
	}
}

func TestInstallStageRunsOnceUntilInputsChange(t *testing.T) {
	t.Setenv("CI", "")
	root := t.TempDir()
	log := filepath.Join(t.TempDir(), "log")
	if err := os.WriteFile(filepath.Join(root, "package.json"), []byte(`{"a":1}`), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(root, "node_modules"), 0755); err != nil {
		t.Fatal(err)
	}
	install := helperStage("install", "", false, log)
	install.Once, install.OnceInputs, install.StampDir = true, []string{"package.json"}, "node_modules"
	p := project.Profile{Stages: []project.Stage{install, helperStage("test", "", false, log)}}
	v := NewVerifierForProfile(root, p)
	for i := 0; i < 2; i++ {
		if res := v.Verify(context.Background()); !res.Passed {
			t.Fatalf("run %d: %+v", i, res)
		}
	}
	if got := strings.Join(readLog(t, log), " "); got != "install CI= test CI= test CI=" {
		t.Fatalf("install should run once: %q", got)
	}
	if err := os.WriteFile(filepath.Join(root, "package.json"), []byte(`{"a":2}`), 0644); err != nil {
		t.Fatal(err)
	}
	v.Verify(context.Background())
	if got := readLog(t, log); len(got) != 10 || got[6] != "install" {
		t.Fatalf("changed package.json must reinstall: %v", got)
	}
}

func TestUnknownProjectWithoutStagesFailsWithGuidance(t *testing.T) {
	res := NewVerifierForProfile(t.TempDir(), project.Profile{Kind: "unknown", Summary: "Unrecognized project type"}).Verify(context.Background())
	if res.Passed || res.FailedStage != "verify" || !strings.Contains(res.Diagnostics[0].Message, "verify.stages") {
		t.Fatalf("result: %+v", res)
	}
}

func TestParseDiagnosticsAcrossTools(t *testing.T) {
	raw := strings.Join([]string{
		"\x1b[31msrc/App.tsx(12,5): error TS2322: Type 'number' is not assignable to type 'string'.\x1b[0m",
		"src/main.ts:4:10 - error TS2304: Cannot find name 'foo'.",
		"",
		"C:/proj/src/Button.tsx",
		"  8:3  error  'x' is assigned a value but never used  no-unused-vars",
		"",
		" FAIL  src/App.test.tsx > App > renders title",
		"   ❯ src/App.test.tsx:15:22",
		"error[E0308]: mismatched types",
		"  --> src/main.rs:2:5",
		`  File "app/main.py", line 3, in <module>`,
		"main.go:7:2: undefined: bar",
	}, "\n")
	diags := ParseDiagnostics("test", raw)
	want := map[string][2]int{
		"src/App.tsx":            {12, 5},
		"src/main.ts":            {4, 10},
		"C:/proj/src/Button.tsx": {8, 3},
		"src/App.test.tsx":       {15, 22},
		"src/main.rs":            {2, 5},
		"app/main.py":            {3, 0},
		"main.go":                {7, 2},
	}
	got := map[string][2]int{}
	for _, d := range diags {
		if _, seen := got[d.File]; !seen || d.Line > 0 {
			got[d.File] = [2]int{d.Line, d.Col}
		}
	}
	for file, pos := range want {
		if got[file] != pos {
			t.Fatalf("%s: got %v want %v (all: %+v)", file, got[file], pos, diags)
		}
	}
}

func TestHTMLLinksStage(t *testing.T) {
	root := t.TempDir()
	files := map[string]string{
		"index.html":      `<link href="css/site.css" rel="stylesheet"><script src="/js/app.js"></script><a href="https://example.com">x</a><a href="#top">t</a><img src="img/logo.png?v=2">`,
		"css/site.css":    "body{}",
		"img/logo.png":    "png",
		"about/info.html": `<a href="../index.html">home</a>`,
	}
	for name, body := range files {
		path := filepath.Join(root, filepath.FromSlash(name))
		_ = os.MkdirAll(filepath.Dir(path), 0755)
		if err := os.WriteFile(path, []byte(body), 0644); err != nil {
			t.Fatal(err)
		}
	}
	p := project.Detect(root, nil)
	res := NewVerifierForProfile(root, p).Verify(context.Background())
	if res.Passed || res.FailedStage != "links" || len(res.Diagnostics) != 1 || !strings.Contains(res.Diagnostics[0].Message, "/js/app.js") || res.Diagnostics[0].File != "index.html" {
		t.Fatalf("only the missing script should be reported: %+v", res)
	}
	if err := os.MkdirAll(filepath.Join(root, "js"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "js", "app.js"), []byte(""), 0644); err != nil {
		t.Fatal(err)
	}
	if res := NewVerifierForProfile(root, p).Verify(context.Background()); !res.Passed {
		t.Fatalf("all references exist: %+v", res)
	}
}

func TestFormatDiagnosticsBoundsRawOutput(t *testing.T) {
	big := strings.Repeat("x", maxPromptOutput) + "ทดสอบ final failure summary"
	text := FormatDiagnostics(&VerificationResult{FailedStage: "test", RawOutput: big})
	if !strings.Contains(text, "final failure summary") || !strings.Contains(text, "[earlier output omitted]") || len(text) > maxPromptOutput+1024 {
		t.Fatalf("raw output not bounded to its tail (len %d)", len(text))
	}
}

func TestInstallFailureSkipsSourceRepair(t *testing.T) {
	root := t.TempDir()
	install := helperStage("install", "ERR_PNPM_EXECUTOR_LIFECYCLE_SCRIPT_FAILED", true, "")
	install.Once, install.StampDir = true, "node_modules"
	engine := NewReflexEngineForProfile(root, 3, project.Profile{Stages: []project.Stage{install}})
	fixed := false
	attempts, err := engine.Run(context.Background(), func(context.Context, string) error {
		fixed = true
		return nil
	})
	if fixed || err == nil || !strings.Contains(err.Error(), "source repair was not attempted") || !strings.Contains(err.Error(), "LIFECYCLE_SCRIPT_FAILED") || len(attempts) != 1 {
		t.Fatalf("install failure must stop without repair: fixed=%v attempts=%d err=%v", fixed, len(attempts), err)
	}
}

func TestLongPathHint(t *testing.T) {
	long := "C:/" + strings.Repeat("d", windowsPathBudget)
	if runtimeIsWindows() {
		if longPathHint(long, "spawnSync esbuild.exe ENOENT") == "" {
			t.Fatal("expected a hint for a long worktree path with ENOENT")
		}
	}
	if longPathHint("C:/short", "ENOENT") != "" || longPathHint(long, "some other failure") != "" {
		t.Fatal("hint must only appear for long paths with ENOENT")
	}
}

func runtimeIsWindows() bool { return runtime.GOOS == "windows" }

func TestIsManifestResolutionFailure(t *testing.T) {
	tests := []struct {
		name   string
		output string
		want   bool
	}{
		// npm resolution failures
		{"npm ETARGET code", "npm error code ETARGET\nnpm error notarget No matching version found for lucide-react@^0.450.0.", true},
		{"npm notarget phrase", "npm ERR! notarget No matching version found for foo@1.0.0", true},
		{"npm E404 registry", "npm error code E404\nnpm error 'my-bad-pkg' is not in this registry.", true},
		{"npm E404 not found GET", "npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/nonexistent - Not found", true},
		{"npm ERESOLVE", "npm error code ERESOLVE\nnpm error ERESOLVE could not resolve dependency", true},
		{"npm EINVALIDTAGNAME", "npm error code EINVALIDTAGNAME\nnpm error Invalid tag name", true},
		{"npm EINVALIDPACKAGENAME", "npm error code EINVALIDPACKAGENAME\nnpm error Invalid package name", true},
		{"npm EJSONPARSE", "npm error code EJSONPARSE\nnpm error Failed to parse package.json", true},

		// pnpm resolution failures
		{"pnpm no matching version", "ERR_PNPM_NO_MATCHING_VERSION No matching version found for foo@^2.0.0", true},
		{"pnpm fetch 404", "ERR_PNPM_FETCH_404 GET https://registry.npmjs.org/foo: Not Found - 404", true},
		{"pnpm peer dep issues", "ERR_PNPM_PEER_DEP_ISSUES Unmet peer dependency", true},
		{"pnpm json parse", "ERR_PNPM_JSON_PARSE Failed to parse package.json", true},

		// yarn resolution failures
		{"yarn couldn't find versions", "error Couldn't find any versions for \"lucide-react\" that matches \"^0.450.0\"", true},
		{"yarn couldn't find package", "error couldn't find package nonexistent on the registry", true},
		{"yarn no candidates found", "YN0001: No candidates found for package foo@1.0.0", true},

		// Environment failures (false)
		{"network ECONNRESET", "npm error code ECONNRESET\nnpm error network connection reset", false},
		{"network ETIMEDOUT", "npm error code ETIMEDOUT\nnpm error network timeout", false},
		{"network ENOTFOUND", "npm error code ENOTFOUND\nnpm error getaddrinfo ENOTFOUND registry.npmjs.org", false},
		{"network EAI_AGAIN", "npm error code EAI_AGAIN\nnpm error DNS lookup failed", false},
		{"auth E401", "npm error code E401\nnpm error 401 Unauthorized - GET https://registry.npmjs.org/private", false},
		{"auth E403", "npm error code E403\nnpm error 403 Forbidden - GET https://registry.npmjs.org/private", false},
		{"lifecycle ELIFECYCLE", "npm error code ELIFECYCLE\nnpm error Failed at postinstall script", false},
		{"lifecycle pnpm script", "ERR_PNPM_EXECUTOR_LIFECYCLE_SCRIPT_FAILED postinstall script failed", false},
		{"filesystem ENOENT", "npm error code ENOENT\nnpm error enoent no such file or directory", false},
		{"filesystem ENOSPC", "npm error code ENOSPC\nnpm error no space left on device", false},

		// Incomplete or non-matching
		{"npm E404 without registry marker", "npm error code E404\nnpm error tarball download failed", false},
		{"generic error", "exit status 1", false},
		{"empty output", "", false},

		// Mixed cases: resolution marker + environment marker -> false (prefer conservative stop)
		{"mixed ETARGET and ECONNRESET", "npm error code ETARGET\nnpm error code ECONNRESET", false},
		{"mixed pnpm version and lifecycle", "ERR_PNPM_NO_MATCHING_VERSION\nERR_PNPM_EXECUTOR_LIFECYCLE_SCRIPT_FAILED", false},
		{"mixed yarn and timeout", "Couldn't find any versions for foo\nETIMEDOUT", false},
		{"mixed ERESOLVE and E401", "code ERESOLVE\ncode E401 Unauthorized", false},
		{"mixed E404 and ENOENT", "code E404\n404 Not Found - GET https://registry.npmjs.org/foo\nENOENT", false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := isManifestResolutionFailure(tt.output)
			if got != tt.want {
				t.Errorf("isManifestResolutionFailure(%q) = %v, want %v", tt.output, got, tt.want)
			}
		})
	}
}

func TestInstallManifestFailureTriggersFixerAndSucceeds(t *testing.T) {
	root := t.TempDir()
	exitFile := filepath.Join(root, "helper_exit")
	if err := os.WriteFile(exitFile, []byte("1\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "package.json"), []byte(`{"dependencies":{"lucide-react":"^0.450.0"}}`), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(root, "node_modules"), 0755); err != nil {
		t.Fatal(err)
	}

	installOut := "npm error code ETARGET\nnpm error notarget No matching version found for lucide-react@^0.450.0.\n"
	install := helperStage("install", installOut, false, "", "APW_HELPER_EXIT_FILE="+exitFile)
	install.Once, install.StampDir, install.OnceInputs = true, "node_modules", []string{"package.json"}

	p := project.Profile{Kind: "node", Stages: []project.Stage{install}}
	engine := NewReflexEngineForProfile(root, 3, p)

	fixerCalls := 0
	var receivedDiags string
	attempts, err := engine.Run(context.Background(), func(ctx context.Context, diags string) error {
		fixerCalls++
		receivedDiags = diags
		// Model repairs package.json and fixes the install command failure
		if err := os.WriteFile(exitFile, []byte("0\n"), 0644); err != nil {
			return err
		}
		return os.WriteFile(filepath.Join(root, "package.json"), []byte(`{"dependencies":{"lucide-react":"^0.451.0"}}`), 0644)
	})

	if err != nil {
		t.Fatalf("engine.Run returned unexpected error: %v", err)
	}
	if fixerCalls != 1 {
		t.Fatalf("expected fixer to be called 1 time, got %d", fixerCalls)
	}
	if !strings.Contains(receivedDiags, "Fix the dependency spec in the manifest") {
		t.Errorf("expected diagnostics hint about manifest fix, got: %s", receivedDiags)
	}
	if !strings.Contains(receivedDiags, "code ETARGET") {
		t.Errorf("expected diagnostics to contain raw output tail, got: %s", receivedDiags)
	}
	if len(attempts) != 2 {
		t.Fatalf("expected 2 attempts, got %d", len(attempts))
	}
	if attempts[0].Result.Passed {
		t.Errorf("attempt 1 should have failed")
	}
	if !attempts[1].Result.Passed {
		t.Errorf("attempt 2 should have passed")
	}
}

func TestInstallManifestFailureExhaustsRetries(t *testing.T) {
	root := t.TempDir()
	exitFile := filepath.Join(root, "helper_exit")
	if err := os.WriteFile(exitFile, []byte("1\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "package.json"), []byte(`{}`), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(root, "node_modules"), 0755); err != nil {
		t.Fatal(err)
	}

	installOut := "npm error code ETARGET\nnpm error notarget No matching version found for foo@1.0.0\n"
	install := helperStage("install", installOut, false, "", "APW_HELPER_EXIT_FILE="+exitFile)
	install.Once, install.StampDir, install.OnceInputs = true, "node_modules", []string{"package.json"}

	p := project.Profile{Kind: "node", Stages: []project.Stage{install}}
	engine := NewReflexEngineForProfile(root, 2, p)

	fixerCalls := 0
	attempts, err := engine.Run(context.Background(), func(ctx context.Context, diags string) error {
		fixerCalls++
		return nil // no-op fix; still fails
	})

	if err != nil {
		t.Fatalf("exhausting retries on manifest resolution failure should return nil error, got: %v", err)
	}
	if fixerCalls != 2 {
		t.Errorf("expected fixer called 2 times, got %d", fixerCalls)
	}
	if len(attempts) != 3 {
		t.Fatalf("expected 3 attempts (1 initial + 2 retries), got %d", len(attempts))
	}
	for i, a := range attempts {
		if a.Result.Passed {
			t.Errorf("attempt %d should not have passed", i+1)
		}
	}
}

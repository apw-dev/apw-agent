package executor

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/apiwat/apw-agent/internal/architect"
	"github.com/apiwat/apw-agent/internal/project"
	"github.com/apiwat/apw-agent/internal/provider/mock"
	"github.com/apiwat/apw-agent/internal/surgeon"
)

func TestHelperProcess(t *testing.T) {
	if target := os.Getenv("APW_HELPER_WRITE_FILE"); target != "" {
		_ = os.MkdirAll(filepath.Dir(target), 0755)
		_ = os.WriteFile(target, []byte(os.Getenv("APW_HELPER_WRITE_CONTENT")), 0644)
		os.Exit(0)
	}
}

func fixPerms(dir string) {
	_ = filepath.Walk(dir, func(p string, info os.FileInfo, err error) error {
		if err == nil {
			_ = os.Chmod(p, 0666)
		}
		return nil
	})
}

func buildOutputFixture(t *testing.T, taskID string) (string, *surgeon.Worktree, PlanCheckpoint) {
	t.Helper()
	ws := t.TempDir()
	t.Cleanup(func() { fixPerms(ws) })
	files := map[string]string{
		"go.mod":      "module example.com/buildoutput\n\ngo 1.24\n",
		"src/main.ts": "console.log('original');\n",
	}
	for path, content := range files {
		fullPath := filepath.Join(ws, filepath.FromSlash(path))
		if err := os.MkdirAll(filepath.Dir(fullPath), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(fullPath, []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}
	for _, args := range [][]string{
		{"init"}, {"config", "user.name", "Test"}, {"config", "user.email", "test@example.com"},
		{"config", "commit.gpgsign", "false"}, {"config", "core.autocrlf", "false"},
		{"add", "."}, {"commit", "-m", "fixture"},
	} {
		cmd := exec.Command("git", args...)
		cmd.Dir = ws
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v (%s)", args, err, out)
		}
	}
	wt, err := surgeon.CreateWorktree(context.Background(), ws, surgeon.WorktreeOptions{TaskID: taskID})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		fixPerms(wt.Path)
		_ = wt.Cleanup(context.Background())
	})

	plan := &architect.ExecutionPlan{
		PlanID: "plan-" + taskID, TaskID: taskID, Objective: "Update main.ts",
		Subtasks: []architect.Subtask{
			{ID: "one", Action: architect.ActionPatch, TargetFile: "src/main.ts", Instruction: "Update main.ts"},
		},
		AcceptanceCriteria: []string{"main.ts updated"},
		Checks: []architect.AcceptanceCheck{
			{Criterion: "main.ts updated", Kind: "contains", File: "src/main.ts", Value: "updated"},
		},
	}
	// Step 1 already completed in the isolated worktree:
	if err := os.WriteFile(filepath.Join(wt.Path, "src", "main.ts"), []byte("console.log('updated');\n"), 0644); err != nil {
		t.Fatal(err)
	}
	cp := PlanCheckpoint{
		PlanID: plan.PlanID, TaskID: plan.TaskID, LastSuccessStep: 1, TotalSteps: 1,
		WorktreeBranch: wt.Branch, WorktreePath: wt.Path, ModifiedFiles: []string{"src/main.ts"}, Plan: plan,
	}
	if err := SaveCheckpoint(ws, cp); err != nil {
		t.Fatal(err)
	}
	return ws, wt, cp
}

func TestPipeline_IgnoresUntrackedBuildOutputDuringVerification(t *testing.T) {
	ws, wt, cp := buildOutputFixture(t, "build-output-pass")
	mp := mock.New()
	ex := New(ws, mp, mp, "arch", "reflex", 1)
	ex.Trusted = true
	ex.VerifyOverride = []project.Stage{
		{
			Name:    "build",
			Command: []string{os.Args[0], "-test.run=^TestHelperProcess$"},
			Env: []string{
				"APW_HELPER_WRITE_FILE=dist/assets/x.js",
				"APW_HELPER_WRITE_CONTENT=console.log('built');",
			},
		},
	}

	report, err := ex.runPreparedPlan(context.Background(), cp.Plan, wt, len(cp.Plan.Subtasks), cp.ModifiedFiles, "Test build output")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !report.Passed {
		t.Fatalf("task should have passed, but failed with summary: %s", report.Summary)
	}

	// 1. Warning must be present in report.Warnings
	foundWarning := false
	for _, w := range report.Warnings {
		if strings.Contains(w, "Ignored 1 generated build-output file(s) created during verification (e.g. dist/assets/x.js)") {
			foundWarning = true
			break
		}
	}
	if !foundWarning {
		t.Errorf("expected warning in report.Warnings, got: %v", report.Warnings)
	}

	// 2. Warning must also be present in report.Summary
	if !strings.Contains(report.Summary, "Ignored 1 generated build-output file(s) created during verification (e.g. dist/assets/x.js)") {
		t.Errorf("expected warning in report.Summary, got: %s", report.Summary)
	}

	// 3. report.Diff must not mention dist/
	if strings.Contains(report.Diff, "dist/") || strings.Contains(report.Diff, "dist\\") {
		t.Errorf("report.Diff should not mention dist, got:\n%s", report.Diff)
	}

	// 4. report.ModifiedFiles must only contain planned files (src/main.ts) and not dist/
	for _, f := range report.ModifiedFiles {
		if strings.HasPrefix(filepath.ToSlash(f), "dist/") {
			t.Errorf("report.ModifiedFiles should not contain dist files, got: %v", report.ModifiedFiles)
		}
	}
}

func TestPipeline_FailsOnUnplannedSourceChange(t *testing.T) {
	ws, wt, cp := buildOutputFixture(t, "build-output-fail")
	mp := mock.New()
	ex := New(ws, mp, mp, "arch", "reflex", 1)
	ex.Trusted = true
	ex.VerifyOverride = []project.Stage{
		{
			Name:    "write-other-src",
			Command: []string{os.Args[0], "-test.run=^TestHelperProcess$"},
			Env: []string{
				"APW_HELPER_WRITE_FILE=src/other.ts",
				"APW_HELPER_WRITE_CONTENT=console.log('unplanned');",
			},
		},
	}

	report, err := ex.runPreparedPlan(context.Background(), cp.Plan, wt, len(cp.Plan.Subtasks), cp.ModifiedFiles, "Test unplanned src")
	if err == nil {
		t.Fatal("expected error on unplanned src change, got nil")
	}
	if !strings.Contains(err.Error(), "unplanned worktree change") {
		t.Fatalf("expected unplanned worktree change error, got: %v", err)
	}
	if report != nil && report.Passed {
		t.Fatal("task should not have passed")
	}
}

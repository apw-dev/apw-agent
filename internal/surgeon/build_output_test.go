package surgeon

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func fixPerms(dir string) {
	_ = filepath.Walk(dir, func(p string, info os.FileInfo, err error) error {
		if err == nil {
			_ = os.Chmod(p, 0666)
		}
		return nil
	})
}

func TestWorktree_IsUntrackedBuildOutput(t *testing.T) {
	repoDir := initTestGitRepo(t)
	t.Cleanup(func() { fixPerms(repoDir) })
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	// 1. Commit a tracked file under dist/ so we can test tracked dist file behavior.
	trackedDist := filepath.Join(repoDir, "dist", "tracked.js")
	if err := os.MkdirAll(filepath.Dir(trackedDist), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(trackedDist, []byte("console.log('tracked');\n"), 0644); err != nil {
		t.Fatal(err)
	}
	gitRun := func(args ...string) {
		t.Helper()
		if _, err := gitOutput(ctx, repoDir, args...); err != nil {
			t.Fatalf("git %v failed: %v", args, err)
		}
	}
	gitRun("add", "dist/tracked.js")
	gitRun("commit", "-m", "add tracked dist file")

	// 2. Create an untracked file under dist/ before baseline snapshot,
	// to test that a file present in Baseline returns false.
	baselineDist := filepath.Join(repoDir, "dist", "baseline.js")
	if err := os.WriteFile(baselineDist, []byte("console.log('baseline');\n"), 0644); err != nil {
		t.Fatal(err)
	}

	opts := WorktreeOptions{
		TaskID:         "test-task-build-output",
		SyncDirtyFiles: false,
	}

	wt, err := CreateWorktree(ctx, repoDir, opts)
	if err != nil {
		t.Fatalf("CreateWorktree failed: %v", err)
	}
	defer wt.Cleanup(ctx)

	// Verify baseline.js is indeed present in wt.Baseline
	if _, ok := wt.Baseline[filepath.Clean(filepath.FromSlash("dist/baseline.js"))]; !ok {
		t.Fatalf("expected dist/baseline.js in wt.Baseline")
	}

	// a) untracked dist/a.js created after baseline -> true
	untrackedDist := filepath.Join(wt.Path, "dist", "a.js")
	if err := os.WriteFile(untrackedDist, []byte("console.log('dist a');\n"), 0644); err != nil {
		t.Fatal(err)
	}

	// b) tracked (committed) dist/tracked.js modified -> false
	wtTrackedDist := filepath.Join(wt.Path, "dist", "tracked.js")
	if err := os.WriteFile(wtTrackedDist, []byte("console.log('modified tracked');\n"), 0644); err != nil {
		t.Fatal(err)
	}

	// c) src/a.js untracked -> false
	untrackedSrc := filepath.Join(wt.Path, "src", "a.js")
	if err := os.MkdirAll(filepath.Dir(untrackedSrc), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(untrackedSrc, []byte("console.log('src a');\n"), 0644); err != nil {
		t.Fatal(err)
	}

	// d) file under dist/ that existed in Baseline -> false
	// dist/baseline.js

	// e) nested packages/web/dist/x.js -> true
	nestedDist := filepath.Join(wt.Path, "packages", "web", "dist", "x.js")
	if err := os.MkdirAll(filepath.Dir(nestedDist), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(nestedDist, []byte("console.log('nested');\n"), 0644); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name string
		path string
		want bool
	}{
		{"untracked dist/a.js created after baseline", "dist/a.js", true},
		{"tracked (committed) dist/tracked.js modified", "dist/tracked.js", false},
		{"src/a.js untracked", "src/a.js", false},
		{"file under dist/ that existed in Baseline", "dist/baseline.js", false},
		{"nested packages/web/dist/x.js", "packages/web/dist/x.js", true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := wt.IsUntrackedBuildOutput(ctx, tc.path)
			if err != nil {
				t.Fatalf("unexpected error for %s: %v", tc.path, err)
			}
			if got != tc.want {
				t.Errorf("IsUntrackedBuildOutput(%q) = %v, want %v", tc.path, got, tc.want)
			}
		})
	}

	// f) a file literally named dist (no dir) -> false
	// Test in a separate worktree where dist is not a directory.
	repoDir2 := initTestGitRepo(t)
	t.Cleanup(func() { fixPerms(repoDir2) })
	wt2, err := CreateWorktree(ctx, repoDir2, WorktreeOptions{TaskID: "test-task-literal-dist"})
	if err != nil {
		t.Fatalf("CreateWorktree failed: %v", err)
	}
	defer wt2.Cleanup(ctx)

	literalDistFile := filepath.Join(wt2.Path, "dist")
	if err := os.WriteFile(literalDistFile, []byte("file named dist\n"), 0644); err != nil {
		t.Fatal(err)
	}

	t.Run("a file literally named dist (no dir)", func(t *testing.T) {
		got, err := wt2.IsUntrackedBuildOutput(ctx, "dist")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got != false {
			t.Errorf("IsUntrackedBuildOutput('dist') = %v, want false", got)
		}
	})
}

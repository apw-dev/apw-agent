package surgeon

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func fixPerms(dir string) {
	_ = filepath.Walk(dir, func(p string, info os.FileInfo, err error) error {
		if err == nil {
			mode := os.FileMode(0666)
			if info.IsDir() {
				mode = 0777 // Without the x bit Unix cannot enter the directory to remove it.
			}
			_ = os.Chmod(p, mode)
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

func TestWorktree_SplitUntrackedBuildOutput(t *testing.T) {
	repoDir := initTestGitRepo(t)
	t.Cleanup(func() { fixPerms(repoDir) })
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	// 1. Commit a tracked file under dist/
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

	// 2. Baseline dist file
	baselineDist := filepath.Join(repoDir, "dist", "baseline.js")
	if err := os.WriteFile(baselineDist, []byte("console.log('baseline');\n"), 0644); err != nil {
		t.Fatal(err)
	}

	opts := WorktreeOptions{
		TaskID:         "test-task-split-build-output",
		SyncDirtyFiles: false,
	}
	wt, err := CreateWorktree(ctx, repoDir, opts)
	if err != nil {
		t.Fatalf("CreateWorktree failed: %v", err)
	}
	defer wt.Cleanup(ctx)

	// Untracked dist file
	untrackedDist := filepath.Join(wt.Path, "dist", "a.js")
	if err := os.WriteFile(untrackedDist, []byte("console.log('dist a');\n"), 0644); err != nil {
		t.Fatal(err)
	}

	// Tracked dist file modified
	wtTrackedDist := filepath.Join(wt.Path, "dist", "tracked.js")
	if err := os.WriteFile(wtTrackedDist, []byte("console.log('modified tracked');\n"), 0644); err != nil {
		t.Fatal(err)
	}

	// Untracked src file
	untrackedSrc := filepath.Join(wt.Path, "src", "a.js")
	if err := os.MkdirAll(filepath.Dir(untrackedSrc), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(untrackedSrc, []byte("console.log('src a');\n"), 0644); err != nil {
		t.Fatal(err)
	}

	// Nested untracked dist file
	nestedDist := filepath.Join(wt.Path, "packages", "web", "dist", "x.js")
	if err := os.MkdirAll(filepath.Dir(nestedDist), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(nestedDist, []byte("console.log('nested');\n"), 0644); err != nil {
		t.Fatal(err)
	}

	// Mixed list test
	t.Run("mixed list partition", func(t *testing.T) {
		input := []string{
			"dist/a.js",
			"dist/tracked.js",
			"src/a.js",
			"dist/baseline.js",
			"packages/web/dist/x.js",
		}
		buildOutput, rest, err := wt.SplitUntrackedBuildOutput(ctx, input)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		wantBuildOutput := []string{"dist/a.js", "packages/web/dist/x.js"}
		wantRest := []string{"dist/tracked.js", "src/a.js", "dist/baseline.js"}
		if !reflect.DeepEqual(buildOutput, wantBuildOutput) {
			t.Errorf("buildOutput = %v, want %v", buildOutput, wantBuildOutput)
		}
		if !reflect.DeepEqual(rest, wantRest) {
			t.Errorf("rest = %v, want %v", rest, wantRest)
		}
	})

	// Performance test with 2,000 untracked dist paths
	t.Run("performance 2000 untracked dist paths completes under 5s", func(t *testing.T) {
		paths2000 := make([]string, 2000)
		for i := 0; i < 2000; i++ {
			paths2000[i] = fmt.Sprintf("dist/sub/generated_%d.js", i)
		}
		start := time.Now()
		bo, rest, err := wt.SplitUntrackedBuildOutput(ctx, paths2000)
		elapsed := time.Since(start)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(bo) != 2000 {
			t.Fatalf("expected 2000 buildOutput items, got %d", len(bo))
		}
		if len(rest) != 0 {
			t.Fatalf("expected 0 rest items, got %d", len(rest))
		}
		if elapsed > 5*time.Second {
			t.Fatalf("SplitUntrackedBuildOutput for 2,000 paths took %v, want < 5s", elapsed)
		}
	})
}

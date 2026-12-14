package process

import (
	"context"
	"errors"
	"io"
	"os/exec"
	"sync"
	"time"
)

// Buffer bounds memory use without blocking a noisy subprocess.
type Buffer struct {
	mu        sync.Mutex
	data      []byte
	Limit     int
	truncated bool
}

func (b *Buffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	limit := b.Limit
	if limit <= 0 {
		limit = 1024 * 1024
	}
	n := len(p)
	remain := limit - len(b.data)
	if remain > 0 {
		if remain > n {
			remain = n
		}
		b.data = append(b.data, p[:remain]...)
	}
	if remain < n {
		b.truncated = true
	}
	return n, nil
}
func (b *Buffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	s := string(b.data)
	if b.truncated {
		s += "\n[output truncated]"
	}
	return s
}

func (b *Buffer) Truncated() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.truncated
}

// Limits restricts a sandboxed process tree. They are enforced through the Windows job object;
// other platforms rely on the sandbox wrapper (bubblewrap or Docker) instead.
type Limits struct {
	// MemoryBytes caps the committed memory of the whole job; 0 means unlimited.
	MemoryBytes uint64
	// RestrictUI denies desktop, clipboard, global atom and foreign USER handle access.
	RestrictUI bool
}

// Run owns a process group/job until exit. Cancel and normal parent exit kill descendants.
func Run(ctx context.Context, cmd *exec.Cmd) error {
	return RunLimited(ctx, cmd, Limits{})
}

// RunLimited is Run with additional job limits. A SysProcAttr already set on cmd (for example a
// restricted Windows token) is kept.
func RunLimited(ctx context.Context, cmd *exec.Cmd, limits Limits) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	job, err := prepare(cmd, limits)
	if err != nil {
		return err
	}
	defer job.close()
	cmd.Cancel = func() error { return job.kill(cmd) }
	cmd.WaitDelay = 2 * time.Second
	if err := cmd.Start(); err != nil {
		return err
	}
	if err := job.attach(cmd); err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		return err
	}
	err = cmd.Wait()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return err
}

// Job owns a long-running subprocess and its OS process-group/job handle so callers can
// wait asynchronously while guaranteeing descendants terminate on Kill, Close, or parent exit.
type Job struct {
	mu     sync.Mutex
	cmd    *exec.Cmd
	inner  *processJob
	closed bool
}

// StartInJob prepares cmd inside a job/process group (with HideWindow on Windows), starts it,
// and attaches it before resuming so descendants terminate on Kill, Close, or parent exit.
func StartInJob(cmd *exec.Cmd) (*Job, error) {
	if cmd == nil {
		return nil, errors.New("process: cmd is nil")
	}
	inner, err := prepare(cmd, Limits{})
	if err != nil {
		return nil, err
	}
	j := &Job{cmd: cmd, inner: inner}
	if cmd.WaitDelay == 0 {
		cmd.WaitDelay = 2 * time.Second
	}
	if err := cmd.Start(); err != nil {
		inner.close()
		return nil, err
	}
	if err := inner.attach(cmd); err != nil {
		_ = inner.kill(cmd)
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		inner.close()
		return nil, err
	}
	return j, nil
}

// Kill terminates the job/process group without releasing the job handle.
func (j *Job) Kill() error {
	if j == nil {
		return nil
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.closed || j.inner == nil {
		return nil
	}
	return j.inner.kill(j.cmd)
}

// Close terminates the job/process group if still active and releases the underlying job handle.
func (j *Job) Close() error {
	if j == nil {
		return nil
	}
	j.mu.Lock()
	if j.closed {
		j.mu.Unlock()
		return nil
	}
	j.closed = true
	inner := j.inner
	cmd := j.cmd
	if inner != nil {
		_ = inner.kill(cmd)
	}
	j.mu.Unlock()
	if inner != nil {
		inner.close()
	}
	return nil
}

var _ io.Writer = (*Buffer)(nil)

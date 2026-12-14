//go:build !windows

package mcpserver

import (
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
	"time"
)

func inspectTunnelPID(pid int) (bool, string) {
	if pid <= 0 || pid == os.Getpid() {
		return false, ""
	}
	if err := syscall.Kill(pid, 0); err != nil && err != syscall.EPERM {
		return false, ""
	}
	if target, err := os.Readlink(fmt.Sprintf("/proc/%d/exe", pid)); err == nil && target != "" {
		return true, target
	}
	if out, err := exec.Command("ps", "-p", strconv.Itoa(pid), "-o", "comm=").Output(); err == nil {
		if comm := strings.TrimSpace(string(out)); comm != "" {
			return true, comm
		}
	}
	return true, ""
}

func terminateTunnelPID(pid int) error {
	if pid <= 0 || pid == os.Getpid() {
		return nil
	}
	alive, exe := inspectTunnelPID(pid)
	if !alive || !isCloudflaredExe(exe) {
		return nil
	}
	if err := syscall.Kill(pid, syscall.SIGTERM); err != nil {
		if err == syscall.ESRCH {
			return nil
		}
		return err
	}
	deadline := time.Now().Add(1500 * time.Millisecond)
	for time.Now().Before(deadline) {
		if err := syscall.Kill(pid, 0); err == syscall.ESRCH {
			return nil
		}
		time.Sleep(50 * time.Millisecond)
	}
	if err := syscall.Kill(pid, syscall.SIGKILL); err != nil && err != syscall.ESRCH {
		return err
	}
	return nil
}

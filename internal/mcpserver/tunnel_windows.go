//go:build windows

package mcpserver

import (
	"os"

	"golang.org/x/sys/windows"
)

func inspectTunnelPID(pid int) (bool, string) {
	if pid <= 0 || pid == os.Getpid() {
		return false, ""
	}
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION|windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		return false, ""
	}
	defer windows.CloseHandle(h)

	if ev, waitErr := windows.WaitForSingleObject(h, 0); waitErr != nil || ev == windows.WAIT_OBJECT_0 {
		return false, ""
	}

	buf := make([]uint16, windows.MAX_LONG_PATH)
	size := uint32(len(buf))
	if err := windows.QueryFullProcessImageName(h, 0, &buf[0], &size); err != nil {
		return true, ""
	}
	return true, windows.UTF16ToString(buf[:size])
}

func terminateTunnelPID(pid int) error {
	if pid <= 0 || pid == os.Getpid() {
		return nil
	}
	h, err := windows.OpenProcess(
		windows.PROCESS_QUERY_LIMITED_INFORMATION|windows.SYNCHRONIZE|windows.PROCESS_TERMINATE,
		false,
		uint32(pid),
	)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(h)

	if ev, waitErr := windows.WaitForSingleObject(h, 0); waitErr == nil && ev == windows.WAIT_OBJECT_0 {
		return nil
	}

	buf := make([]uint16, windows.MAX_LONG_PATH)
	size := uint32(len(buf))
	if err := windows.QueryFullProcessImageName(h, 0, &buf[0], &size); err != nil {
		return err
	}
	if !isCloudflaredExe(windows.UTF16ToString(buf[:size])) {
		return nil
	}
	if err := windows.TerminateProcess(h, 1); err != nil {
		if ev2, waitErr2 := windows.WaitForSingleObject(h, 0); waitErr2 == nil && ev2 == windows.WAIT_OBJECT_0 {
			return nil
		}
		return err
	}
	_, _ = windows.WaitForSingleObject(h, 2000)
	return nil
}

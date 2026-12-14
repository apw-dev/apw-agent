//go:build desktop && windows

package main

import (
	"os/exec"
	"syscall"

	"golang.org/x/sys/windows"
)

func startDetachedInstaller(installerPath string, args []string) error {
	cmd := exec.Command(installerPath, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{
		CreationFlags: windows.DETACHED_PROCESS | windows.CREATE_NEW_PROCESS_GROUP,
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	if cmd.Process != nil {
		_ = cmd.Process.Release()
	}
	return nil
}

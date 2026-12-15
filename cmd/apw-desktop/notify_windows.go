//go:build desktop && windows

package main

import (
	"os"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	shell32                 = windows.NewLazySystemDLL("shell32.dll")
	procShellNotifyIconW    = shell32.NewProc("Shell_NotifyIconW")
	procGetForegroundWindow = user32.NewProc("GetForegroundWindow")
)

const (
	nimAdd        = 0x00000000
	nimModify     = 0x00000001
	nimDelete     = 0x00000002
	nimSetVersion = 0x00000004

	nifIcon = 0x00000002
	nifTip  = 0x00000004
	nifInfo = 0x00000010

	niifInfo             = 0x00000001
	niifRespectQuietTime = 0x00000080

	notifyIconVersion4 = 4
	approvalNotifyUID  = 0x41505701
)

type notifyIconDataW struct {
	cbSize           uint32
	hWnd             uintptr
	uID              uint32
	uFlags           uint32
	uCallbackMessage uint32
	hIcon            uintptr
	szTip            [128]uint16
	dwState          uint32
	dwStateMask      uint32
	szInfo           [256]uint16
	uTimeoutOrVer    uint32
	szInfoTitle      [64]uint16
	dwInfoFlags      uint32
	guidItem         windows.GUID
	hBalloonIcon     uintptr
}

var (
	notifyWinMu    sync.Mutex
	notifyIconHWND uintptr
	notifyIconRes  uintptr
)

func isAppWindowFocused() bool {
	h, ok := mainWindow()
	if !ok || isMinimised(h) {
		return false
	}
	fg, _, _ := procGetForegroundWindow.Call()
	if fg == 0 {
		return false
	}
	if fg == h {
		return true
	}
	var pid uint32
	procGetWindowThreadProcessId.Call(fg, uintptr(unsafe.Pointer(&pid)))
	return int(pid) == os.Getpid()
}

func showApprovalBalloon(title, body string) bool {
	h, ok := mainWindow()
	if !ok || h == 0 {
		return false
	}

	notifyWinMu.Lock()
	defer notifyWinMu.Unlock()

	if notifyIconRes == 0 {
		notifyIconRes = iconFromEmbeddedICO(32)
	}

	var nid notifyIconDataW
	nid.cbSize = uint32(unsafe.Sizeof(nid))
	nid.hWnd = h
	nid.uID = approvalNotifyUID
	nid.uFlags = nifTip | nifInfo
	if notifyIconRes != 0 {
		nid.uFlags |= nifIcon
		nid.hIcon = notifyIconRes
		nid.hBalloonIcon = notifyIconRes
	}
	copyUTF16Z(nid.szTip[:], "APW Desktop")
	copyUTF16Z(nid.szInfoTitle[:], title)
	copyUTF16Z(nid.szInfo[:], body)
	nid.dwInfoFlags = niifInfo | niifRespectQuietTime

	if notifyIconHWND == h {
		if ret, _, _ := procShellNotifyIconW.Call(nimModify, uintptr(unsafe.Pointer(&nid))); ret != 0 {
			return true
		}
	}

	// Clean up any stale tray handle from a recreated HWND before adding the new one.
	if notifyIconHWND != 0 && notifyIconHWND != h {
		var old notifyIconDataW
		old.cbSize = uint32(unsafe.Sizeof(old))
		old.hWnd = notifyIconHWND
		old.uID = approvalNotifyUID
		_, _, _ = procShellNotifyIconW.Call(nimDelete, uintptr(unsafe.Pointer(&old)))
		notifyIconHWND = 0
	}

	ret, _, _ := procShellNotifyIconW.Call(nimAdd, uintptr(unsafe.Pointer(&nid)))
	if ret == 0 {
		return false
	}
	notifyIconHWND = h
	nid.uTimeoutOrVer = notifyIconVersion4
	_, _, _ = procShellNotifyIconW.Call(nimSetVersion, uintptr(unsafe.Pointer(&nid)))
	return true
}

func cleanupApprovalBalloon() {
	notifyWinMu.Lock()
	defer notifyWinMu.Unlock()
	if notifyIconHWND == 0 {
		return
	}
	var nid notifyIconDataW
	nid.cbSize = uint32(unsafe.Sizeof(nid))
	nid.hWnd = notifyIconHWND
	nid.uID = approvalNotifyUID
	_, _, _ = procShellNotifyIconW.Call(nimDelete, uintptr(unsafe.Pointer(&nid)))
	notifyIconHWND = 0
}

func copyUTF16Z(dst []uint16, s string) {
	if len(dst) == 0 {
		return
	}
	utf16, err := windows.UTF16FromString(s)
	if err != nil {
		dst[0] = 0
		return
	}
	// UTF16FromString appends a trailing NUL; keep room for NUL even when truncating.
	limit := len(dst) - 1
	n := len(utf16) - 1
	if n > limit {
		n = limit
	}
	if n > 0 {
		copy(dst[:n], utf16[:n])
	}
	dst[n] = 0
}

//go:build !desktop || !windows

package main

func isAppWindowFocused() bool             { return false }
func showApprovalBalloon(_, _ string) bool { return false }
func cleanupApprovalBalloon()              {}

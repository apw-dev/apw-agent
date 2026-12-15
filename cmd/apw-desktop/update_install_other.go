//go:build desktop && !windows

package main

import (
	"errors"

	"github.com/apw-dev/apw-agent/internal/update"
)

func startDetachedInstaller(string, []string) error {
	return &update.CodedError{Code: update.ErrCodeNotSupported, Err: errors.New("not supported")}
}

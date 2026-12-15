package mcpserver

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/apw-dev/apw-agent/internal/surgeon"
)

const tunnelPIDFileName = "cloudflared.pids"

type tunnelPIDInspector func(pid int) (alive bool, exeName string)
type tunnelPIDTerminator func(pid int) error

func tunnelPIDFilePath(configPath string) string {
	clean := strings.TrimSpace(configPath)
	if clean == "" {
		return ""
	}
	return filepath.Join(filepath.Dir(clean), tunnelPIDFileName)
}

func baseProcessName(exePath string) string {
	p := strings.TrimSpace(exePath)
	p = strings.TrimSuffix(p, " (deleted)")
	if idx := strings.LastIndexAny(p, `/\`); idx >= 0 {
		p = p[idx+1:]
	}
	return strings.TrimSpace(p)
}

func isCloudflaredExe(exePath string) bool {
	base := baseProcessName(exePath)
	return strings.EqualFold(base, "cloudflared.exe") || strings.EqualFold(base, "cloudflared")
}

func normalizeTunnelPIDs(pids []int) []int {
	if len(pids) == 0 {
		return nil
	}
	seen := make(map[int]bool, len(pids))
	out := make([]int, 0, len(pids))
	for _, pid := range pids {
		if pid <= 0 || seen[pid] {
			continue
		}
		seen[pid] = true
		out = append(out, pid)
	}
	return out
}

func readTunnelPIDFile(path string) ([]int, error) {
	if strings.TrimSpace(path) == "" {
		return nil, nil
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	trimmed := strings.TrimSpace(string(data))
	if trimmed == "" {
		return nil, nil
	}
	var pids []int
	if err := json.Unmarshal([]byte(trimmed), &pids); err != nil {
		return nil, err
	}
	return normalizeTunnelPIDs(pids), nil
}

func writeTunnelPIDFile(path string, pids []int) error {
	if strings.TrimSpace(path) == "" {
		return nil
	}
	normalized := normalizeTunnelPIDs(pids)
	if normalized == nil {
		normalized = []int{}
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	data, err := json.Marshal(normalized)
	if err != nil {
		return err
	}
	data = append(data, '\n')
	return surgeon.WriteFileAtomic(path, data, 0o600)
}

func addTunnelPIDToFile(path string, pid int) error {
	if strings.TrimSpace(path) == "" || pid <= 0 {
		return nil
	}
	pids, err := readTunnelPIDFile(path)
	if err != nil {
		// Replace corrupt PID file instead of blocking new tunnel starts.
		pids = nil
	}
	for _, existing := range pids {
		if existing == pid {
			return nil
		}
	}
	pids = append(pids, pid)
	return writeTunnelPIDFile(path, pids)
}

func removeTunnelPIDFromFile(path string, pid int) error {
	if strings.TrimSpace(path) == "" || pid <= 0 {
		return nil
	}
	pids, err := readTunnelPIDFile(path)
	if err != nil || len(pids) == 0 {
		return nil
	}
	filtered := make([]int, 0, len(pids))
	changed := false
	for _, existing := range pids {
		if existing == pid {
			changed = true
			continue
		}
		filtered = append(filtered, existing)
	}
	if !changed {
		return nil
	}
	return writeTunnelPIDFile(path, filtered)
}

func cleanupOrphanTunnelPIDs(
	path string,
	selfPID int,
	inspect tunnelPIDInspector,
	terminate tunnelPIDTerminator,
) error {
	if strings.TrimSpace(path) == "" {
		return nil
	}
	pids, err := readTunnelPIDFile(path)
	if err != nil {
		return writeTunnelPIDFile(path, nil)
	}
	if len(pids) == 0 {
		return nil
	}

	remaining := make([]int, 0, len(pids))
	for _, pid := range pids {
		if pid <= 0 || pid == selfPID {
			continue
		}
		if inspect == nil {
			continue
		}
		alive, exeName := inspect(pid)
		if !alive || !isCloudflaredExe(exeName) {
			continue
		}
		if terminate != nil {
			if err := terminate(pid); err != nil {
				remaining = append(remaining, pid)
			}
		}
	}
	return writeTunnelPIDFile(path, remaining)
}

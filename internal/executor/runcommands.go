package executor

import (
	"bufio"
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"

	"github.com/apiwat/apw-agent/internal/architect"
)

const (
	rejectedShellChars = ";;|&><`$(){}\r\n"
	maxCommandLength   = 200
)

// ValidateRunCommands filters and validates AI-proposed run commands against the target root directory.
// Invalid commands or commands with targets missing from the worktree/workspace are dropped.
func ValidateRunCommands(root string, cmds []architect.RunCommand) []architect.RunCommand {
	if strings.TrimSpace(root) == "" || len(cmds) == 0 {
		return nil
	}
	cleanRoot := filepath.Clean(root)

	var valid []architect.RunCommand
	for _, cmd := range cmds {
		cmdText := strings.TrimSpace(cmd.Command)
		if cmdText == "" || len(cmdText) > maxCommandLength {
			continue
		}
		if strings.ContainsAny(cmdText, rejectedShellChars) {
			continue
		}

		// Validate Dir
		targetDir := cleanRoot
		cleanDir := strings.TrimSpace(cmd.Dir)
		if cleanDir != "" {
			cleanRel := filepath.Clean(filepath.FromSlash(cleanDir))
			if filepath.IsAbs(cleanRel) || !filepath.IsLocal(cleanRel) || cleanRel == "." || strings.HasPrefix(cleanRel, "..") {
				continue
			}
			targetDir = filepath.Join(cleanRoot, cleanRel)
			fi, err := os.Stat(targetDir)
			if err != nil || !fi.IsDir() {
				continue
			}
		}

		if !isCommandAllowed(targetDir, cmdText) {
			continue
		}

		kind := strings.ToLower(strings.TrimSpace(cmd.Kind))
		switch kind {
		case "app", "dev", "preview", "build", "test":
		default:
			kind = "dev"
		}

		port := cmd.Port
		if kind == "build" || kind == "test" || port < 1 || port > 65535 {
			port = 0
		}

		valid = append(valid, architect.RunCommand{
			Command: cmdText,
			Purpose: strings.TrimSpace(cmd.Purpose),
			Kind:    kind,
			Port:    port,
			Dir:     cleanDir,
		})
	}
	return valid
}

func isCommandAllowed(targetDir, cmdText string) bool {
	tokens := strings.Fields(cmdText)
	if len(tokens) == 0 {
		return false
	}

	first := tokens[0]
	switch first {
	case "npm":
		var script string
		if len(tokens) >= 3 && tokens[1] == "run" {
			script = tokens[2]
		} else if len(tokens) >= 2 && tokens[1] == "start" {
			script = "start"
		} else if len(tokens) >= 2 && tokens[1] == "test" {
			script = "test"
		} else {
			return false
		}
		if !packageHasScript(targetDir, script) {
			return false
		}
		if script == "tauri" && !hasTauriConfig(targetDir) {
			return false
		}
		return true

	case "pnpm", "yarn":
		var script string
		if len(tokens) >= 3 && tokens[1] == "run" {
			script = tokens[2]
		} else if len(tokens) >= 2 && tokens[1] != "run" {
			script = tokens[1]
		} else {
			return false
		}
		if !packageHasScript(targetDir, script) {
			return false
		}
		if script == "tauri" && !hasTauriConfig(targetDir) {
			return false
		}
		return true

	case "bun":
		if len(tokens) < 3 || tokens[1] != "run" {
			return false
		}
		script := tokens[2]
		if !packageHasScript(targetDir, script) {
			return false
		}
		if script == "tauri" && !hasTauriConfig(targetDir) {
			return false
		}
		return true

	case "npx":
		if len(tokens) >= 2 && tokens[1] == "tauri" {
			return hasTauriConfig(targetDir)
		}
		return false

	case "cargo":
		if len(tokens) < 2 {
			return false
		}
		sub := tokens[1]
		if sub != "run" && sub != "build" && sub != "test" && sub != "tauri" {
			return false
		}
		if strings.Contains(cmdText, "--manifest-path") {
			return fileExists(filepath.Join(targetDir, "src-tauri", "Cargo.toml")) || fileExists(filepath.Join(targetDir, "Cargo.toml"))
		}
		return fileExists(filepath.Join(targetDir, "Cargo.toml"))

	case "go":
		if len(tokens) < 2 {
			return false
		}
		sub := tokens[1]
		if sub != "run" && sub != "test" && sub != "build" {
			return false
		}
		return fileExists(filepath.Join(targetDir, "go.mod"))

	case "python":
		if len(tokens) >= 3 && tokens[1] == "-m" {
			return hasPythonProject(targetDir)
		}
		return false

	case "uv":
		if len(tokens) >= 2 && tokens[1] == "run" {
			return hasPythonProject(targetDir)
		}
		return false

	case "pytest":
		return hasPythonProject(targetDir)

	case "make":
		if len(tokens) < 2 {
			return false
		}
		target := tokens[1]
		return hasMakefileTarget(targetDir, target)

	case "docker":
		if len(tokens) < 3 || tokens[1] != "compose" {
			return false
		}
		hasUp := false
		for _, tok := range tokens[2:] {
			if tok == "up" {
				hasUp = true
				break
			}
		}
		if !hasUp {
			return false
		}
		return hasComposeFile(targetDir, tokens)

	default:
		return false
	}
}

func fileExists(p string) bool {
	fi, err := os.Stat(p)
	return err == nil && !fi.IsDir()
}

func packageHasScript(dir, script string) bool {
	pkgPath := filepath.Join(dir, "package.json")
	raw, err := os.ReadFile(pkgPath)
	if err != nil {
		return false
	}
	var parsed struct {
		Scripts map[string]string `json:"scripts"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return false
	}
	_, ok := parsed.Scripts[script]
	return ok
}

func hasTauriConfig(dir string) bool {
	candidates := []string{
		filepath.Join(dir, "src-tauri", "tauri.conf.json"),
		filepath.Join(dir, "src-tauri", "tauri.conf.json5"),
		filepath.Join(dir, "src-tauri", "Tauri.toml"),
		filepath.Join(dir, "tauri.conf.json"),
		filepath.Join(dir, "tauri.conf.json5"),
		filepath.Join(dir, "Tauri.toml"),
	}
	for _, c := range candidates {
		if fileExists(c) {
			return true
		}
	}
	return false
}

func hasPythonProject(dir string) bool {
	return fileExists(filepath.Join(dir, "pyproject.toml")) ||
		fileExists(filepath.Join(dir, "requirements.txt")) ||
		fileExists(filepath.Join(dir, "setup.py"))
}

func hasMakefileTarget(dir, target string) bool {
	for _, name := range []string{"Makefile", "makefile", "GNUmakefile"} {
		p := filepath.Join(dir, name)
		raw, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		scanner := bufio.NewScanner(bytes.NewReader(raw))
		prefix := target + ":"
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if strings.HasPrefix(line, prefix) {
				return true
			}
		}
	}
	return false
}

func hasComposeFile(dir string, tokens []string) bool {
	for i, tok := range tokens {
		if (tok == "-f" || tok == "--file") && i+1 < len(tokens) {
			specified := filepath.Clean(filepath.FromSlash(tokens[i+1]))
			if filepath.IsLocal(specified) && fileExists(filepath.Join(dir, specified)) {
				return true
			}
		}
	}
	defaults := []string{
		"docker-compose.yml",
		"docker-compose.yaml",
		"compose.yml",
		"compose.yaml",
		"deploy/docker-compose.yml",
		"deploy/docker-compose.yaml",
	}
	for _, name := range defaults {
		if fileExists(filepath.Join(dir, filepath.FromSlash(name))) {
			return true
		}
	}
	return false
}

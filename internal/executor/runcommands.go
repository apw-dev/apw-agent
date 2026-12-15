package executor

import (
	"bufio"
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/apw-dev/apw-agent/internal/architect"
)

const (
	rejectedShellChars = ";|&><`$(){}\"'%^!*?~\t\r\n"
	maxCommandLength   = 200
)

var (
	makeTargetRe = regexp.MustCompile(`^[A-Za-z0-9_.-]+$`)

	forbiddenNodeOptionPrefixes = []string{
		"--script-shell",
		"--node-options",
		"--prefix",
		"-C",
		"--dir",
		"--cwd",
		"--userconfig",
		"--globalconfig",
		"--registry",
	}

	forbiddenGoOptions = []string{
		"-exec", "--exec",
		"-toolexec", "--toolexec",
		"-overlay", "--overlay",
		"-modfile", "--modfile",
		"-C", "--C",
	}
)

func isValidTokenChar(r rune) bool {
	return (r >= 'a' && r <= 'z') ||
		(r >= 'A' && r <= 'Z') ||
		(r >= '0' && r <= '9') ||
		r == '.' || r == '_' || r == '/' || r == ':' ||
		r == '=' || r == '@' || r == '+' || r == ',' || r == '-'
}

func isValidToken(tok string) bool {
	if tok == "" {
		return false
	}
	for _, r := range tok {
		if !isValidTokenChar(r) {
			return false
		}
	}
	return true
}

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
			Command:   cmdText,
			Purpose:   strings.TrimSpace(cmd.Purpose),
			Kind:      kind,
			Port:      port,
			Dir:       cleanDir,
			AutoStart: cmd.AutoStart && (kind == "app" || kind == "dev" || kind == "preview"),
		})
	}
	return valid
}

func hasForbiddenNodeOption(tokens []string) bool {
	for _, tok := range tokens {
		for _, p := range forbiddenNodeOptionPrefixes {
			if strings.HasPrefix(tok, p) {
				return true
			}
		}
	}
	return false
}

func hasForbiddenGoOption(tokens []string) bool {
	for _, tok := range tokens {
		for _, f := range forbiddenGoOptions {
			if tok == f || strings.HasPrefix(tok, f+"=") || strings.HasPrefix(tok, f) {
				return true
			}
		}
	}
	return false
}

func isCommandAllowed(targetDir, cmdText string) bool {
	tokens := strings.Fields(cmdText)
	if len(tokens) == 0 {
		return false
	}
	for _, tok := range tokens {
		if !isValidToken(tok) {
			return false
		}
	}

	first := tokens[0]
	switch first {
	case "npm":
		if hasForbiddenNodeOption(tokens) {
			return false
		}
		var script string
		if len(tokens) >= 3 && tokens[1] == "run" {
			if strings.HasPrefix(tokens[2], "-") {
				return false
			}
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
		if hasForbiddenNodeOption(tokens) {
			return false
		}
		if len(tokens) < 2 {
			return false
		}
		var script string
		if tokens[1] == "run" {
			if len(tokens) < 3 || strings.HasPrefix(tokens[2], "-") {
				return false
			}
			script = tokens[2]
		} else {
			if strings.HasPrefix(tokens[1], "-") {
				return false
			}
			script = tokens[1]
		}
		if !packageHasScript(targetDir, script) {
			return false
		}
		if script == "tauri" && !hasTauriConfig(targetDir) {
			return false
		}
		return true

	case "bun":
		if hasForbiddenNodeOption(tokens) {
			return false
		}
		if len(tokens) < 3 || tokens[1] != "run" {
			return false
		}
		if strings.HasPrefix(tokens[2], "-") {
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
		if len(tokens) < 3 || tokens[1] != "tauri" {
			return false
		}
		sub := tokens[2]
		if sub != "dev" && sub != "build" && sub != "info" {
			return false
		}
		return hasTauriConfig(targetDir)

	case "cargo":
		if len(tokens) < 2 {
			return false
		}
		for _, tok := range tokens {
			if strings.HasPrefix(tok, "+") {
				return false
			}
			if tok == "--config" || strings.HasPrefix(tok, "--config=") {
				return false
			}
			if tok == "-Z" || strings.HasPrefix(tok, "-Z=") || strings.HasPrefix(tok, "-Z") {
				return false
			}
		}
		for i, tok := range tokens {
			var mPath string
			if tok == "--manifest-path" && i+1 < len(tokens) {
				mPath = tokens[i+1]
			} else if strings.HasPrefix(tok, "--manifest-path=") {
				mPath = strings.TrimPrefix(tok, "--manifest-path=")
			}
			if mPath != "" {
				if filepath.IsAbs(mPath) || strings.Contains(mPath, "..") {
					return false
				}
				cleanRel := filepath.Clean(filepath.FromSlash(mPath))
				if !filepath.IsLocal(cleanRel) {
					return false
				}
				if !fileExists(filepath.Join(targetDir, cleanRel)) {
					return false
				}
			}
		}
		sub := tokens[1]
		if sub != "run" && sub != "build" && sub != "test" && sub != "tauri" {
			return false
		}
		if sub == "tauri" {
			if len(tokens) < 3 {
				return false
			}
			tauriSub := tokens[2]
			if tauriSub != "dev" && tauriSub != "build" {
				return false
			}
			return fileExists(filepath.Join(targetDir, "src-tauri", "Cargo.toml")) || fileExists(filepath.Join(targetDir, "Cargo.toml"))
		}
		return fileExists(filepath.Join(targetDir, "Cargo.toml"))

	case "go":
		if len(tokens) < 2 {
			return false
		}
		if hasForbiddenGoOption(tokens) {
			return false
		}
		sub := tokens[1]
		if sub != "run" && sub != "test" && sub != "build" {
			return false
		}
		if !fileExists(filepath.Join(targetDir, "go.mod")) {
			return false
		}
		if sub == "run" {
			var target string
			for _, tok := range tokens[2:] {
				if !strings.HasPrefix(tok, "-") {
					target = tok
					break
				}
			}
			if target == "" {
				return false
			}
			if strings.Contains(target, "@") || strings.Contains(target, "..") {
				return false
			}
			if filepath.IsAbs(target) || strings.HasPrefix(target, "/") || strings.HasPrefix(target, "\\") || (len(target) > 1 && target[1] == ':') {
				return false
			}
			if target != "." && target != "./..." {
				cleanTarget := filepath.Clean(filepath.FromSlash(target))
				if !filepath.IsLocal(cleanTarget) || strings.HasPrefix(cleanTarget, "..") {
					return false
				}
			}
		}
		return true

	case "python", "python3":
		if !hasPythonProject(targetDir) {
			return false
		}
		if len(tokens) >= 3 && tokens[1] == "-m" {
			switch tokens[2] {
			case "pytest", "unittest", "flask", "uvicorn", "django":
				return true
			default:
				return false
			}
		}
		if len(tokens) >= 3 && tokens[1] == "manage.py" {
			return fileExists(filepath.Join(targetDir, "manage.py"))
		}
		return false

	case "uv":
		if len(tokens) < 3 || tokens[1] != "run" {
			return false
		}
		if !hasPythonProject(targetDir) {
			return false
		}
		sub := tokens[2]
		switch sub {
		case "pytest":
			return true
		case "python":
			return isAllowedPythonTokens(targetDir, tokens[2:])
		default:
			return isExistingPyFile(targetDir, sub)
		}

	case "pytest":
		return hasPythonProject(targetDir)

	case "make":
		if len(tokens) < 2 {
			return false
		}
		for _, tok := range tokens[1:] {
			if strings.Contains(tok, "=") {
				return false
			}
			if strings.HasPrefix(tok, "-") {
				return false
			}
		}
		target := tokens[1]
		if !makeTargetRe.MatchString(target) {
			return false
		}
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

		for i, tok := range tokens[2:] {
			var filePath string
			var projDir string
			idx := i + 2
			if (tok == "-f" || tok == "--file") && idx+1 < len(tokens) {
				filePath = tokens[idx+1]
			} else if strings.HasPrefix(tok, "--file=") {
				filePath = strings.TrimPrefix(tok, "--file=")
			} else if tok == "--project-directory" && idx+1 < len(tokens) {
				projDir = tokens[idx+1]
			} else if strings.HasPrefix(tok, "--project-directory=") {
				projDir = strings.TrimPrefix(tok, "--project-directory=")
			}

			if filePath != "" {
				if filepath.IsAbs(filePath) || strings.Contains(filePath, "..") {
					return false
				}
				cleanRel := filepath.Clean(filepath.FromSlash(filePath))
				if !filepath.IsLocal(cleanRel) {
					return false
				}
				if !fileExists(filepath.Join(targetDir, cleanRel)) {
					return false
				}
			}
			if projDir != "" {
				if filepath.IsAbs(projDir) || strings.Contains(projDir, "..") {
					return false
				}
				cleanRel := filepath.Clean(filepath.FromSlash(projDir))
				if !filepath.IsLocal(cleanRel) {
					return false
				}
				fi, err := os.Stat(filepath.Join(targetDir, cleanRel))
				if err != nil || !fi.IsDir() {
					return false
				}
			}
		}

		return hasComposeFile(targetDir, tokens)

	default:
		return false
	}
}

func isAllowedPythonTokens(targetDir string, pyTokens []string) bool {
	if len(pyTokens) < 2 {
		return false
	}
	if pyTokens[1] == "-m" {
		if len(pyTokens) < 3 {
			return false
		}
		switch pyTokens[2] {
		case "pytest", "unittest", "flask", "uvicorn", "django":
			return true
		default:
			return false
		}
	}
	if pyTokens[1] == "manage.py" {
		if len(pyTokens) < 3 {
			return false
		}
		return fileExists(filepath.Join(targetDir, "manage.py"))
	}
	return isExistingPyFile(targetDir, pyTokens[1])
}

func isExistingPyFile(dir, p string) bool {
	if !strings.HasSuffix(strings.ToLower(p), ".py") {
		return false
	}
	if filepath.IsAbs(p) || strings.Contains(p, "..") {
		return false
	}
	cleanRel := filepath.Clean(filepath.FromSlash(p))
	if !filepath.IsLocal(cleanRel) {
		return false
	}
	return fileExists(filepath.Join(dir, cleanRel))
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
		var specified string
		if (tok == "-f" || tok == "--file") && i+1 < len(tokens) {
			specified = tokens[i+1]
		} else if strings.HasPrefix(tok, "--file=") {
			specified = strings.TrimPrefix(tok, "--file=")
		}
		if specified != "" {
			clean := filepath.Clean(filepath.FromSlash(specified))
			if filepath.IsLocal(clean) && !strings.Contains(clean, "..") && fileExists(filepath.Join(dir, clean)) {
				return true
			}
			return false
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

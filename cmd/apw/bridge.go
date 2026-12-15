package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/apw-dev/apw-agent/internal/bridge"
)

func runBridgeCmd(args []string, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		printBridgeUsage(stderr)
		return 2
	}

	sub := strings.ToLower(strings.TrimSpace(args[0]))
	switch sub {
	case "ticket-lint":
		return runBridgeTicketLint(args[1:], stdout, stderr)
	case "run", "once", "status", "check":
		fmt.Fprintf(stderr, "subcommand %q is not implemented yet\n", sub)
		printBridgeUsage(stderr)
		return 2
	default:
		printBridgeUsage(stderr)
		return 2
	}
}

func printBridgeUsage(w io.Writer) {
	fmt.Fprintln(w, "Usage: apw bridge <run|once|status|check|ticket-lint> [options]")
	fmt.Fprintln(w, "Subcommands: run | once | status | check | ticket-lint (only ticket-lint is implemented yet)")
	fmt.Fprintln(w, "  apw bridge ticket-lint FILE [--bridge-config PATH]")
}

func runBridgeTicketLint(args []string, stdout, stderr io.Writer) int {
	filePath, cfgPath, code := parseTicketLintArgs(args, stderr)
	if code != 0 {
		return code
	}

	var cfg *bridge.Config
	if cfgPath != "" {
		var err error
		cfg, err = bridge.LoadConfig(cfgPath)
		if err != nil {
			fmt.Fprintf(stderr, "Error loading bridge config: %v\n", err)
			return 2
		}
	}

	data, err := os.ReadFile(filePath)
	if err != nil {
		fmt.Fprintf(stderr, "Error reading ticket file %s: %v\n", filePath, err)
		return 2
	}

	tk, err := bridge.ParseTicket(filePath, data, cfg)
	if err != nil {
		var rej *bridge.RejectError
		if errors.As(err, &rej) {
			fmt.Fprintln(stderr, rej.Error())
			return 1
		}
		fmt.Fprintln(stderr, err)
		return 2
	}

	if cfg == nil {
		fmt.Fprintln(stderr, "Note: --bridge-config not provided; repo allowlist and per-repo mode checks were skipped.")
	}
	fmt.Fprintf(stdout, "OK T-%s repo=%s mode=%s\n", tk.ID, tk.Repo, tk.Mode)
	return 0
}

func parseTicketLintArgs(args []string, stderr io.Writer) (filePath, cfgPath string, code int) {
	var pos []string
	hasCfgFlag := false

	for i := 0; i < len(args); i++ {
		arg := args[i]
		if arg == "--" {
			pos = append(pos, args[i+1:]...)
			break
		}
		if arg == "-h" || arg == "--help" {
			fmt.Fprintln(stderr, "Usage: apw bridge ticket-lint FILE [--bridge-config PATH]")
			return "", "", 2
		}
		if arg == "--bridge-config" || arg == "-bridge-config" {
			if i+1 >= len(args) {
				fmt.Fprintln(stderr, "flag --bridge-config requires a value")
				return "", "", 2
			}
			i++
			cfgPath = args[i]
			hasCfgFlag = true
			continue
		}
		if val, ok := strings.CutPrefix(arg, "--bridge-config="); ok {
			cfgPath = val
			hasCfgFlag = true
			continue
		}
		if val, ok := strings.CutPrefix(arg, "-bridge-config="); ok {
			cfgPath = val
			hasCfgFlag = true
			continue
		}
		if strings.HasPrefix(arg, "-") && arg != "-" {
			fmt.Fprintf(stderr, "unknown flag: %s\n", arg)
			return "", "", 2
		}
		pos = append(pos, arg)
	}

	if hasCfgFlag && strings.TrimSpace(cfgPath) == "" {
		fmt.Fprintln(stderr, "--bridge-config path must not be empty")
		return "", "", 2
	}
	if len(pos) != 1 || strings.TrimSpace(pos[0]) == "" {
		fmt.Fprintln(stderr, "Usage: apw bridge ticket-lint FILE [--bridge-config PATH]")
		return "", "", 2
	}
	return pos[0], cfgPath, 0
}

package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/apw-dev/apw-agent/internal/mcpserver"
)

type cliApprover struct {
	autoApprove bool
	stderr      io.Writer
}

func (a cliApprover) RequestApproval(_ context.Context, _ string, toolName, command, targetPath, description string) (bool, error) {
	if a.autoApprove {
		fmt.Fprintf(a.stderr, "[mcp auto-approved] %s: %s (%s)\n", toolName, command, targetPath)
		return true, nil
	}
	fmt.Fprintf(a.stderr, "[mcp denied in headless CLI] %s: %s — run APW Desktop or pass --auto-approve to allow mutations\n", toolName, description)
	return false, nil
}

func runMCPCmd(args []string, stdout, stderr io.Writer) int {
	sub := "serve"
	rest := args
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		sub = strings.ToLower(strings.TrimSpace(args[0]))
		rest = args[1:]
	}

	switch sub {
	case "serve":
		fs := flag.NewFlagSet("mcp serve", flag.ContinueOnError)
		fs.SetOutput(stderr)
		port := fs.Int("port", 0, "Local loopback port (default: saved config or 18790)")
		tunnel := fs.Bool("tunnel", false, "Start a cloudflared HTTPS tunnel automatically")
		noAuth := fs.Bool("no-auth", false, "Disable Bearer token requirement (use only behind Cloudflare Access)")
		autoApprove := fs.Bool("auto-approve", false, "Auto-approve file writes and command runs without Desktop UI")
		workspace := fs.String("workspace", ".", "Workspace directory (default: current directory)")
		if err := fs.Parse(rest); err != nil {
			return 2
		}

		absWS, err := filepath.Abs(*workspace)
		if err != nil {
			fmt.Fprintf(stderr, "invalid workspace: %v\n", err)
			return 2
		}
		cfgPath := ""
		if cand := filepath.Join(absWS, "apw.json"); fileExists(cand) {
			cfgPath = cand
		}
		mcpCfgPath, _ := mcpserver.DefaultConfigPath()
		mgr := mcpserver.NewManager(mcpCfgPath)
		if *port > 0 {
			_ = mgr.UpdateSettings(mcpserver.SettingsPatch{Port: port})
		}
		if *noAuth {
			f := false
			_ = mgr.UpdateSettings(mcpserver.SettingsPatch{RequireAuth: &f})
		}
		mgr.SetTarget(mcpserver.Target{
			ConfigPath: cfgPath,
			Workspace:  absWS,
			Approver:   cliApprover{autoApprove: *autoApprove, stderr: stderr},
		})

		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()

		if _, err := mgr.Start(); err != nil {
			fmt.Fprintf(stderr, "mcp serve failed: %v\n", err)
			return 1
		}
		defer mgr.Stop()

		if *tunnel {
			if _, err := mgr.StartTunnel(ctx); err != nil {
				fmt.Fprintf(stderr, "cloudflared tunnel failed: %v\n", err)
			}
		}

		snap := mgr.Status()
		fmt.Fprintf(stdout, "APW MCP Server (Streamable HTTP) listening at %s\n", snap.LocalBaseURL)
		if snap.TunnelURL != "" {
			fmt.Fprintf(stdout, "Cloudflare HTTPS Tunnel: %s\n", snap.TunnelURL)
		}
		if snap.RequireAuth {
			fmt.Fprintf(stdout, "Bearer Token: %s\n", snap.Token)
		} else {
			fmt.Fprintln(stdout, "Auth: DISABLED")
		}
		fmt.Fprintln(stdout, "\nAgent MCP Endpoints:")
		for _, ag := range snap.Agents {
			fmt.Fprintf(stdout, "  - %s (%s): %s\n", ag.Name, ag.ID, ag.PlugURL)
		}
		fmt.Fprintln(stdout, "\nPress Ctrl+C to stop.")
		<-ctx.Done()
		return 0

	case "status", "urls":
		mcpCfgPath, _ := mcpserver.DefaultConfigPath()
		mgr := mcpserver.NewManager(mcpCfgPath)
		snap := mgr.Status()
		fmt.Fprintf(stdout, "Configured port: %d | Auth required: %v | cloudflared installed: %v\n",
			snap.ConfiguredPort, snap.RequireAuth, snap.CloudflaredInstalled)
		for _, ag := range snap.Agents {
			fmt.Fprintf(stdout, "  - %s (%s) [enabled=%v]: path=%s\n", ag.Name, ag.ID, ag.Enabled, ag.Path)
		}
		return 0

	default:
		fmt.Fprintf(stderr, "Usage: apw mcp [serve [--port 18790] [--tunnel] [--no-auth] [--auto-approve] [--workspace .] | status]\n")
		return 2
	}
}

func fileExists(path string) bool {
	fi, err := os.Stat(path)
	return err == nil && !fi.IsDir()
}


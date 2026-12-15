package factory

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/apw-dev/apw-agent/internal/architect"
	"github.com/apw-dev/apw-agent/internal/config"
	"github.com/apw-dev/apw-agent/internal/core"
	"github.com/apw-dev/apw-agent/internal/provider"
	"github.com/apw-dev/apw-agent/internal/provider/api"
	"github.com/apw-dev/apw-agent/internal/provider/cli"
	"github.com/apw-dev/apw-agent/internal/provider/local"
)

// New instantiates a provider.Provider from a ProviderConfig.
// CLI subscription providers (agy, claude-cli, codex-cli) are event/trigger-driven (timeout=0):
// they wait for the OS process exit trigger or user cancellation rather than killing deep AI thinking mid-stream.
func New(cfg config.ProviderConfig) (provider.Provider, error) {
	switch cfg.Type {
	case config.ProviderAPI:
		return api.New(cfg)
	case config.ProviderOpenAI, config.ProviderLocal:
		return local.New(cfg)
	case config.ProviderAGY:
		return cli.New(cli.BackendAGY, cfg.Model, 0), nil
	case config.ProviderClaudeCLI:
		return cli.New(cli.BackendClaude, cfg.Model, 0), nil
	case config.ProviderCodexCLI:
		return cli.New(cli.BackendCodex, cfg.Model, 0), nil
	case config.ProviderMock:
		return &builtinEngineProvider{model: cfg.Model}, nil
	default:
		return nil, fmt.Errorf("factory: unsupported provider type %q", cfg.Type)
	}
}

// builtinEngineProvider provides a deterministic offline workflow without a model service.
type builtinEngineProvider struct {
	model string
}

func (b *builtinEngineProvider) Name() string {
	return "apw-builtin"
}

func (b *builtinEngineProvider) Ask(ctx context.Context, req core.ModelRequest) (*core.ModelResponse, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	if strings.HasPrefix(req.Prompt, "Review the supplied source only.") {
		return &core.ModelResponse{RequestID: req.RequestID, Provider: b.Name(), ModelObserved: b.model,
			Completed: true, Timestamp: time.Now(),
			Content: "Offline built-in mode: no model review was performed. Configure an external provider for code findings. Source files supplied: " + strings.Join(extractWorkspaceFiles(req.Prompt), ", ")}, nil
	}

	if strings.Contains(req.Prompt, "APW_ORCHESTRATOR") {
		modelName := b.model
		if modelName == "" {
			modelName = "APW Engine (Built-in)"
		}
		orchObj := map[string]any{
			"thought": "Offline built-in mode",
			"focus":   "Checking workspace",
			"checklist": []map[string]string{
				{"id": "step-1", "title": "Inspect workspace", "status": "done"},
			},
			"action":              "finish",
			"acceptance_criteria": []string{"builds cleanly"},
			"summary":             "Offline built-in mode: verified workspace without making edits.",
		}
		orchBytes, _ := json.MarshalIndent(orchObj, "", "  ")
		return &core.ModelResponse{
			RequestID:     req.RequestID,
			Provider:      b.Name(),
			ModelObserved: modelName,
			Content:       "```json\n" + string(orchBytes) + "\n```",
			Completed:     true,
			Timestamp:     time.Now(),
		}, nil
	}

	instruction := extractLineValue(req.Prompt, "Instruction:")
	if instruction == "" {
		instruction = "ตรวจสอบและวิเคราะห์โปรเจกต์"
	}

	files := extractWorkspaceFiles(req.Prompt)
	var subtasks []architect.Subtask
	if len(files) > 0 {
		subtasks = append(subtasks, architect.Subtask{
			ID:          "step-1",
			Description: fmt.Sprintf("อ่านและตรวจสอบโครงสร้างไฟล์หลัก (%s)", files[0]),
			Action:      architect.ActionRead,
			TargetFile:  files[0],
			Instruction: "Read and snapshot file integrity before verification",
		})
	}
	subtasks = append(subtasks, architect.Subtask{
		ID:          fmt.Sprintf("step-%d", len(subtasks)+1),
		Description: "รันวงจรตรวจสอบคุณภาพโค้ด (gofmt -> go vet -> go build -> go test)",
		Action:      architect.ActionVerify,
		Instruction: "Run closed-loop Reflex verification",
	})

	affected := files
	if len(affected) > 4 {
		affected = affected[:4]
	}

	planObj := map[string]any{
		"objective":           fmt.Sprintf("ดำเนินการตามคำสั่ง: %s", instruction),
		"affected_files":      affected,
		"subtasks":            subtasks,
		"acceptance_criteria": []string{"gofmt, go vet, go build และ go test ผ่านทั้งหมด"},
	}
	planBytes, _ := json.MarshalIndent(planObj, "", "  ")
	content := "```json\n" + string(planBytes) + "\n```"

	modelName := b.model
	if modelName == "" {
		modelName = "APW Engine (Built-in)"
	}

	return &core.ModelResponse{
		RequestID:     req.RequestID,
		Provider:      b.Name(),
		ModelObserved: modelName,
		Content:       content,
		Completed:     true,
		Timestamp:     time.Now(),
	}, nil
}

func (b *builtinEngineProvider) Close() error {
	return nil
}

func extractLineValue(text, prefix string) string {
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, prefix) {
			return strings.TrimSpace(strings.TrimPrefix(line, prefix))
		}
	}
	return ""
}

func extractWorkspaceFiles(text string) []string {
	var files []string
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "File:") {
			f := strings.TrimSpace(strings.TrimPrefix(line, "File:"))
			if f != "" && !strings.HasPrefix(f, ".") && !strings.Contains(f, "..") {
				files = append(files, f)
			}
		}
	}
	return files
}

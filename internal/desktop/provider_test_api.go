package desktop

import (
	"context"
	"errors"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/apw-dev/apw-agent/internal/config"
	"github.com/apw-dev/apw-agent/internal/daemon"
	"github.com/apw-dev/apw-agent/internal/provider/api"
	"github.com/apw-dev/apw-agent/internal/provider/local"
	"github.com/apw-dev/apw-agent/internal/transport"
)

type testProviderRequest struct {
	Type        config.ProviderType `json:"type"`
	Endpoint    string              `json:"endpoint"`
	APIKey      string              `json:"api_key"`
	ProviderKey string              `json:"provider_key"`
	Model       string              `json:"model"`
}

type testProviderResponse struct {
	OK         bool     `json:"ok"`
	LatencyMs  int64    `json:"latency_ms"`
	Models     []string `json:"models"`
	ModelFound *bool    `json:"model_found,omitempty"`
	Error      string   `json:"error,omitempty"`
	ErrorCode  string   `json:"error_code,omitempty"`
}

var (
	bearerSecretPattern = regexp.MustCompile(`(?i)bearer\s+[A-Za-z0-9._~+/=-]+`)
	headerSecretPattern = regexp.MustCompile(`(?i)(?:x-api-key|api[_-]?key)\s*[:=]\s*[^\s,;'"}\]]+`)
	knownTokenPattern   = regexp.MustCompile(`(?:sk-ant-[A-Za-z0-9_-]{6,}|sk-[A-Za-z0-9_-]{6,}|nvapi-[A-Za-z0-9_-]{6,}|gsk_[A-Za-z0-9_-]{6,}|AIza[0-9A-Za-z_-]{12,})`)
)

func (s *Server) handleTestProvider(w http.ResponseWriter, r *http.Request) {
	var body testProviderRequest
	if err := transport.Decode(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}

	resolvedType := body.Type
	resolvedEndpoint := strings.TrimSpace(body.Endpoint)
	resolvedModel := strings.TrimSpace(body.Model)
	resolvedKey := strings.TrimSpace(body.APIKey)

	if providerKey := strings.TrimSpace(body.ProviderKey); providerKey != "" {
		cfg, cfgFile, err := daemon.LoadConfig(s.ConfigPath)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "config_error", err.Error())
			return
		}
		saved, exists := cfg.Providers[providerKey]
		if !exists {
			writeError(w, http.StatusNotFound, "provider_not_found", "Provider not found")
			return
		}
		if resolvedType == "" {
			resolvedType = saved.Type
		}
		if resolvedEndpoint == "" {
			resolvedEndpoint = strings.TrimSpace(saved.Endpoint)
		}
		if resolvedModel == "" {
			resolvedModel = strings.TrimSpace(saved.Model)
		}
		if resolvedKey == "" && (resolvedType == config.ProviderAPI || resolvedType == config.ProviderOpenAI) {
			root := resolveCredentialRoot(cfg, cfgFile)
			lookupCfg := saved
			if strings.TrimSpace(lookupCfg.Workspace) == "" {
				lookupCfg.Workspace = root
			}
			if k, err := lookupCfg.APIKey(); err == nil {
				resolvedKey = strings.TrimSpace(k)
			} else if strings.TrimSpace(root) != "" && root != lookupCfg.Workspace {
				lookupCfg.Workspace = root
				if k2, err2 := lookupCfg.APIKey(); err2 == nil {
					resolvedKey = strings.TrimSpace(k2)
				}
			}
		}
	}

	if resolvedType != config.ProviderAPI && resolvedType != config.ProviderOpenAI && resolvedType != config.ProviderLocal {
		writeError(w, http.StatusBadRequest, "invalid_provider_type", "Choose Anthropic API, OpenAI-compatible API, or Local")
		return
	}

	probeCfg := config.ProviderConfig{
		Type:     resolvedType,
		Endpoint: resolvedEndpoint,
		Model:    resolvedModel,
	}

	start := time.Now()
	models, err := probeProviderModels(r.Context(), probeCfg, resolvedKey)
	latencyMs := time.Since(start).Milliseconds()

	if err != nil {
		writeJSON(w, testProviderResponse{
			OK:        false,
			LatencyMs: latencyMs,
			Models:    []string{},
			Error:     redactProviderSecrets(err.Error(), resolvedKey),
			ErrorCode: classifyProviderProbeError(err),
		})
		return
	}

	if models == nil {
		models = []string{}
	}
	resp := testProviderResponse{
		OK:        true,
		LatencyMs: latencyMs,
		Models:    models,
	}
	if resolvedModel != "" {
		found := false
		for _, id := range models {
			if id == resolvedModel {
				found = true
				break
			}
		}
		resp.ModelFound = &found
	}
	writeJSON(w, resp)
}

func probeProviderModels(ctx context.Context, cfg config.ProviderConfig, apiKey string) ([]string, error) {
	switch cfg.Type {
	case config.ProviderAPI:
		return api.ListModelsWithKey(ctx, cfg, apiKey)
	case config.ProviderOpenAI, config.ProviderLocal:
		return local.ListModelsWithKey(ctx, cfg, apiKey)
	default:
		return nil, errors.New("unsupported provider type")
	}
}

func classifyProviderProbeError(err error) string {
	if err == nil {
		return ""
	}
	var coded interface{ ProbeCode() string }
	if errors.As(err, &coded) && coded.ProbeCode() != "" {
		return coded.ProbeCode()
	}
	if errors.Is(err, api.ErrUnauthorized) {
		return "unauthorized"
	}
	var netErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
		return "timeout"
	}
	return "bad_response"
}

func redactProviderSecrets(msg, rawKey string) string {
	out := msg
	if k := strings.TrimSpace(rawKey); k != "" {
		out = strings.ReplaceAll(out, k, "[REDACTED]")
	}
	out = bearerSecretPattern.ReplaceAllString(out, "Bearer [REDACTED]")
	out = headerSecretPattern.ReplaceAllString(out, "[REDACTED]")
	out = knownTokenPattern.ReplaceAllString(out, "[REDACTED]")
	return out
}

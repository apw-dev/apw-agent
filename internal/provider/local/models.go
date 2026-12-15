package local

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/apw-dev/apw-agent/internal/config"
)

const (
	defaultOpenAIBaseURL = "https://api.openai.com/v1"
	defaultOllamaBaseURL = "http://127.0.0.1:11434"
	defaultModelsTimeout = 15 * time.Second
	maxModelsBodyBytes   = 4 * 1024 * 1024
)

// probeError classifies model-discovery failures without exposing credentials.
type probeError struct {
	code string
	msg  string
	err  error
}

func (e *probeError) Error() string { return e.msg }
func (e *probeError) Unwrap() error { return e.err }
func (e *probeError) ProbeCode() string {
	return e.code
}

// ListModels fetches available model IDs for OpenAI-compatible or local Ollama providers.
func ListModels(ctx context.Context, cfg config.ProviderConfig) ([]string, error) {
	return ListModelsWithKey(ctx, cfg, "")
}

// ListModelsWithKey fetches available model IDs using apiKey when provided for OpenAI-compatible
// endpoints, or without authentication for local Ollama endpoints.
func ListModelsWithKey(ctx context.Context, cfg config.ProviderConfig, apiKey string) ([]string, error) {
	key := ""
	isLocal := cfg.Type == config.ProviderLocal
	if !isLocal {
		key = strings.TrimSpace(apiKey)
		if key == "" {
			resolved, err := cfg.APIKey()
			if err != nil {
				return nil, &probeError{
					code: "unauthorized",
					msg:  "API key is missing or not configured",
					err:  err,
				}
			}
			key = strings.TrimSpace(resolved)
			if key == "" {
				return nil, &probeError{
					code: "unauthorized",
					msg:  "API key is missing or empty",
				}
			}
		}
	}

	timeout := defaultModelsTimeout
	if cfg.TimeoutSec > 0 && time.Duration(cfg.TimeoutSec)*time.Second < timeout {
		timeout = time.Duration(cfg.TimeoutSec) * time.Second
	}
	reqCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	var targetURL string
	if isLocal {
		targetURL = ollamaTagsURL(cfg.Endpoint)
	} else {
		targetURL = openAIModelsURL(cfg.Endpoint)
	}

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, sanitizeProbeErr(&probeError{
			code: "network",
			msg:  fmt.Sprintf("invalid endpoint request: %v", err),
			err:  err,
		}, key)
	}
	req.Header.Set("Accept", "application/json")
	if !isLocal && key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}

	client := &http.Client{Timeout: timeout}
	resp, err := client.Do(req)
	if err != nil {
		return nil, sanitizeProbeErr(classifyTransportError(ctx, reqCtx, err), key)
	}
	defer resp.Body.Close()

	raw, readErr := io.ReadAll(io.LimitReader(resp.Body, maxModelsBodyBytes+1))
	if readErr != nil {
		return nil, sanitizeProbeErr(classifyTransportError(ctx, reqCtx, readErr), key)
	}
	if len(raw) > maxModelsBodyBytes {
		return nil, &probeError{code: "bad_response", msg: "provider model list response exceeds size limit"}
	}

	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		msg := extractErrorDetail(raw)
		if msg == "" {
			msg = fmt.Sprintf("authentication failed (status %d)", resp.StatusCode)
		}
		return nil, sanitizeProbeErr(&probeError{
			code: "unauthorized",
			msg:  msg,
		}, key)
	}
	if resp.StatusCode == http.StatusNotFound {
		return nil, &probeError{
			code: "not_found",
			msg:  "models endpoint returned 404 Not Found",
		}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg := extractErrorDetail(raw)
		if msg == "" {
			msg = strings.TrimSpace(string(raw))
		}
		if len(msg) > 240 {
			msg = msg[:240] + "..."
		}
		if msg == "" {
			msg = http.StatusText(resp.StatusCode)
		}
		return nil, sanitizeProbeErr(&probeError{
			code: "bad_response",
			msg:  fmt.Sprintf("HTTP %d: %s", resp.StatusCode, msg),
		}, key)
	}

	if isLocal {
		var parsed struct {
			Models []struct {
				Name  string `json:"name"`
				Model string `json:"model"`
			} `json:"models"`
			Error string `json:"error"`
		}
		if err := json.Unmarshal(raw, &parsed); err != nil {
			return nil, &probeError{
				code: "bad_response",
				msg:  fmt.Sprintf("invalid JSON model list: %v", err),
				err:  err,
			}
		}
		if msg := strings.TrimSpace(parsed.Error); msg != "" && parsed.Models == nil {
			return nil, &probeError{
				code: "bad_response",
				msg:  msg,
			}
		}
		if parsed.Models == nil {
			return nil, &probeError{
				code: "bad_response",
				msg:  "unexpected Ollama tags response format",
			}
		}
		ids := make([]string, 0, len(parsed.Models))
		for _, m := range parsed.Models {
			name := strings.TrimSpace(m.Name)
			if name == "" {
				name = strings.TrimSpace(m.Model)
			}
			ids = append(ids, name)
		}
		return dedupeModelIDs(ids), nil
	}

	var parsed struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, &probeError{
			code: "bad_response",
			msg:  fmt.Sprintf("invalid JSON model list: %v", err),
			err:  err,
		}
	}
	if parsed.Error != nil && strings.TrimSpace(parsed.Error.Message) != "" && parsed.Data == nil {
		return nil, sanitizeProbeErr(&probeError{
			code: "bad_response",
			msg:  strings.TrimSpace(parsed.Error.Message),
		}, key)
	}
	if parsed.Data == nil {
		return nil, &probeError{
			code: "bad_response",
			msg:  "unexpected model list response format",
		}
	}
	ids := make([]string, 0, len(parsed.Data))
	for _, item := range parsed.Data {
		ids = append(ids, item.ID)
	}
	return dedupeModelIDs(ids), nil
}

func openAIModelsURL(endpoint string) string {
	ep := strings.TrimRight(strings.TrimSpace(endpoint), "/")
	if ep == "" {
		return defaultOpenAIBaseURL + "/models"
	}
	if strings.HasSuffix(ep, "/models") {
		return ep
	}
	if strings.HasSuffix(ep, "/v1") || strings.HasSuffix(ep, "/openai") {
		return ep + "/models"
	}
	return ep + "/v1/models"
}

func ollamaTagsURL(endpoint string) string {
	ep := strings.TrimRight(strings.TrimSpace(endpoint), "/")
	if ep == "" {
		ep = defaultOllamaBaseURL
	}
	if strings.HasSuffix(ep, "/api/tags") {
		return ep
	}
	ep = strings.TrimSuffix(ep, "/v1")
	return ep + "/api/tags"
}

func dedupeModelIDs(raw []string) []string {
	seen := make(map[string]struct{}, len(raw))
	out := make([]string, 0, len(raw))
	for _, id := range raw {
		trimmed := strings.TrimSpace(id)
		if trimmed == "" {
			continue
		}
		if _, exists := seen[trimmed]; exists {
			continue
		}
		seen[trimmed] = struct{}{}
		out = append(out, trimmed)
	}
	return out
}

func extractErrorDetail(raw []byte) string {
	var env struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
		Message string `json:"message"`
	}
	if err := json.Unmarshal(raw, &env); err == nil {
		if msg := strings.TrimSpace(env.Error.Message); msg != "" {
			return msg
		}
		if msg := strings.TrimSpace(env.Message); msg != "" {
			return msg
		}
	}
	return ""
}

func classifyTransportError(parentCtx, reqCtx context.Context, err error) *probeError {
	var netErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(reqCtx.Err(), context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
		return &probeError{
			code: "timeout",
			msg:  fmt.Sprintf("connection timed out: %v", err),
			err:  context.DeadlineExceeded,
		}
	}
	if parentCtx.Err() != nil {
		return &probeError{
			code: "timeout",
			msg:  parentCtx.Err().Error(),
			err:  parentCtx.Err(),
		}
	}
	return &probeError{
		code: "network",
		msg:  fmt.Sprintf("network connection failed: %v", err),
		err:  err,
	}
}

func sanitizeProbeErr(pe *probeError, apiKey string) error {
	if pe == nil || apiKey == "" {
		return pe
	}
	pe.msg = strings.ReplaceAll(pe.msg, apiKey, "[REDACTED]")
	return pe
}

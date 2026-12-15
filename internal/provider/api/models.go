package api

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
	anthropicDefaultBaseURL = "https://api.anthropic.com"
	defaultModelsTimeout    = 15 * time.Second
	maxModelsBodyBytes      = 4 * 1024 * 1024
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

// ListModels fetches available Anthropic models using the configured provider credentials.
func ListModels(ctx context.Context, cfg config.ProviderConfig) ([]string, error) {
	return ListModelsWithKey(ctx, cfg, "")
}

// ListModelsWithKey fetches available Anthropic models using apiKey when provided,
// or falling back to cfg.APIKey().
func ListModelsWithKey(ctx context.Context, cfg config.ProviderConfig, apiKey string) ([]string, error) {
	key := strings.TrimSpace(apiKey)
	if key == "" {
		resolved, err := cfg.APIKey()
		if err != nil {
			return nil, &probeError{
				code: "unauthorized",
				msg:  "API key is missing or not configured",
				err:  fmt.Errorf("%w: %v", ErrUnauthorized, err),
			}
		}
		key = strings.TrimSpace(resolved)
		if key == "" {
			return nil, &probeError{
				code: "unauthorized",
				msg:  "API key is missing or empty",
				err:  ErrUnauthorized,
			}
		}
	}

	timeout := defaultModelsTimeout
	if cfg.TimeoutSec > 0 && time.Duration(cfg.TimeoutSec)*time.Second < timeout {
		timeout = time.Duration(cfg.TimeoutSec) * time.Second
	}
	reqCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	targetURL := modelsURL(cfg.Endpoint)
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, sanitizeProbeErr(&probeError{
			code: "network",
			msg:  fmt.Sprintf("invalid endpoint request: %v", err),
			err:  err,
		}, key)
	}
	if key != "" {
		req.Header.Set("x-api-key", key)
	}
	req.Header.Set("anthropic-version", anthropicVersion)
	req.Header.Set("accept", "application/json")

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
		msg := extractAPIErrorMessage(raw)
		if msg == "" {
			msg = fmt.Sprintf("authentication failed (status %d)", resp.StatusCode)
		}
		return nil, sanitizeProbeErr(&probeError{
			code: "unauthorized",
			msg:  msg,
			err:  ErrUnauthorized,
		}, key)
	}
	if resp.StatusCode == http.StatusNotFound {
		return nil, &probeError{
			code: "not_found",
			msg:  "models endpoint returned 404 Not Found",
		}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg := extractAPIErrorMessage(raw)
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

	seen := make(map[string]struct{}, len(parsed.Data))
	out := make([]string, 0, len(parsed.Data))
	for _, item := range parsed.Data {
		id := strings.TrimSpace(item.ID)
		if id == "" {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out, nil
}

func modelsURL(endpoint string) string {
	ep := strings.TrimRight(strings.TrimSpace(endpoint), "/")
	if ep == "" {
		ep = anthropicDefaultBaseURL
	}
	if strings.HasSuffix(ep, "/v1/models") {
		return ep
	}
	if strings.HasSuffix(ep, "/v1") {
		return ep + "/models"
	}
	return ep + "/v1/models"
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

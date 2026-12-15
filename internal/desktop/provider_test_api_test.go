package desktop

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/apw-dev/apw-agent/internal/config"
)

func TestServer_HandleTestProvider(t *testing.T) {
	ws := t.TempDir()
	cfgPath := filepath.Join(ws, "apw.json")

	// Start upstream mock servers for OpenAI, Anthropic, Ollama, 401+secret echo, 404, and timeout.
	openaiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/models" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if r.Header.Get("Authorization") != "Bearer nvapi-stored-secret-777" &&
			r.Header.Get("Authorization") != "Bearer nvapi-direct-111" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":{"message":"bad Bearer ` + strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ") + `"}}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":"meta/llama-3.3-70b-instruct"},{"id":"qwen/qwen2.5-72b-instruct"}]}`))
	}))
	defer openaiSrv.Close()

	anthropicSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/models" || r.Header.Get("x-api-key") != "sk-ant-ok-123" || r.Header.Get("anthropic-version") != "2023-06-01" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":"claude-sonnet-5-5"}]}`))
	}))
	defer anthropicSrv.Close()

	ollamaSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/tags" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"models":[{"name":"qwen2.5-coder:7b"}]}`))
	}))
	defer ollamaSrv.Close()

	notFoundSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	}))
	defer notFoundSrv.Close()

	slowSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-time.After(500 * time.Millisecond):
		}
	}))
	defer slowSrv.Close()

	var neverCalled atomic.Bool
	neverCalledSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		neverCalled.Store(true)
		w.WriteHeader(http.StatusOK)
	}))
	defer neverCalledSrv.Close()

	const savedEnv = "APW_TEST_SAVED_NVIDIA_KEY"
	const missingEnv = "APW_TEST_UNSET_NVIDIA_KEY"
	t.Setenv(savedEnv, "")
	t.Setenv(missingEnv, "")
	if err := config.SaveAuthKey(ws, savedEnv, "nvapi-stored-secret-777"); err != nil {
		t.Fatalf("SaveAuthKey failed: %v", err)
	}
	cfg := config.Config{
		Workspace: ws,
		Providers: map[string]config.ProviderConfig{
			"nvidia-saved": {
				Type:      config.ProviderOpenAI,
				Endpoint:  openaiSrv.URL + "/v1",
				Model:     "meta/llama-3.3-70b-instruct",
				APIKeyEnv: savedEnv,
			},
			"nvidia-missing": {
				Type:      config.ProviderOpenAI,
				Endpoint:  neverCalledSrv.URL + "/v1",
				Model:     "meta/llama-3.3-70b-instruct",
				APIKeyEnv: missingEnv,
			},
		},
	}
	cfg.Roles.Architect = "nvidia-saved"
	cfg.Roles.Reflex = "nvidia-saved"
	if err := cfg.Save(cfgPath); err != nil {
		t.Fatalf("cfg.Save failed: %v", err)
	}

	srv := NewServer(cfgPath, "test")
	srv.InProcessHost = WailsHost

	doTestReq := func(ctx context.Context, withAuth bool, payload any) (*httptest.ResponseRecorder, testProviderResponse) {
		t.Helper()
		raw, _ := json.Marshal(payload)
		req := httptest.NewRequest(http.MethodPost, "http://wails.localhost/api/providers/test", bytes.NewReader(raw)).WithContext(ctx)
		req.Host = "wails.localhost"
		req.Header.Set("Content-Type", "application/json")
		if withAuth {
			req.Header.Set("Authorization", "Bearer "+srv.Token)
		}
		rec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(rec, req)
		var out testProviderResponse
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec, out
	}

	// 1. Auth enforced
	recUnauth, _ := doTestReq(context.Background(), false, map[string]any{
		"type":     "local",
		"endpoint": ollamaSrv.URL,
	})
	if recUnauth.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated POST /api/providers/test = %d, want 401", recUnauth.Code)
	}

	// 2. OpenAI success + model_found true/false
	rec, res := doTestReq(context.Background(), true, map[string]any{
		"type":     "openai",
		"endpoint": openaiSrv.URL + "/v1",
		"api_key":  "nvapi-direct-111",
		"model":    "meta/llama-3.3-70b-instruct",
	})
	if rec.Code != http.StatusOK || !res.OK || len(res.Models) != 2 || res.ModelFound == nil || !*res.ModelFound {
		t.Fatalf("openai test unexpected: code=%d res=%+v", rec.Code, res)
	}

	_, resMissingModel := doTestReq(context.Background(), true, map[string]any{
		"type":     "openai",
		"endpoint": openaiSrv.URL + "/v1",
		"api_key":  "nvapi-direct-111",
		"model":    "missing-model-id",
	})
	if !resMissingModel.OK || resMissingModel.ModelFound == nil || *resMissingModel.ModelFound {
		t.Fatalf("expected model_found=false, got %+v", resMissingModel)
	}

	// 3. Anthropic success
	rec, res = doTestReq(context.Background(), true, map[string]any{
		"type":     "api",
		"endpoint": anthropicSrv.URL,
		"api_key":  "sk-ant-ok-123",
	})
	if rec.Code != http.StatusOK || !res.OK || len(res.Models) != 1 || res.Models[0] != "claude-sonnet-5-5" {
		t.Fatalf("anthropic test unexpected: code=%d res=%+v", rec.Code, res)
	}

	// 4. Ollama success
	rec, res = doTestReq(context.Background(), true, map[string]any{
		"type":     "local",
		"endpoint": ollamaSrv.URL,
	})
	if rec.Code != http.StatusOK || !res.OK || len(res.Models) != 1 || res.Models[0] != "qwen2.5-coder:7b" {
		t.Fatalf("ollama test unexpected: code=%d res=%+v", rec.Code, res)
	}

	// 5. 401 unauthorized + secret redaction
	secretAttempt := "nvapi-wrong-secret-000"
	rec, res = doTestReq(context.Background(), true, map[string]any{
		"type":     "openai",
		"endpoint": openaiSrv.URL + "/v1",
		"api_key":  secretAttempt,
	})
	if res.OK || res.ErrorCode != "unauthorized" {
		t.Fatalf("expected unauthorized failure, got %+v", res)
	}
	if strings.Contains(rec.Body.String(), secretAttempt) {
		t.Fatalf("secret leaked in HTTP response: %s", rec.Body.String())
	}

	// 6. 404 not_found
	_, res = doTestReq(context.Background(), true, map[string]any{
		"type":     "openai",
		"endpoint": notFoundSrv.URL + "/v1",
		"api_key":  "nvapi-direct-111",
	})
	if res.OK || res.ErrorCode != "not_found" {
		t.Fatalf("expected not_found, got %+v", res)
	}

	// 7. timeout
	timeoutCtx, cancel := context.WithTimeout(context.Background(), 60*time.Millisecond)
	defer cancel()
	_, res = doTestReq(timeoutCtx, true, map[string]any{
		"type":     "openai",
		"endpoint": slowSrv.URL + "/v1",
		"api_key":  "nvapi-direct-111",
	})
	if res.OK || res.ErrorCode != "timeout" {
		t.Fatalf("expected timeout, got %+v", res)
	}

	// 8. provider_key uses stored credential server-side without leaking it
	rec, res = doTestReq(context.Background(), true, map[string]any{
		"provider_key": "nvidia-saved",
	})
	if rec.Code != http.StatusOK || !res.OK || res.ModelFound == nil || !*res.ModelFound {
		t.Fatalf("saved provider_key test unexpected: code=%d res=%+v", rec.Code, res)
	}
	if strings.Contains(rec.Body.String(), "nvapi-stored-secret-777") || strings.Contains(rec.Body.String(), savedEnv) {
		t.Fatalf("stored secret/env leaked in response: %s", rec.Body.String())
	}

	// 9. Missing credential returns unauthorized without calling endpoint
	for _, payload := range []map[string]any{
		{"provider_key": "nvidia-missing"},
		{"type": "openai", "endpoint": neverCalledSrv.URL + "/v1", "api_key": ""},
	} {
		rec, res = doTestReq(context.Background(), true, payload)
		if rec.Code != http.StatusOK || res.OK || res.ErrorCode != "unauthorized" || strings.TrimSpace(res.Error) == "" {
			t.Fatalf("expected unauthorized without endpoint call for %v, got code=%d res=%+v", payload, rec.Code, res)
		}
		if strings.Contains(rec.Body.String(), missingEnv) {
			t.Fatalf("env var name leaked in response: %s", rec.Body.String())
		}
	}
	if neverCalled.Load() {
		t.Fatal("endpoint must not be called when API key is missing")
	}
}

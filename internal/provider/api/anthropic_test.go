package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/apw-dev/apw-agent/internal/config"
	"github.com/apw-dev/apw-agent/internal/core"
)

func newTestProvider(t *testing.T, serverURL string) *Provider {
	t.Helper()
	t.Setenv("APW_TEST_ANTHROPIC_KEY", "sk-ant-test-secret")
	p, err := New(config.ProviderConfig{
		Type:       config.ProviderAPI,
		Endpoint:   serverURL,
		Model:      "claude-sonnet-4-20250514",
		APIKeyEnv:  "APW_TEST_ANTHROPIC_KEY",
		TimeoutSec: 5,
	})
	if err != nil {
		t.Fatalf("New provider failed: %v", err)
	}
	p.BaseDelay = 5 * time.Millisecond
	return p
}

func TestProvider_Ask_Success(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/messages" {
			t.Errorf("unexpected path: %s", r.URL.Path)
		}
		if r.Header.Get("x-api-key") != "sk-ant-test-secret" {
			t.Errorf("missing or wrong x-api-key header")
		}
		if r.Header.Get("anthropic-version") != "2023-06-01" {
			t.Errorf("wrong anthropic-version: %s", r.Header.Get("anthropic-version"))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"id": "msg_01",
			"model": "claude-sonnet-4-20250514",
			"stop_reason": "end_turn",
			"content": [
				{"type": "thinking", "text": "ignored"},
				{"type": "text", "text": "Hello "},
				{"type": "text", "text": "World"}
			],
			"usage": {
				"input_tokens": 25,
				"output_tokens": 10
			}
		}`))
	}))
	defer srv.Close()

	p := newTestProvider(t, srv.URL)
	res, err := p.Ask(context.Background(), core.ModelRequest{
		RequestID: "req-1",
		Prompt:    "Say hello",
	})
	if err != nil {
		t.Fatalf("Ask failed: %v", err)
	}
	if res.Content != "Hello World" {
		t.Errorf("Content = %q, want %q", res.Content, "Hello World")
	}
	if !res.Completed {
		t.Errorf("expected Completed = true")
	}
	if res.ModelObserved != "claude-sonnet-4-20250514" {
		t.Errorf("ModelObserved = %q", res.ModelObserved)
	}
	if res.Usage == nil || res.Usage.InputTokens != 25 || res.Usage.OutputTokens != 10 {
		t.Errorf("unexpected Usage: %+v", res.Usage)
	}
}

func TestProvider_Ask_429ThenSuccess(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := calls.Add(1)
		if n == 1 {
			w.Header().Set("Retry-After", "0")
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":{"message":"rate limited"}}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"model": "claude-sonnet-4-20250514",
			"stop_reason": "end_turn",
			"content": [{"type": "text", "text": "recovered"}]
		}`))
	}))
	defer srv.Close()

	p := newTestProvider(t, srv.URL)
	res, err := p.Ask(context.Background(), core.ModelRequest{
		RequestID: "req-retry",
		Prompt:    "test retry",
	})
	if err != nil {
		t.Fatalf("expected retry to succeed, got: %v", err)
	}
	if calls.Load() != 2 {
		t.Errorf("expected 2 calls, got %d", calls.Load())
	}
	if res.Content != "recovered" {
		t.Errorf("Content = %q, want \"recovered\"", res.Content)
	}
	if res.Usage != nil {
		t.Errorf("expected nil Usage when omitted by server, got %+v", res.Usage)
	}
}

func TestProvider_Ask_401UnauthorizedNoRetry(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":{"message":"invalid x-api-key"}}`))
	}))
	defer srv.Close()

	p := newTestProvider(t, srv.URL)
	_, err := p.Ask(context.Background(), core.ModelRequest{
		RequestID: "req-401",
		Prompt:    "auth test",
	})
	if !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized, got: %v", err)
	}
	if calls.Load() != 1 {
		t.Errorf("expected 401 not to retry (1 call), got %d calls", calls.Load())
	}
	if strings.Contains(err.Error(), "sk-ant-test-secret") {
		t.Errorf("error message leaked API key: %v", err)
	}
}

func TestProvider_Ask_MaxTokensIncomplete(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"model": "claude-sonnet-4-20250514",
			"stop_reason": "max_tokens",
			"content": [{"type": "text", "text": "truncated..."}]
		}`))
	}))
	defer srv.Close()

	p := newTestProvider(t, srv.URL)
	res, err := p.Ask(context.Background(), core.ModelRequest{
		RequestID: "req-trunc",
		Prompt:    "long output",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if res.Completed {
		t.Errorf("expected Completed = false when stop_reason is max_tokens")
	}
}

func TestProvider_Ask_ContextCancel(t *testing.T) {
	done := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-done:
		}
	}))
	defer srv.Close()
	defer close(done)

	p := newTestProvider(t, srv.URL)
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		time.Sleep(20 * time.Millisecond)
		cancel()
	}()

	_, err := p.Ask(ctx, core.ModelRequest{
		RequestID: "req-cancel",
		Prompt:    "cancel me",
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got: %v", err)
	}
}

func TestProvider_Ask_CacheControlAndSystem(t *testing.T) {
	var capturedBody string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		buf := make([]byte, r.ContentLength)
		_, _ = r.Body.Read(buf)
		capturedBody = string(buf)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"id": "msg_cache",
			"model": "claude-sonnet-4-20250514",
			"stop_reason": "end_turn",
			"content": [{"type": "text", "text": "cached ok"}],
			"usage": {
				"input_tokens": 120,
				"output_tokens": 8,
				"cache_creation_input_tokens": 1100,
				"cache_read_input_tokens": 900
			}
		}`))
	}))
	defer srv.Close()

	p := newTestProvider(t, srv.URL)
	longPrefix := strings.Repeat("codebase context line\n", 80)
	longSys := strings.Repeat("system rules\n", 100)
	res, err := p.Ask(context.Background(), core.ModelRequest{
		RequestID:   "req-cache",
		System:      longSys,
		CachePrefix: longPrefix,
		Prompt:      "Respond with JSON.",
		Options:     map[string]string{"cache_ttl": "1h", "effort": "medium", "thinking": "adaptive"},
	})
	if err != nil {
		t.Fatalf("Ask failed: %v", err)
	}
	if res.Usage == nil || res.Usage.CacheCreationInputTokens != 1100 || res.Usage.CacheReadInputTokens != 900 {
		t.Fatalf("expected cache token usage, got %+v", res.Usage)
	}
	if !strings.Contains(capturedBody, `"cache_control":{"type":"ephemeral","ttl":"1h"}`) {
		t.Errorf("expected 1h ephemeral cache_control in request body, got: %s", capturedBody)
	}
	if !strings.Contains(capturedBody, `"thinking":{"type":"adaptive"}`) {
		t.Errorf("expected adaptive thinking in request body, got: %s", capturedBody)
	}
	if !strings.Contains(capturedBody, `"output_config":{"effort":"medium"}`) {
		t.Errorf("expected effort output_config in request body, got: %s", capturedBody)
	}
}

func TestProvider_Ask_429UnifiedRateLimitResetHeader(t *testing.T) {
	resetUnix := time.Now().Add(45 * time.Minute).Unix()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Anthropic-Ratelimit-Unified-5h-Reset", strconv.FormatInt(resetUnix, 10))
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`{"error":{"type":"rate_limit_error","message":"Number of request tokens has exceeded your rate limit"}}`))
	}))
	defer srv.Close()

	p := newTestProvider(t, srv.URL)
	_, err := p.Ask(context.Background(), core.ModelRequest{
		RequestID: "req-429-reset",
		Prompt:    "quota check",
	})
	if err == nil {
		t.Fatal("expected error on 429")
	}
	if !strings.Contains(err.Error(), "resets in") || !strings.Contains(err.Error(), "rate_limit_error") {
		t.Errorf("expected reset duration and error type in error, got: %v", err)
	}
}

func TestProvider_Ask_LiveOptIn(t *testing.T) {
	if os.Getenv("APW_LIVE_TEST") != "1" {
		t.Skip("skipping live API test; set APW_LIVE_TEST=1 to enable")
	}

	p, err := New(config.ProviderConfig{
		Type:       config.ProviderAPI,
		Model:      "claude-3-5-haiku-latest",
		APIKeyEnv:  "ANTHROPIC_API_KEY",
		TimeoutSec: 30,
	})
	if err != nil {
		t.Fatalf("live provider init failed: %v", err)
	}

	res, err := p.Ask(context.Background(), core.ModelRequest{
		RequestID: "live-1",
		Prompt:    "Reply with the single word OK.",
	})
	if err != nil {
		t.Fatalf("live Ask failed: %v", err)
	}
	if res.Content == "" {
		t.Fatal("expected non-empty live response")
	}
}

func TestAnthropicSSETokenStreaming(t *testing.T) {
	var sawStreamFlag bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		sawStreamFlag, _ = body["stream"].(bool)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte(
			"event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"model\":\"claude-sonnet-4\",\"usage\":{\"input_tokens\":50,\"cache_read_input_tokens\":40}}}\n\n" +
				"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"Hello \"}}\n\n" +
				"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"APW!\"}}\n\n" +
				"event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":9}}\n\n",
		))
	}))
	defer server.Close()

	t.Setenv("TEST_STREAM_KEY", "sk-test-stream")
	p, err := New(config.ProviderConfig{
		Type:       config.ProviderAPI,
		Endpoint:   server.URL,
		Model:      "claude-sonnet-4",
		APIKeyEnv:  "TEST_STREAM_KEY",
		TimeoutSec: 15,
	})
	if err != nil {
		t.Fatal(err)
	}
	var chunks []string
	res, err := p.Ask(context.Background(), core.ModelRequest{
		RequestID: "stream-1",
		Prompt:    "Say hi",
		OnToken:   func(delta string) { chunks = append(chunks, delta) },
	})
	if err != nil {
		t.Fatalf("streaming Ask failed: %v", err)
	}
	if !sawStreamFlag {
		t.Fatal("expected stream=true in Anthropic request body")
	}
	if res.Content != "Hello APW!" || len(chunks) != 2 || !res.Completed {
		t.Fatalf("unexpected streaming result: content=%q chunks=%v completed=%v", res.Content, chunks, res.Completed)
	}
	if res.Usage == nil || res.Usage.CacheReadInputTokens != 40 || res.Usage.OutputTokens != 9 {
		t.Fatalf("unexpected streaming usage: %+v", res.Usage)
	}
}

func TestListModels_AnthropicStatusesAndRedaction(t *testing.T) {
	t.Run("success", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodGet {
				t.Errorf("method = %s, want GET", r.Method)
			}
			if r.URL.Path != "/v1/models" {
				t.Errorf("path = %s, want /v1/models", r.URL.Path)
			}
			if r.Header.Get("x-api-key") != "sk-ant-list-secret" {
				t.Errorf("x-api-key = %q, want sk-ant-list-secret", r.Header.Get("x-api-key"))
			}
			if r.Header.Get("anthropic-version") != "2023-06-01" {
				t.Errorf("anthropic-version = %q", r.Header.Get("anthropic-version"))
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"data":[{"id":"claude-sonnet-5-5"},{"id":"claude-haiku-4-5"},{"id":"claude-sonnet-5-5"}]}`))
		}))
		defer srv.Close()

		t.Setenv("APW_TEST_LIST_ANTHROPIC", "sk-ant-list-secret")
		models, err := ListModels(context.Background(), config.ProviderConfig{
			Type:      config.ProviderAPI,
			Endpoint:  srv.URL,
			APIKeyEnv: "APW_TEST_LIST_ANTHROPIC",
		})
		if err != nil {
			t.Fatalf("ListModels failed: %v", err)
		}
		if len(models) != 2 || models[0] != "claude-sonnet-5-5" || models[1] != "claude-haiku-4-5" {
			t.Fatalf("models = %v", models)
		}
	})

	t.Run("unauthorized_and_redacted", func(t *testing.T) {
		secret := "sk-ant-secret-xyz-999"
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":{"type":"authentication_error","message":"bad key ` + secret + `"}}`))
		}))
		defer srv.Close()

		_, err := ListModelsWithKey(context.Background(), config.ProviderConfig{
			Type:     config.ProviderAPI,
			Endpoint: srv.URL + "/v1",
		}, secret)
		if err == nil {
			t.Fatal("expected error on 401")
		}
		if !errors.Is(err, ErrUnauthorized) {
			t.Fatalf("expected ErrUnauthorized, got %v", err)
		}
		var coded interface{ ProbeCode() string }
		if !errors.As(err, &coded) || coded.ProbeCode() != "unauthorized" {
			t.Fatalf("expected probe code unauthorized, got %v", err)
		}
		if strings.Contains(err.Error(), secret) {
			t.Fatalf("secret leaked in error: %v", err)
		}
	})

	t.Run("not_found", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusNotFound)
		}))
		defer srv.Close()

		_, err := ListModelsWithKey(context.Background(), config.ProviderConfig{
			Type:     config.ProviderAPI,
			Endpoint: srv.URL,
		}, "sk-ant-ok")
		var coded interface{ ProbeCode() string }
		if !errors.As(err, &coded) || coded.ProbeCode() != "not_found" {
			t.Fatalf("expected not_found, got %v", err)
		}
	})

	t.Run("timeout", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			select {
			case <-r.Context().Done():
			case <-time.After(500 * time.Millisecond):
			}
		}))
		defer srv.Close()

		ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
		defer cancel()
		_, err := ListModelsWithKey(ctx, config.ProviderConfig{
			Type:     config.ProviderAPI,
			Endpoint: srv.URL,
		}, "sk-ant-ok")
		var coded interface{ ProbeCode() string }
		if !errors.As(err, &coded) || coded.ProbeCode() != "timeout" {
			t.Fatalf("expected timeout, got %v", err)
		}
	})

	t.Run("missing_api_key_no_network", func(t *testing.T) {
		var called atomic.Bool
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			called.Store(true)
			w.WriteHeader(http.StatusOK)
		}))
		defer srv.Close()

		const missingEnv = "APW_TEST_MISSING_ANTHROPIC"
		t.Setenv(missingEnv, "")

		for _, cfg := range []config.ProviderConfig{
			{Type: config.ProviderAPI, Endpoint: srv.URL, APIKeyEnv: missingEnv},
			{Type: config.ProviderAPI, Endpoint: srv.URL},
		} {
			_, err := ListModels(context.Background(), cfg)
			if err == nil {
				t.Fatal("expected error when API key is missing")
			}
			if !errors.Is(err, ErrUnauthorized) {
				t.Fatalf("expected ErrUnauthorized, got %v", err)
			}
			var coded interface{ ProbeCode() string }
			if !errors.As(err, &coded) || coded.ProbeCode() != "unauthorized" {
				t.Fatalf("expected unauthorized probe code, got %v", err)
			}
			if strings.Contains(err.Error(), missingEnv) {
				t.Fatalf("env var name leaked in error message: %v", err)
			}
		}
		if called.Load() {
			t.Fatal("expected no HTTP call to endpoint when API key is missing")
		}
	})
}


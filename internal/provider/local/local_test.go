package local

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/apw-dev/apw-agent/internal/config"
	"github.com/apw-dev/apw-agent/internal/core"
)

func newTestLocalProvider(t *testing.T, serverURL string) *Provider {
	t.Helper()
	p, err := New(config.ProviderConfig{
		Type:       config.ProviderLocal,
		Endpoint:   serverURL,
		Model:      "qwen2.5-coder:7b",
		TimeoutSec: 5,
	})
	if err != nil {
		t.Fatalf("New local provider failed: %v", err)
	}
	p.BaseDelay = 5 * time.Millisecond
	return p
}

func TestProvider_Ask_Success(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			t.Errorf("unexpected path: %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"model": "qwen2.5-coder:7b",
			"choices": [
				{
					"message": {"role": "assistant", "content": "package main"},
					"finish_reason": "stop"
				}
			],
			"usage": {
				"prompt_tokens": 18,
				"completion_tokens": 4
			}
		}`))
	}))
	defer srv.Close()

	p := newTestLocalProvider(t, srv.URL)
	res, err := p.Ask(context.Background(), core.ModelRequest{
		RequestID: "req-local-1",
		Prompt:    "Write package main",
	})
	if err != nil {
		t.Fatalf("Ask failed: %v", err)
	}
	if res.Content != "package main" {
		t.Errorf("Content = %q, want %q", res.Content, "package main")
	}
	if !res.Completed {
		t.Errorf("expected Completed = true")
	}
	if res.ModelObserved != "qwen2.5-coder:7b" {
		t.Errorf("ModelObserved = %q", res.ModelObserved)
	}
	if res.Usage == nil || res.Usage.InputTokens != 18 || res.Usage.OutputTokens != 4 {
		t.Errorf("unexpected Usage: %+v", res.Usage)
	}
}

func TestProvider_Ask_503ThenSuccess(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"model": "qwen2.5-coder:7b",
			"choices": [{"message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}]
		}`))
	}))
	defer srv.Close()

	p := newTestLocalProvider(t, srv.URL)
	res, err := p.Ask(context.Background(), core.ModelRequest{
		RequestID: "req-retry",
		Prompt:    "ping",
	})
	if err != nil {
		t.Fatalf("expected retry to succeed, got: %v", err)
	}
	if calls.Load() != 2 || res.Content != "ok" {
		t.Errorf("calls = %d, content = %q", calls.Load(), res.Content)
	}
}

func TestProvider_Ask_LengthIncomplete(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"model": "qwen2.5-coder:7b",
			"choices": [{"message": {"role": "assistant", "content": "partial"}, "finish_reason": "length"}]
		}`))
	}))
	defer srv.Close()

	p := newTestLocalProvider(t, srv.URL)
	res, err := p.Ask(context.Background(), core.ModelRequest{
		RequestID: "req-len",
		Prompt:    "long",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if res.Completed {
		t.Errorf("expected Completed = false when finish_reason == length")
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

	p := newTestLocalProvider(t, srv.URL)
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

func TestProvider_Ask_LiveOptIn(t *testing.T) {
	if os.Getenv("APW_LIVE_TEST") != "1" {
		t.Skip("skipping live local provider test; set APW_LIVE_TEST=1 to enable")
	}

	p, err := New(config.ProviderConfig{
		Type:       config.ProviderLocal,
		Model:      "qwen2.5-coder:7b",
		TimeoutSec: 30,
	})
	if err != nil {
		t.Fatal(err)
	}
	res, err := p.Ask(context.Background(), core.ModelRequest{
		RequestID: "live-local-1",
		Prompt:    "Reply with OK",
	})
	if err != nil {
		t.Fatalf("live local Ask failed: %v", err)
	}
	if res.Content == "" {
		t.Fatal("expected non-empty live local response")
	}
}

func TestProviderRequiresExplicitCompletedResponse(t *testing.T) {
	for _, reason := range []string{"", "length", "tool_calls", "function_call", "content_filter", "stop"} {
		t.Run(reason, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": "partial"}, "finish_reason": reason}}})
			}))
			defer server.Close()
			provider := newTestLocalProvider(t, server.URL)
			response, err := provider.Ask(context.Background(), core.ModelRequest{Prompt: "test"})
			if err != nil {
				t.Fatal(err)
			}
			if response.Completed != (reason == "stop") {
				t.Fatalf("finish_reason=%q was accepted as completed", reason)
			}
		})
	}
}

func TestPromptCachingPrefixAndChatCompletionsURL(t *testing.T) {
	cases := map[string]string{
		"http://127.0.0.1:11434":                                  "http://127.0.0.1:11434/v1/chat/completions",
		"https://api.openai.com":                                  "https://api.openai.com/v1/chat/completions",
		"https://api.openai.com/v1":                               "https://api.openai.com/v1/chat/completions",
		"https://generativelanguage.googleapis.com/v1beta/openai": "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
		"https://example.com/v1/chat/completions":                 "https://example.com/v1/chat/completions",
	}
	for in, want := range cases {
		if got := chatCompletionsURL(in); got != want {
			t.Fatalf("chatCompletionsURL(%q) = %q, want %q", in, got, want)
		}
	}

	var captured chatCompletionRequest
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := json.NewDecoder(r.Body).Decode(&captured); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []any{map[string]any{
				"message":       map[string]string{"content": "ok"},
				"finish_reason": "stop",
			}},
			"usage": map[string]any{
				"prompt_tokens":     120,
				"completion_tokens": 15,
				"prompt_tokens_details": map[string]any{
					"cached_tokens": 96,
				},
			},
		})
	}))
	defer server.Close()

	provider := newTestLocalProvider(t, server.URL)
	resp, err := provider.Ask(context.Background(), core.ModelRequest{
		System:      "You are APW.",
		CachePrefix: "STATIC_REPO_CONTEXT",
		Prompt:      "STATIC_REPO_CONTEXT\nFix bug in main.go",
	})
	if err != nil {
		t.Fatalf("Ask failed: %v", err)
	}
	if len(captured.Messages) != 2 || captured.Messages[0].Role != "system" || captured.Messages[1].Role != "user" {
		t.Fatalf("expected [system, user] messages for prefix caching, got %+v", captured.Messages)
	}
	if captured.Messages[1].Content != "Fix bug in main.go" {
		t.Fatalf("expected user message to contain only dynamic tail, got %q", captured.Messages[1].Content)
	}
	if resp.Usage == nil || resp.Usage.CacheReadInputTokens != 96 {
		t.Fatalf("expected CacheReadInputTokens=96, got %+v", resp.Usage)
	}
}

func TestOpenAISSETokenStreaming(t *testing.T) {
	var sawStreamFlag bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		sawStreamFlag, _ = body["stream"].(bool)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte(
			"data: {\"model\":\"gpt-4.1\",\"choices\":[{\"delta\":{\"content\":\"Stream \"}}]}\n\n" +
				"data: {\"model\":\"gpt-4.1\",\"choices\":[{\"delta\":{\"content\":\"works\"},\"finish_reason\":\"stop\"}]}\n\n" +
				"data: {\"model\":\"gpt-4.1\",\"choices\":[],\"usage\":{\"prompt_tokens\":80,\"completion_tokens\":6,\"prompt_tokens_details\":{\"cached_tokens\":64}}}\n\n" +
				"data: [DONE]\n\n",
		))
	}))
	defer server.Close()

	provider := newTestLocalProvider(t, server.URL)
	var chunks []string
	resp, err := provider.Ask(context.Background(), core.ModelRequest{
		RequestID: "oa-stream-1",
		Prompt:    "hi",
		OnToken:   func(delta string) { chunks = append(chunks, delta) },
	})
	if err != nil {
		t.Fatalf("OpenAI streaming Ask failed: %v", err)
	}
	if !sawStreamFlag {
		t.Fatal("expected stream=true in OpenAI request body")
	}
	if resp.Content != "Stream works" || len(chunks) != 2 || !resp.Completed {
		t.Fatalf("unexpected OpenAI stream result: content=%q chunks=%v completed=%v", resp.Content, chunks, resp.Completed)
	}
	if resp.Usage == nil || resp.Usage.CacheReadInputTokens != 64 {
		t.Fatalf("expected cached_tokens=64, got %+v", resp.Usage)
	}
}

func TestListModels_OpenAIAndOllama(t *testing.T) {
	t.Run("openai_compat_success", func(t *testing.T) {
		var sawPath, sawAuth string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			sawPath = r.URL.Path
			sawAuth = r.Header.Get("Authorization")
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"data":[{"id":"meta/llama-3.3-70b-instruct"},{"id":"qwen/qwen2.5-72b-instruct"}]}`))
		}))
		defer srv.Close()

		models, err := ListModelsWithKey(context.Background(), config.ProviderConfig{
			Type:     config.ProviderOpenAI,
			Endpoint: srv.URL + "/v1beta/openai",
		}, "nvapi-key-123")
		if err != nil {
			t.Fatalf("ListModelsWithKey failed: %v", err)
		}
		if sawPath != "/v1beta/openai/models" {
			t.Fatalf("path = %q, want /v1beta/openai/models", sawPath)
		}
		if sawAuth != "Bearer nvapi-key-123" {
			t.Fatalf("Authorization = %q", sawAuth)
		}
		if len(models) != 2 || models[0] != "meta/llama-3.3-70b-instruct" {
			t.Fatalf("models = %v", models)
		}
	})

	t.Run("ollama_tags_no_auth", func(t *testing.T) {
		var sawPath, sawAuth string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			sawPath = r.URL.Path
			sawAuth = r.Header.Get("Authorization")
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"models":[{"name":"qwen2.5-coder:7b"},{"model":"llama3.2:latest"}]}`))
		}))
		defer srv.Close()

		models, err := ListModels(context.Background(), config.ProviderConfig{
			Type:     config.ProviderLocal,
			Endpoint: srv.URL,
		})
		if err != nil {
			t.Fatalf("Ollama ListModels failed: %v", err)
		}
		if sawPath != "/api/tags" {
			t.Fatalf("path = %q, want /api/tags", sawPath)
		}
		if sawAuth != "" {
			t.Fatalf("expected no Authorization header for local Ollama, got %q", sawAuth)
		}
		if len(models) != 2 || models[0] != "qwen2.5-coder:7b" || models[1] != "llama3.2:latest" {
			t.Fatalf("models = %v", models)
		}
	})

	t.Run("401_404_timeout_and_redaction", func(t *testing.T) {
		secret := "gsk_super_secret_token_value"
		srv401 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":{"message":"invalid token ` + secret + `"}}`))
		}))
		defer srv401.Close()

		_, err := ListModelsWithKey(context.Background(), config.ProviderConfig{
			Type:     config.ProviderOpenAI,
			Endpoint: srv401.URL + "/v1",
		}, secret)
		var coded interface{ ProbeCode() string }
		if !errors.As(err, &coded) || coded.ProbeCode() != "unauthorized" {
			t.Fatalf("expected unauthorized, got %v", err)
		}
		if strings.Contains(err.Error(), secret) {
			t.Fatalf("secret leaked in error: %v", err)
		}

		srv404 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusNotFound)
		}))
		defer srv404.Close()

		_, err = ListModelsWithKey(context.Background(), config.ProviderConfig{
			Type:     config.ProviderOpenAI,
			Endpoint: srv404.URL + "/v1",
		}, "ok")
		if !errors.As(err, &coded) || coded.ProbeCode() != "not_found" {
			t.Fatalf("expected not_found, got %v", err)
		}

		srvSlow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			select {
			case <-r.Context().Done():
			case <-time.After(500 * time.Millisecond):
			}
		}))
		defer srvSlow.Close()

		ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
		defer cancel()
		_, err = ListModelsWithKey(ctx, config.ProviderConfig{
			Type:     config.ProviderOpenAI,
			Endpoint: srvSlow.URL + "/v1",
		}, "ok")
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

		const missingEnv = "APW_TEST_MISSING_OPENAI"
		t.Setenv(missingEnv, "")

		for _, cfg := range []config.ProviderConfig{
			{Type: config.ProviderOpenAI, Endpoint: srv.URL + "/v1", APIKeyEnv: missingEnv},
			{Type: config.ProviderOpenAI, Endpoint: srv.URL + "/v1"},
		} {
			_, err := ListModels(context.Background(), cfg)
			if err == nil {
				t.Fatal("expected error when OpenAI API key is missing")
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
			t.Fatal("expected no HTTP call to endpoint when OpenAI API key is missing")
		}
	})
}

func newTestOpenAIProvider(t *testing.T, serverURL string, maxRetries *int) *Provider {
	t.Helper()
	t.Setenv("APW_TEST_OPENAI_API_KEY", "test-fake-openai-key")
	p, err := New(config.ProviderConfig{
		Type:       config.ProviderOpenAI,
		Endpoint:   serverURL,
		Model:      "meta/llama-3.3-70b-instruct",
		APIKeyEnv:  "APW_TEST_OPENAI_API_KEY",
		TimeoutSec: 5,
		MaxRetries: maxRetries,
	})
	if err != nil {
		t.Fatalf("New OpenAI provider failed: %v", err)
	}
	return p
}

func TestOpenAIProvider_Ask_429RetryBackoffAndJitter(t *testing.T) {
	t.Run("defaults_and_recovers_after_429_burst", func(t *testing.T) {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") != "Bearer test-fake-openai-key" {
				t.Errorf("unexpected Authorization header: %q", r.Header.Get("Authorization"))
			}
			if calls.Add(1) <= 3 {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusTooManyRequests)
				_, _ = w.Write([]byte(`{"error":{"message":"rate limit exceeded"}}`))
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"model": "meta/llama-3.3-70b-instruct",
				"choices": [{"message": {"role": "assistant", "content": "recovered from 429"}, "finish_reason": "stop"}]
			}`))
		}))
		defer srv.Close()

		p := newTestOpenAIProvider(t, srv.URL, nil)
		if p.Name() != "openai" {
			t.Fatalf("Name() = %q, want openai", p.Name())
		}
		if p.MaxRetries != defaultMaxRetries {
			t.Fatalf("MaxRetries = %d, want %d", p.MaxRetries, defaultMaxRetries)
		}
		if p.BaseDelay != defaultOpenAIBaseDelay {
			t.Fatalf("BaseDelay = %v, want %v", p.BaseDelay, defaultOpenAIBaseDelay)
		}
		if p.MaxRetryDelay != maxRetryDelay {
			t.Fatalf("MaxRetryDelay = %v, want %v", p.MaxRetryDelay, maxRetryDelay)
		}

		p.BaseDelay = 10 * time.Millisecond
		start := time.Now()
		res, err := p.Ask(context.Background(), core.ModelRequest{
			RequestID: "req-openai-429-ok",
			Prompt:    "ping",
		})
		elapsed := time.Since(start)
		if err != nil {
			t.Fatalf("expected retry to recover from 429, got: %v", err)
		}
		if calls.Load() != 4 {
			t.Fatalf("calls = %d, want 4", calls.Load())
		}
		if res.Content != "recovered from 429" || !res.Completed {
			t.Fatalf("unexpected response: %+v", res)
		}
		// 10ms + 20ms + 40ms minimum exponential backoff before jitter
		if elapsed < 65*time.Millisecond {
			t.Fatalf("expected exponential backoff >= 65ms, elapsed %v", elapsed)
		}
	})

	t.Run("exhausts_retries_and_honors_zero_override", func(t *testing.T) {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			w.WriteHeader(http.StatusTooManyRequests)
		}))
		defer srv.Close()

		p := newTestOpenAIProvider(t, srv.URL, nil)
		p.BaseDelay = 2 * time.Millisecond
		_, err := p.Ask(context.Background(), core.ModelRequest{Prompt: "ping"})
		if err == nil || !strings.Contains(err.Error(), "429") || !strings.Contains(err.Error(), "openai") {
			t.Fatalf("expected transient openai 429 error, got: %v", err)
		}
		if calls.Load() != 4 {
			t.Fatalf("calls = %d, want 4 (1 + 3 retries)", calls.Load())
		}

		calls.Store(0)
		zero := 0
		pNoRetry := newTestOpenAIProvider(t, srv.URL, &zero)
		if pNoRetry.MaxRetries != 0 {
			t.Fatalf("MaxRetries = %d, want 0", pNoRetry.MaxRetries)
		}
		_, err = pNoRetry.Ask(context.Background(), core.ModelRequest{Prompt: "ping"})
		if err == nil || !strings.Contains(err.Error(), "429") {
			t.Fatalf("expected 429 error with retries disabled, got: %v", err)
		}
		if calls.Load() != 1 {
			t.Fatalf("calls with max_retries=0 = %d, want 1", calls.Load())
		}
	})
}

func TestOpenAIProvider_Ask_429RetryAfterAndCap(t *testing.T) {
	if got := parseRetryAfter("5"); got != 5*time.Second {
		t.Fatalf("parseRetryAfter(\"5\") = %v, want 5s", got)
	}
	if got := parseRetryAfter("1.5"); got != 1500*time.Millisecond {
		t.Fatalf("parseRetryAfter(\"1.5\") = %v, want 1.5s", got)
	}
	if got := parseRetryAfter("0"); got != 0 {
		t.Fatalf("parseRetryAfter(\"0\") = %v, want 0", got)
	}
	if got := parseRetryAfter("-2"); got != 0 {
		t.Fatalf("parseRetryAfter(\"-2\") = %v, want 0", got)
	}
	if got := parseRetryAfter("not-a-date"); got != 0 {
		t.Fatalf("parseRetryAfter(\"not-a-date\") = %v, want 0", got)
	}
	futureDate := time.Now().Add(8 * time.Second).UTC().Format(http.TimeFormat)
	if got := parseRetryAfter(futureDate); got < 5*time.Second || got > 9*time.Second {
		t.Fatalf("parseRetryAfter(HTTP-date) = %v, want ~8s", got)
	}

	t.Run("honors_retry_after_header", func(t *testing.T) {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if calls.Add(1) == 1 {
				w.Header().Set("Retry-After", "1")
				w.WriteHeader(http.StatusTooManyRequests)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"model": "meta/llama-3.3-70b-instruct",
				"choices": [{"message": {"role": "assistant", "content": "after 1s"}, "finish_reason": "stop"}]
			}`))
		}))
		defer srv.Close()

		one := 1
		p := newTestOpenAIProvider(t, srv.URL, &one)
		p.BaseDelay = 1 * time.Millisecond // proves Retry-After: 1s drove the delay rather than BaseDelay
		start := time.Now()
		res, err := p.Ask(context.Background(), core.ModelRequest{Prompt: "ping"})
		elapsed := time.Since(start)
		if err != nil {
			t.Fatalf("Ask failed: %v", err)
		}
		if calls.Load() != 2 || res.Content != "after 1s" {
			t.Fatalf("calls=%d, res=%+v", calls.Load(), res)
		}
		if elapsed < 900*time.Millisecond {
			t.Fatalf("expected Retry-After wait ~1s, elapsed only %v", elapsed)
		}
	})

	t.Run("caps_large_retry_after_at_max_retry_delay", func(t *testing.T) {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if calls.Add(1) == 1 {
				w.Header().Set("Retry-After", "120")
				w.WriteHeader(http.StatusTooManyRequests)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"model": "meta/llama-3.3-70b-instruct",
				"choices": [{"message": {"role": "assistant", "content": "capped"}, "finish_reason": "stop"}]
			}`))
		}))
		defer srv.Close()

		p := newTestOpenAIProvider(t, srv.URL, nil)
		if p.MaxRetryDelay != 20*time.Second {
			t.Fatalf("default MaxRetryDelay = %v, want 20s", p.MaxRetryDelay)
		}
		p.MaxRetryDelay = 30 * time.Millisecond
		start := time.Now()
		res, err := p.Ask(context.Background(), core.ModelRequest{Prompt: "ping"})
		elapsed := time.Since(start)
		if err != nil {
			t.Fatalf("Ask failed: %v", err)
		}
		if calls.Load() != 2 || res.Content != "capped" {
			t.Fatalf("calls=%d, res=%+v", calls.Load(), res)
		}
		if elapsed > 400*time.Millisecond {
			t.Fatalf("expected Retry-After to be capped, elapsed %v", elapsed)
		}
	})

	t.Run("respects_context_cancel_during_retry_after_wait", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Retry-After", "30")
			w.WriteHeader(http.StatusTooManyRequests)
		}))
		defer srv.Close()

		p := newTestOpenAIProvider(t, srv.URL, nil)
		ctx, cancel := context.WithCancel(context.Background())
		go func() {
			time.Sleep(25 * time.Millisecond)
			cancel()
		}()

		start := time.Now()
		_, err := p.Ask(ctx, core.ModelRequest{Prompt: "ping"})
		elapsed := time.Since(start)
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context.Canceled, got: %v", err)
		}
		if elapsed > 500*time.Millisecond {
			t.Fatalf("expected cancel to abort 20s backoff wait promptly, elapsed %v", elapsed)
		}
	})
}

func TestOpenAIProvider_Ask_Stream429Retry(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte(
			"data: {\"model\":\"meta/llama-3.3-70b-instruct\",\"choices\":[{\"delta\":{\"content\":\"Stream \"}}]}\n\n" +
				"data: {\"model\":\"meta/llama-3.3-70b-instruct\",\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}\n\n" +
				"data: [DONE]\n\n",
		))
	}))
	defer srv.Close()

	p := newTestOpenAIProvider(t, srv.URL, nil)
	p.BaseDelay = 5 * time.Millisecond
	var tokens []string
	res, err := p.Ask(context.Background(), core.ModelRequest{
		RequestID: "req-stream-429",
		Prompt:    "hi",
		OnToken: func(tok string) {
			tokens = append(tokens, tok)
		},
	})
	if err != nil {
		t.Fatalf("streaming retry failed: %v", err)
	}
	if calls.Load() != 2 || res.Content != "Stream ok" || strings.Join(tokens, "") != "Stream ok" {
		t.Fatalf("calls=%d, content=%q, tokens=%v", calls.Load(), res.Content, tokens)
	}
}

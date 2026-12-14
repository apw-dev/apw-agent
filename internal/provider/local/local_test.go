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

	"github.com/apiwat/apw-agent/internal/config"
	"github.com/apiwat/apw-agent/internal/core"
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



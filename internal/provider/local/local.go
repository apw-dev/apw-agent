package local

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/apw-dev/apw-agent/internal/config"
	"github.com/apw-dev/apw-agent/internal/core"
)

const (
	defaultEndpoint        = "http://127.0.0.1:11434"
	defaultMaxRetries      = 3
	defaultBaseDelay       = 200 * time.Millisecond
	defaultOpenAIBaseDelay = 1500 * time.Millisecond
	maxRetryDelay          = 20 * time.Second
)

// Provider implements provider.Provider using an OpenAI-compatible /v1/chat/completions endpoint.
type Provider struct {
	cfg           config.ProviderConfig
	endpoint      string
	apiKey        string
	timeout       time.Duration
	client        *http.Client
	MaxRetries    int
	BaseDelay     time.Duration
	MaxRetryDelay time.Duration
}

// New creates a Local or OpenAI-compatible Provider from a validated ProviderConfig.
func New(cfg config.ProviderConfig) (*Provider, error) {
	if strings.TrimSpace(cfg.Model) == "" {
		return nil, errors.New("local provider: model is required")
	}

	endpoint := strings.TrimRight(strings.TrimSpace(cfg.Endpoint), "/")
	if endpoint == "" {
		if cfg.Type == config.ProviderOpenAI {
			endpoint = "https://api.openai.com"
		} else {
			endpoint = defaultEndpoint
		}
	}

	var apiKey string
	if strings.TrimSpace(cfg.APIKeyEnv) != "" {
		k, err := cfg.APIKey()
		if err != nil && cfg.Type == config.ProviderOpenAI {
			return nil, err
		}
		apiKey = k
	}

	var timeout time.Duration
	if cfg.TimeoutSec > 0 && cfg.TimeoutSec != 60 && cfg.TimeoutSec != 120 && cfg.TimeoutSec != 180 {
		timeout = time.Duration(cfg.TimeoutSec) * time.Second
	}

	maxRetries := defaultMaxRetries
	if cfg.MaxRetries != nil {
		maxRetries = *cfg.MaxRetries
		if maxRetries < 0 {
			maxRetries = 0
		}
	}
	baseDelay := defaultBaseDelay
	if cfg.Type == config.ProviderOpenAI {
		baseDelay = defaultOpenAIBaseDelay
	}

	return &Provider{
		cfg:           cfg,
		endpoint:      endpoint,
		apiKey:        apiKey,
		timeout:       timeout,
		client:        &http.Client{},
		MaxRetries:    maxRetries,
		BaseDelay:     baseDelay,
		MaxRetryDelay: maxRetryDelay,
	}, nil
}

// Name returns the provider identifier.
func (p *Provider) Name() string {
	if p.cfg.Type == config.ProviderOpenAI {
		return "openai"
	}
	return "local"
}

type chatStreamOptions struct {
	IncludeUsage bool `json:"include_usage,omitempty"`
}

type chatCompletionRequest struct {
	Model          string             `json:"model"`
	Messages       []chatMessage      `json:"messages"`
	PromptCacheKey string             `json:"prompt_cache_key,omitempty"`
	Stream         bool               `json:"stream,omitempty"`
	StreamOptions  *chatStreamOptions `json:"stream_options,omitempty"`
}

type chatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type chatCompletionResponse struct {
	Model   string       `json:"model"`
	Choices []chatChoice `json:"choices"`
	Usage   *chatUsage   `json:"usage,omitempty"`
}

type chatChoice struct {
	Message      chatMessage `json:"message"`
	FinishReason string      `json:"finish_reason"`
}

type chatPromptTokensDetails struct {
	CachedTokens int `json:"cached_tokens,omitempty"`
}

type chatUsage struct {
	PromptTokens        int                      `json:"prompt_tokens"`
	CompletionTokens    int                      `json:"completion_tokens"`
	PromptTokensDetails *chatPromptTokensDetails `json:"prompt_tokens_details,omitempty"`
}

func chatCompletionsURL(endpoint string) string {
	ep := strings.TrimRight(strings.TrimSpace(endpoint), "/")
	if strings.HasSuffix(ep, "/chat/completions") {
		return ep
	}
	if strings.HasSuffix(ep, "/v1") || strings.HasSuffix(ep, "/openai") {
		return ep + "/chat/completions"
	}
	return ep + "/v1/chat/completions"
}

func buildPromptCacheKey(model, prefix string) string {
	sum := sha256.Sum256([]byte(model + "\n" + prefix))
	return "apw-" + hex.EncodeToString(sum[:8])
}

// Ask sends a prompt to the local or OpenAI-compatible chat completions endpoint
// with stable prefix caching when CachePrefix is provided.
func (p *Provider) Ask(ctx context.Context, req core.ModelRequest) (*core.ModelResponse, error) {
	model := strings.TrimSpace(req.Model)
	if model == "" {
		model = p.cfg.Model
	}

	var msgs []chatMessage
	sys := strings.TrimSpace(req.System)
	prefix := strings.TrimSpace(req.CachePrefix)

	var cacheKey string
	if prefix != "" {
		// Place stable prefix in a leading system message so OpenAI, Gemini OpenAI-compat,
		// DeepSeek, Groq, and local Ollama KV-cache hit reliably across turns.
		combinedSys := prefix
		if sys != "" {
			combinedSys = sys + "\n\n" + prefix
		}
		msgs = append(msgs, chatMessage{Role: "system", Content: combinedSys})
		tail := strings.TrimPrefix(req.Prompt, req.CachePrefix)
		tail = strings.TrimLeft(tail, "\n")
		if strings.TrimSpace(tail) == "" {
			tail = "Continue."
		}
		msgs = append(msgs, chatMessage{Role: "user", Content: tail})
		if p.cfg.Type == config.ProviderOpenAI && strings.Contains(strings.ToLower(p.endpoint), "api.openai.com") {
			cacheKey = buildPromptCacheKey(model, combinedSys)
		}
	} else {
		if sys != "" {
			msgs = append(msgs, chatMessage{Role: "system", Content: sys})
		}
		msgs = append(msgs, chatMessage{
			Role:    "user",
			Content: req.EffectivePrompt(),
		})
	}

	reqBody := chatCompletionRequest{
		Model:          model,
		Messages:       msgs,
		PromptCacheKey: cacheKey,
	}
	if req.OnToken != nil {
		reqBody.Stream = true
		if p.cfg.Type == config.ProviderOpenAI {
			reqBody.StreamOptions = &chatStreamOptions{IncludeUsage: true}
		}
	}
	payload, err := json.Marshal(reqBody)
	if err != nil {
		return nil, fmt.Errorf("marshal request: %w", err)
	}

	maxRetries := p.MaxRetries
	if maxRetries < 0 {
		maxRetries = 0
	}

	var lastErr error
	for attempt := 0; attempt <= maxRetries; attempt++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}

		res, retryDelay, shouldRetry, err := p.doOnce(ctx, req.RequestID, payload, req.OnToken)
		if err == nil {
			return res, nil
		}
		lastErr = err

		if !shouldRetry || attempt == maxRetries {
			return nil, lastErr
		}

		capDelay := p.retryCap()
		if retryDelay <= 0 {
			retryDelay = p.backoffDelay(attempt)
		} else if retryDelay > capDelay {
			retryDelay = capDelay
		}

		timer := time.NewTimer(retryDelay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, ctx.Err()
		case <-timer.C:
		}
	}

	return nil, lastErr
}

func (p *Provider) doOnce(ctx context.Context, requestID string, payload []byte, onToken func(string)) (*core.ModelResponse, time.Duration, bool, error) {
	reqCtx := ctx
	var cancel context.CancelFunc = func() {}
	if p.timeout > 0 {
		reqCtx, cancel = context.WithTimeout(ctx, p.timeout)
	}
	defer cancel()

	httpReq, err := http.NewRequestWithContext(reqCtx, http.MethodPost, chatCompletionsURL(p.endpoint), bytes.NewReader(payload))
	if err != nil {
		return nil, 0, false, fmt.Errorf("create request: %w", err)
	}
	httpReq.Header.Set("Content-Type", "application/json")
	if onToken != nil {
		httpReq.Header.Set("Accept", "text/event-stream")
	}
	if p.apiKey != "" {
		httpReq.Header.Set("Authorization", "Bearer "+p.apiKey)
	}

	resp, err := p.client.Do(httpReq)
	if err != nil {
		if ctx.Err() != nil {
			return nil, 0, false, ctx.Err()
		}
		if isTimeout(err) || errors.Is(reqCtx.Err(), context.DeadlineExceeded) {
			return nil, 0, true, fmt.Errorf("timeout calling local endpoint: %w", err)
		}
		return nil, 0, false, fmt.Errorf("request failed: %w", err)
	}
	defer resp.Body.Close()

	if onToken != nil && resp.StatusCode >= 200 && resp.StatusCode < 300 &&
		strings.Contains(strings.ToLower(resp.Header.Get("Content-Type")), "text/event-stream") {
		res, err := p.readOpenAIStream(resp.Body, requestID, onToken)
		if err != nil {
			return nil, 0, true, err
		}
		return res, 0, false, nil
	}

	rawBytes, err := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024+1))
	if len(rawBytes) > 2*1024*1024 {
		return nil, 0, false, errors.New("provider response exceeds size limit")
	}
	if err != nil {
		return nil, 0, true, fmt.Errorf("read response body: %w", err)
	}

	if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
		retryAfter := parseRetryAfter(resp.Header.Get("Retry-After"))
		return nil, retryAfter, true, fmt.Errorf("transient %s status %d", p.Name(), resp.StatusCode)
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, 0, false, fmt.Errorf("unexpected local status %d: %s", resp.StatusCode, strings.TrimSpace(string(rawBytes)))
	}

	var parsed chatCompletionResponse
	if err := json.Unmarshal(rawBytes, &parsed); err != nil {
		return nil, 0, false, fmt.Errorf("decode local response: %w", err)
	}
	if len(parsed.Choices) == 0 {
		return nil, 0, false, errors.New("local provider: response contained no choices")
	}

	choice := parsed.Choices[0]
	completed := choice.FinishReason == "stop"

	var usage *core.Usage
	if parsed.Usage != nil {
		var cached int
		if parsed.Usage.PromptTokensDetails != nil {
			cached = parsed.Usage.PromptTokensDetails.CachedTokens
		}
		usage = &core.Usage{
			InputTokens:          parsed.Usage.PromptTokens,
			OutputTokens:         parsed.Usage.CompletionTokens,
			CacheReadInputTokens: cached,
		}
	}

	return &core.ModelResponse{
		RequestID:     requestID,
		Provider:      p.Name(),
		ModelObserved: parsed.Model,
		Content:       choice.Message.Content,
		Completed:     completed,
		Usage:         usage,
		RawResponse:   string(rawBytes),
		Timestamp:     time.Now(),
	}, 0, false, nil
}

func (p *Provider) retryCap() time.Duration {
	if p.MaxRetryDelay > 0 {
		return p.MaxRetryDelay
	}
	return maxRetryDelay
}

func (p *Provider) backoffDelay(attempt int) time.Duration {
	base := p.BaseDelay
	if base <= 0 {
		base = defaultBaseDelay
	}
	capDelay := p.retryCap()
	if base >= capDelay {
		return capDelay
	}
	shift := attempt
	if shift < 0 {
		shift = 0
	} else if shift > 30 {
		shift = 30
	}
	delay := base
	for i := 0; i < shift; i++ {
		if delay > capDelay/2 {
			delay = capDelay
			break
		}
		delay *= 2
	}
	jitter := time.Duration(rand.Int64N(int64(base)/2 + 1))
	total := delay + jitter
	if total > capDelay || total < 0 {
		return capDelay
	}
	return total
}

func parseRetryAfter(val string) time.Duration {
	val = strings.TrimSpace(val)
	if val == "" {
		return 0
	}
	if secs, err := strconv.Atoi(val); err == nil {
		if secs <= 0 {
			return 0
		}
		const maxSecs = 3600
		if secs > maxSecs {
			secs = maxSecs
		}
		return time.Duration(secs) * time.Second
	}
	if secs, err := strconv.ParseFloat(val, 64); err == nil && secs > 0 {
		if secs >= 3600 {
			return time.Hour
		}
		return time.Duration(secs * float64(time.Second))
	}
	if at, err := http.ParseTime(val); err == nil {
		if d := time.Until(at); d > 0 {
			return d
		}
	}
	return 0
}

func isTimeout(err error) bool {
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return true
	}
	return false
}

func (p *Provider) readOpenAIStream(body io.Reader, requestID string, onToken func(string)) (*core.ModelResponse, error) {
	scanner := bufio.NewScanner(body)
	scanner.Buffer(make([]byte, 64*1024), 1024*1024)

	var text strings.Builder
	var modelObserved string
	var finishReason string
	var usage *core.Usage

	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		data := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if data == "" || data == "[DONE]" {
			continue
		}
		var chunk struct {
			Model   string `json:"model"`
			Choices []struct {
				Delta struct {
					Content string `json:"content"`
				} `json:"delta"`
				FinishReason string `json:"finish_reason"`
			} `json:"choices"`
			Usage *chatUsage `json:"usage"`
		}
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			continue
		}
		if chunk.Model != "" {
			modelObserved = chunk.Model
		}
		if len(chunk.Choices) > 0 {
			if delta := chunk.Choices[0].Delta.Content; delta != "" {
				text.WriteString(delta)
				onToken(delta)
			}
			if chunk.Choices[0].FinishReason != "" {
				finishReason = chunk.Choices[0].FinishReason
			}
		}
		if chunk.Usage != nil {
			var cached int
			if chunk.Usage.PromptTokensDetails != nil {
				cached = chunk.Usage.PromptTokensDetails.CachedTokens
			}
			usage = &core.Usage{
				InputTokens:          chunk.Usage.PromptTokens,
				OutputTokens:         chunk.Usage.CompletionTokens,
				CacheReadInputTokens: cached,
			}
		}
	}
	if err := scanner.Err(); err != nil {
		return nil, fmt.Errorf("read openai stream: %w", err)
	}
	return &core.ModelResponse{
		RequestID:     requestID,
		Provider:      p.Name(),
		ModelObserved: modelObserved,
		Content:       text.String(),
		Completed:     finishReason == "stop",
		Usage:         usage,
		Timestamp:     time.Now().UTC(),
	}, nil
}

// Close releases any idle connections held by the underlying HTTP client.
func (p *Provider) Close() error {
	if p.client != nil {
		p.client.CloseIdleConnections()
	}
	return nil
}

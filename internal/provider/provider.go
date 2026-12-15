package provider

import (
	"context"
	"github.com/apw-dev/apw-agent/internal/core"
)

// Provider is the common interface for model backends (API, Local)
type Provider interface {
	Name() string
	Ask(ctx context.Context, req core.ModelRequest) (*core.ModelResponse, error)
	Close() error
}

package bridge

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"regexp"
	"slices"
	"strings"
)

const (
	// DefaultSettleSeconds is the default stability wait before picking up a new ticket file.
	DefaultSettleSeconds = 5
	// DefaultPollSeconds is the default interval between inbox scans.
	DefaultPollSeconds = 10
	// DefaultMaxActive is the default concurrency limit for bridge tasks.
	DefaultMaxActive = 2
	// DefaultPerHourLimit is the default hourly ticket acceptance cap.
	DefaultPerHourLimit = 10
	// DefaultPerDayLimit is the default daily ticket acceptance cap.
	DefaultPerDayLimit = 40
)

var repoAliasRegexp = regexp.MustCompile(`^[A-Za-z0-9_-]{1,40}$`)

// Config holds the local bridge.json configuration (design spec section 7).
type Config struct {
	DriveRoot     string                `json:"drive_root"`
	SettleSeconds int                   `json:"settle_seconds"`
	PollSeconds   int                   `json:"poll_seconds"`
	MaxActive     int                   `json:"max_active"`
	Limits        LimitsConfig          `json:"limits"`
	BridgeKeyEnv  string                `json:"bridge_key_env"`
	Repos         map[string]RepoConfig `json:"repos"`
}

// LimitsConfig defines rate limits for accepted tickets.
type LimitsConfig struct {
	PerHour int `json:"per_hour"`
	PerDay  int `json:"per_day"`
}

// RepoConfig defines allowlist and mode settings for one repository alias.
type RepoConfig struct {
	Config       string   `json:"config"`
	AllowedModes []string `json:"allowed_modes"`
	IncludeDiff  bool     `json:"include_diff"`
}

// LoadConfig reads and validates a bridge.json file without probing filesystem paths
// or reading environment variable values.
func LoadConfig(path string) (*Config, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read bridge config %s: %w", path, err)
	}
	cfg, err := ParseConfig(data)
	if err != nil {
		return nil, fmt.Errorf("parse bridge config %s: %w", path, err)
	}
	return cfg, nil
}

// ParseConfig decodes, defaults, and validates bridge configuration JSON bytes.
func ParseConfig(data []byte) (*Config, error) {
	var cfg Config
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&cfg); err != nil {
		return nil, err
	}
	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		return nil, errors.New("unexpected trailing data after bridge config JSON")
	}

	if strings.TrimSpace(cfg.DriveRoot) == "" {
		return nil, errors.New("drive_root must not be empty")
	}
	if err := applyPositiveDefault(&cfg.SettleSeconds, DefaultSettleSeconds, "settle_seconds"); err != nil {
		return nil, err
	}
	if err := applyPositiveDefault(&cfg.PollSeconds, DefaultPollSeconds, "poll_seconds"); err != nil {
		return nil, err
	}
	if err := applyPositiveDefault(&cfg.MaxActive, DefaultMaxActive, "max_active"); err != nil {
		return nil, err
	}
	if err := applyPositiveDefault(&cfg.Limits.PerHour, DefaultPerHourLimit, "limits.per_hour"); err != nil {
		return nil, err
	}
	if err := applyPositiveDefault(&cfg.Limits.PerDay, DefaultPerDayLimit, "limits.per_day"); err != nil {
		return nil, err
	}

	for _, alias := range slices.Sorted(maps.Keys(cfg.Repos)) {
		if !repoAliasRegexp.MatchString(alias) {
			return nil, fmt.Errorf("invalid repo alias %q: must match ^[A-Za-z0-9_-]{1,40}$", alias)
		}
		repo := cfg.Repos[alias]
		if len(repo.AllowedModes) == 0 {
			return nil, fmt.Errorf("repo %q: allowed_modes must not be empty", alias)
		}
		for _, mode := range repo.AllowedModes {
			if mode != ModeReview && mode != ModePreview {
				return nil, fmt.Errorf("repo %q: mode %q is not allowed (only review or preview)", alias, mode)
			}
		}
	}

	return &cfg, nil
}

func applyPositiveDefault(target *int, def int, field string) error {
	if *target < 0 {
		return fmt.Errorf("%s must be > 0", field)
	}
	if *target == 0 {
		*target = def
	}
	return nil
}

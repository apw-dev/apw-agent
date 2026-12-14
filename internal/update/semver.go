package update

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// Semver represents a parsed Semantic Version 2.0.0 identifier.
type Semver struct {
	Major      uint64
	Minor      uint64
	Patch      uint64
	PreRelease []string
	Build      string
}

var errInvalidSemver = errors.New("invalid semver")

// ParseSemver parses a SemVer 2.0.0 version string with an optional single leading "v" or "V".
func ParseSemver(raw string) (Semver, error) {
	if raw == "" || strings.ContainsAny(raw, " \t\r\n") {
		return Semver{}, fmt.Errorf("%w: %q", errInvalidSemver, raw)
	}
	s := raw
	if strings.HasPrefix(s, "v") || strings.HasPrefix(s, "V") {
		s = s[1:]
	}
	if s == "" {
		return Semver{}, fmt.Errorf("%w: %q", errInvalidSemver, raw)
	}

	var build string
	if idx := strings.IndexByte(s, '+'); idx >= 0 {
		build = s[idx+1:]
		s = s[:idx]
		if !validDotIdentifiers(build, false) {
			return Semver{}, fmt.Errorf("%w: invalid build metadata in %q", errInvalidSemver, raw)
		}
	}

	var pre []string
	if idx := strings.IndexByte(s, '-'); idx >= 0 {
		preStr := s[idx+1:]
		s = s[:idx]
		if !validDotIdentifiers(preStr, true) {
			return Semver{}, fmt.Errorf("%w: invalid prerelease in %q", errInvalidSemver, raw)
		}
		pre = strings.Split(preStr, ".")
	}

	parts := strings.Split(s, ".")
	if len(parts) != 3 {
		return Semver{}, fmt.Errorf("%w: %q", errInvalidSemver, raw)
	}
	major, err := parseCoreNumber(parts[0])
	if err != nil {
		return Semver{}, fmt.Errorf("%w: %q", errInvalidSemver, raw)
	}
	minor, err := parseCoreNumber(parts[1])
	if err != nil {
		return Semver{}, fmt.Errorf("%w: %q", errInvalidSemver, raw)
	}
	patch, err := parseCoreNumber(parts[2])
	if err != nil {
		return Semver{}, fmt.Errorf("%w: %q", errInvalidSemver, raw)
	}

	return Semver{
		Major:      major,
		Minor:      minor,
		Patch:      patch,
		PreRelease: pre,
		Build:      build,
	}, nil
}

// CoreVersion formats the version without leading "v" or build metadata.
func (v Semver) CoreVersion() string {
	base := fmt.Sprintf("%d.%d.%d", v.Major, v.Minor, v.Patch)
	if len(v.PreRelease) > 0 {
		return base + "-" + strings.Join(v.PreRelease, ".")
	}
	return base
}

// String formats the canonical semver string without a leading "v".
func (v Semver) String() string {
	s := v.CoreVersion()
	if v.Build != "" {
		return s + "+" + v.Build
	}
	return s
}

// Compare returns -1 if v < other, 0 if v == other, and +1 if v > other per SemVer 2.0.0.
func (v Semver) Compare(other Semver) int {
	if c := compareUint64(v.Major, other.Major); c != 0 {
		return c
	}
	if c := compareUint64(v.Minor, other.Minor); c != 0 {
		return c
	}
	if c := compareUint64(v.Patch, other.Patch); c != 0 {
		return c
	}

	if len(v.PreRelease) == 0 && len(other.PreRelease) == 0 {
		return 0
	}
	if len(v.PreRelease) == 0 {
		return 1
	}
	if len(other.PreRelease) == 0 {
		return -1
	}

	n := len(v.PreRelease)
	if len(other.PreRelease) < n {
		n = len(other.PreRelease)
	}
	for i := 0; i < n; i++ {
		if c := comparePreIdentifier(v.PreRelease[i], other.PreRelease[i]); c != 0 {
			return c
		}
	}
	if len(v.PreRelease) < len(other.PreRelease) {
		return -1
	}
	if len(v.PreRelease) > len(other.PreRelease) {
		return 1
	}
	return 0
}

// CompareVersions parses and compares two semver strings.
func CompareVersions(a, b string) (int, error) {
	va, err := ParseSemver(a)
	if err != nil {
		return 0, err
	}
	vb, err := ParseSemver(b)
	if err != nil {
		return 0, err
	}
	return va.Compare(vb), nil
}

// IsNewer reports whether candidate and current both parse as semver and candidate > current.
func IsNewer(candidate, current string) bool {
	cmp, err := CompareVersions(candidate, current)
	return err == nil && cmp > 0
}

func parseCoreNumber(s string) (uint64, error) {
	if s == "" || (len(s) > 1 && s[0] == '0') || !isASCIIAllDigits(s) {
		return 0, errInvalidSemver
	}
	return strconv.ParseUint(s, 10, 64)
}

func validDotIdentifiers(s string, rejectNumericLeadingZero bool) bool {
	if s == "" {
		return false
	}
	parts := strings.Split(s, ".")
	for _, p := range parts {
		if p == "" {
			return false
		}
		for i := 0; i < len(p); i++ {
			c := p[i]
			if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '-') {
				return false
			}
		}
		if rejectNumericLeadingZero && isASCIIAllDigits(p) && len(p) > 1 && p[0] == '0' {
			return false
		}
	}
	return true
}

func isASCIIAllDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func compareUint64(a, b uint64) int {
	if a < b {
		return -1
	}
	if a > b {
		return 1
	}
	return 0
}

func comparePreIdentifier(a, b string) int {
	aNum := isASCIIAllDigits(a)
	bNum := isASCIIAllDigits(b)
	switch {
	case aNum && bNum:
		if len(a) != len(b) {
			if len(a) < len(b) {
				return -1
			}
			return 1
		}
		if a < b {
			return -1
		}
		if a > b {
			return 1
		}
		return 0
	case aNum && !bNum:
		return -1
	case !aNum && bNum:
		return 1
	default:
		if a < b {
			return -1
		}
		if a > b {
			return 1
		}
		return 0
	}
}

package bridge

import "regexp"

type secretRule struct {
	name string
	re   *regexp.Regexp
}

var secretRules = []secretRule{
	{
		name: "private_key",
		re:   regexp.MustCompile(`-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----`),
	},
	{
		name: "aws_access_key",
		re:   regexp.MustCompile(`\bAKIA[0-9A-Z]{16}\b`),
	},
	{
		name: "github_token",
		re:   regexp.MustCompile(`\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,})\b`),
	},
	{
		name: "google_api_key",
		re:   regexp.MustCompile(`\bAIza[0-9A-Za-z_-]{35}\b`),
	},
	{
		name: "api_key_sk",
		re:   regexp.MustCompile(`\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}\b`),
	},
	{
		name: "slack_token",
		re:   regexp.MustCompile(`\bxox[abprs]-[0-9A-Za-z-]{10,}\b`),
	},
	{
		name: "password_assignment",
		re:   regexp.MustCompile(`(?i)password\s*[:=]\s*\S+`),
	},
}

func scanLineForSecret(line string) (string, bool) {
	for _, r := range secretRules {
		if r.re.MatchString(line) {
			return r.name, true
		}
	}
	return "", false
}

func scanLinesForSecret(lines []string) (int, string, bool) {
	for i, line := range lines {
		if rule, hit := scanLineForSecret(line); hit {
			return i + 1, rule, true
		}
	}
	return 0, "", false
}

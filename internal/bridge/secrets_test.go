package bridge

import (
	"strings"
	"testing"
)

func TestParseTicket_SecretTripwire(t *testing.T) {
	// Build test secrets dynamically at runtime so fixtures look realistic without static secret blobs.
	cases := []struct {
		name   string
		secret string
		inFM   bool
	}{
		{
			name:   "private key PEM header",
			secret: "-----BEGIN RSA " + "PRIVATE KEY-----",
		},
		{
			name:   "AWS AKIA key",
			secret: "AKIA" + "IOSFODNN7EXAMPLE",
		},
		{
			name:   "GitHub classic token",
			secret: "ghp_" + "1234567890abcdef1234567890abcdef1234",
		},
		{
			name:   "GitHub fine-grained token",
			secret: "github_pat_" + "1234567890abcdef_1234567890abcdef",
		},
		{
			name:   "Google API key",
			secret: "AIza" + "SyDaGmWKa4JsXZ-HjGw7ISLn_3namBGew1x",
		},
		{
			name:   "sk- API key",
			secret: "sk-" + "proj-1234567890abcdefghij1234",
		},
		{
			name:   "Slack xoxb token",
			secret: "xoxb-" + "123456789012-1234567890123-abcdefghijklmnop",
		},
		{
			name:   "Slack xoxp token",
			secret: "xoxp-" + "123456789012-1234567890123-abcdefghijklmnop",
		},
		{
			name:   "Slack xoxa token",
			secret: "xoxa-" + "2-123456789012-1234567890123-abcdefghijklmnop",
		},
		{
			name:   "inline password assignment equals",
			secret: "password=" + "hunter2supersecret",
		},
		{
			name:   "inline password assignment colon",
			secret: "password: " + "MySecretPass123!",
		},
		{
			name:   "secret inside front matter comment or title",
			secret: "ghp_" + "frontmattersecret1234567890abcdef",
			inFM:   true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var raw string
			var wantLine int
			if tc.inFM {
				raw = "---\napw_ticket: 1\nid: sec-1\nrepo: apw-agent\nmode: review\ntitle: " + tc.secret + "\n---\n\nCheck parser\n"
				wantLine = 6
			} else {
				raw = "---\napw_ticket: 1\nid: sec-1\nrepo: apw-agent\nmode: review\ntitle: Check parser\n---\n\nLine 9\nLeak: " + tc.secret + "\n"
				wantLine = 10
			}

			_, err := ParseTicket("T-sec-1.md", []byte(raw), nil)
			rej := assertRejectCode(t, err, CodePossibleSecret, wantLine)

			// Critical security requirement: matched secret MUST NOT appear in error message.
			if strings.Contains(rej.Message, tc.secret) || strings.Contains(rej.Error(), tc.secret) {
				t.Fatalf("error leaked secret %q in message: %s", tc.secret, rej.Error())
			}
			// Also check sub-parts like the password value or token suffix don't leak.
			for _, leakPart := range []string{"hunter2supersecret", "MySecretPass123!", "frontmattersecret", "IOSFODNN7EXAMPLE"} {
				if strings.Contains(rej.Error(), leakPart) {
					t.Fatalf("error leaked secret fragment %q in message: %s", leakPart, rej.Error())
				}
			}
		})
	}
}

func TestParseTicket_SecretTripwireNoFalsePositivesAndEscapedSecret(t *testing.T) {
	t.Run("benign words do not trigger secret tripwire", func(t *testing.T) {
		raw := `---
apw_ticket: 1
id: benign-01
repo: apw-agent
mode: review
title: Refactor task-id and disk-cache handling
---

Check password validation rules and ensure ghp_ and sk-1 prefixes in docs are documented safely.
`
		if _, err := ParseTicket("T-benign-01.md", []byte(raw), nil); err != nil {
			t.Fatalf("unexpected secret false positive: %v", err)
		}
	})

	t.Run("escaped secret inside double quotes is still caught", func(t *testing.T) {
		raw := "---\napw_ticket: 1\nid: esc-01\nrepo: apw-agent\nmode: review\ntitle: \"\\u0041KIAIOSFODNN7EXAMPLE\"\n---\n\nbody\n"
		_, err := ParseTicket("T-esc-01.md", []byte(raw), nil)
		rej := assertRejectCode(t, err, CodePossibleSecret, 6)
		if strings.Contains(rej.Error(), "IOSFODNN7EXAMPLE") {
			t.Fatalf("escaped secret leaked in error: %s", rej.Error())
		}
	})
}

package bridge

import (
	"bytes"
	"errors"
	"strings"
	"testing"
)

func validTicketBytes(overrides ...func(string) string) []byte {
	s := `---
apw_ticket: 1
id: 20261210-0001
repo: apw-agent
mode: review
title: Add retry to Drive sync poller
acceptance:
  - go test ./internal/bridge/... passes
  - no change outside internal/bridge
bridge_key: local-shared-key
---

Goal and context in plain words.
What to change and why.
`
	for _, fn := range overrides {
		s = fn(s)
	}
	return []byte(s)
}

func assertRejectCode(t *testing.T, err error, wantCode string, wantLine int) *RejectError {
	t.Helper()
	if err == nil {
		t.Fatalf("expected error with code %q, got nil", wantCode)
	}
	var rej *RejectError
	if !errors.As(err, &rej) {
		t.Fatalf("expected *RejectError, got %T: %v", err, err)
	}
	if rej.Code != wantCode {
		t.Fatalf("reject code = %q, want %q (msg: %s)", rej.Code, wantCode, rej.Message)
	}
	if wantLine >= 0 && rej.Line != wantLine {
		t.Fatalf("reject line = %d, want %d (code=%s msg=%s)", rej.Line, wantLine, rej.Code, rej.Message)
	}
	return rej
}

func TestParseTicket_ValidLF_CRLF_BOM_Thai(t *testing.T) {
	t.Run("valid LF", func(t *testing.T) {
		tk, err := ParseTicket("inbox/T-20261210-0001.md", validTicketBytes(), nil)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if tk.Version != 1 || tk.ID != "20261210-0001" || tk.Repo != "apw-agent" || tk.Mode != ModeReview {
			t.Fatalf("unexpected ticket metadata: %+v", tk)
		}
		if tk.Title != "Add retry to Drive sync poller" {
			t.Fatalf("unexpected title: %q", tk.Title)
		}
		if len(tk.Acceptance) != 2 || tk.Acceptance[0] != "go test ./internal/bridge/... passes" {
			t.Fatalf("unexpected acceptance: %+v", tk.Acceptance)
		}
		if tk.BridgeKey != "local-shared-key" {
			t.Fatalf("unexpected bridge_key: %q", tk.BridgeKey)
		}
		if !strings.Contains(tk.Body, "Goal and context in plain words.") {
			t.Fatalf("unexpected body: %q", tk.Body)
		}
	})

	t.Run("valid CRLF and BOM", func(t *testing.T) {
		lf := string(validTicketBytes())
		crlf := "\xEF\xBB\xBF" + strings.ReplaceAll(lf, "\n", "\r\n")
		tk, err := ParseTicket(`G:\My Drive\APW-Bridge\inbox\T-20261210-0001.md`, []byte(crlf), nil)
		if err != nil {
			t.Fatalf("unexpected error with CRLF+BOM: %v", err)
		}
		if tk.ID != "20261210-0001" || len(tk.Acceptance) != 2 {
			t.Fatalf("unexpected parsed ticket: %+v", tk)
		}
	})

	t.Run("Thai text in title body and acceptance", func(t *testing.T) {
		thaiTitle := strings.Repeat("ก", 200) // 200 Thai runes (600 UTF-8 bytes), must pass 200-char limit.
		thaiAcc := strings.Repeat("ข", 200)
		raw := "---\napw_ticket: 1\nid: thai-01\nrepo: apw-agent\nmode: preview\ntitle: " + thaiTitle +
			"\nacceptance:\n  - " + thaiAcc + "\n---\n\nเพิ่มการตรวจสอบภาษาไทยในตัวอ่านตั๋ว\n"
		tk, err := ParseTicket("T-thai-01.md", []byte(raw), nil)
		if err != nil {
			t.Fatalf("unexpected error with Thai text: %v", err)
		}
		if tk.Title != thaiTitle || tk.Acceptance[0] != thaiAcc {
			t.Fatalf("Thai fields altered: title len=%d", len([]rune(tk.Title)))
		}
		if !strings.Contains(tk.Body, "ภาษาไทย") {
			t.Fatalf("unexpected Thai body: %q", tk.Body)
		}
	})
}

func TestParseTicket_CommentsAndQuotes(t *testing.T) {
	raw := `---
# Leading full-line comment
apw_ticket: 1 # version comment
id: comment-01                 # trailing id comment
repo: 'apw-agent'              # single-quoted with trailing comment
mode: "review"                 # double-quoted with trailing comment
title: "Fix issue #123 in parser" # hash inside double quotes
acceptance:                    # optional list
  # comment inside list
  - 'Check #456 edge case'     # hash inside single quotes
  - "Quote \"inside\" #789"
  - plain item # trailing comment
bridge_key: "key#with#hashes"
---

Body mentions #hashtag and task-id and disk-cache safely.
`
	tk, err := ParseTicket("T-comment-01.md", []byte(raw), nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if tk.Title != "Fix issue #123 in parser" {
		t.Fatalf("title = %q, want %q", tk.Title, "Fix issue #123 in parser")
	}
	if tk.BridgeKey != "key#with#hashes" {
		t.Fatalf("bridge_key = %q, want %q", tk.BridgeKey, "key#with#hashes")
	}
	if len(tk.Acceptance) != 3 {
		t.Fatalf("acceptance len = %d, want 3", len(tk.Acceptance))
	}
	if tk.Acceptance[0] != "Check #456 edge case" {
		t.Fatalf("acceptance[0] = %q", tk.Acceptance[0])
	}
	if tk.Acceptance[1] != `Quote "inside" #789` {
		t.Fatalf("acceptance[1] = %q", tk.Acceptance[1])
	}
	if tk.Acceptance[2] != "plain item" {
		t.Fatalf("acceptance[2] = %q, want %q", tk.Acceptance[2], "plain item")
	}

	t.Run("single-quoted escaped apostrophe and acceptance followed by key", func(t *testing.T) {
		raw2 := "---\napw_ticket: 1\nid: q-02\nacceptance:\n  - 'it''s valid'\nrepo: apw-agent\nmode: review\ntitle: 'can''t fail'\n---\n\nbody\n"
		tk2, err := ParseTicket("T-q-02.md", []byte(raw2), nil)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if tk2.Title != "can't fail" || len(tk2.Acceptance) != 1 || tk2.Acceptance[0] != "it's valid" {
			t.Fatalf("unexpected parsed quotes: %+v", tk2)
		}
	})
}

func TestParseTicket_SizeEncodingAndDelimiters(t *testing.T) {
	t.Run("oversize file", func(t *testing.T) {
		big := append(validTicketBytes(), bytes.Repeat([]byte("a"), 33*1024)...)
		_, err := ParseTicket("T-20261210-0001.md", big, nil)
		assertRejectCode(t, err, CodeTooLarge, 0)
	})

	t.Run("oversize front matter", func(t *testing.T) {
		pad := "# " + strings.Repeat("x", 4100) + "\n"
		raw := "---\n" + pad + "apw_ticket: 1\nid: big-fm\nrepo: apw-agent\nmode: review\ntitle: test\n---\n\nbody\n"
		_, err := ParseTicket("T-big-fm.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeFrontMatterTooLarge, -1)
	})

	t.Run("invalid UTF-8", func(t *testing.T) {
		raw := append(validTicketBytes(), 0xff, 0xfe)
		_, err := ParseTicket("T-20261210-0001.md", raw, nil)
		assertRejectCode(t, err, CodeInvalidUTF8, 0)
	})

	t.Run("missing opening delimiter", func(t *testing.T) {
		raw := "apw_ticket: 1\nid: x\n---\nbody\n"
		_, err := ParseTicket("T-x.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeMissingFrontMatter, 1)
	})

	t.Run("missing closing delimiter", func(t *testing.T) {
		raw := "---\napw_ticket: 1\nid: x\nrepo: apw-agent\n"
		_, err := ParseTicket("T-x.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeMissingFrontMatter, 1)
	})
}

func TestParseTicket_YAMLSubsetRejections(t *testing.T) {
	cases := []struct {
		name     string
		fm       string
		wantCode string
		wantLine int
	}{
		{
			name:     "duplicate key",
			fm:       "apw_ticket: 1\nid: dup-1\nrepo: apw-agent\nrepo: other\nmode: review\ntitle: hi",
			wantCode: CodeDuplicateKey,
			wantLine: 5,
		},
		{
			name:     "tab indent on list",
			fm:       "apw_ticket: 1\nid: tab-1\nrepo: apw-agent\nmode: review\ntitle: hi\nacceptance:\n\t- one",
			wantCode: CodeInvalidFrontMatter,
			wantLine: 8,
		},
		{
			name:     "tab indent on scalar",
			fm:       "apw_ticket: 1\n\tid: tab-2\nrepo: apw-agent\nmode: review\ntitle: hi",
			wantCode: CodeInvalidFrontMatter,
			wantLine: 3,
		},
		{
			name:     "flow list",
			fm:       "apw_ticket: 1\nid: flow-1\nrepo: apw-agent\nmode: review\ntitle: hi\nacceptance: [a, b]",
			wantCode: CodeInvalidFrontMatter,
			wantLine: 7,
		},
		{
			name:     "flow map",
			fm:       "apw_ticket: 1\nid: flow-2\nrepo: {name: apw-agent}\nmode: review\ntitle: hi",
			wantCode: CodeInvalidFrontMatter,
			wantLine: 4,
		},
		{
			name:     "nested map",
			fm:       "apw_ticket: 1\nid: nest-1\nrepo: apw-agent\nlimits:\n  per_hour: 5\nmode: review\ntitle: hi",
			wantCode: CodeInvalidFrontMatter,
			wantLine: 6,
		},
		{
			name:     "nested map inside acceptance",
			fm:       "apw_ticket: 1\nid: nest-2\nrepo: apw-agent\nmode: review\ntitle: hi\nacceptance:\n  - key: val",
			wantCode: CodeInvalidFrontMatter,
			wantLine: 8,
		},
		{
			name:     "anchor",
			fm:       "apw_ticket: 1\nid: anc-1\nrepo: &r apw-agent\nmode: review\ntitle: *r",
			wantCode: CodeInvalidFrontMatter,
			wantLine: 4,
		},
		{
			name:     "multiline block scalar pipe",
			fm:       "apw_ticket: 1\nid: ml-1\nrepo: apw-agent\nmode: review\ntitle: |\n  hello",
			wantCode: CodeInvalidFrontMatter,
			wantLine: 6,
		},
		{
			name:     "multiline block scalar fold",
			fm:       "apw_ticket: 1\nid: ml-2\nrepo: apw-agent\nmode: review\ntitle: >\n  hello",
			wantCode: CodeInvalidFrontMatter,
			wantLine: 6,
		},
		{
			name:     "unclosed double quote",
			fm:       "apw_ticket: 1\nid: q-1\nrepo: apw-agent\nmode: review\ntitle: \"unclosed",
			wantCode: CodeInvalidFrontMatter,
			wantLine: 6,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			raw := "---\n" + tc.fm + "\n---\n\nbody\n"
			_, err := ParseTicket("T-any.md", []byte(raw), nil)
			assertRejectCode(t, err, tc.wantCode, tc.wantLine)
		})
	}
}

func TestParseTicket_FieldValidationAndOrdering(t *testing.T) {
	t.Run("unknown key", func(t *testing.T) {
		raw := "---\napw_ticket: 1\nid: unk-1\nrepo: apw-agent\nmode: review\ntitle: ok\npriority: high\n---\n\nbody\n"
		_, err := ParseTicket("T-unk-1.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeUnknownField, 7)
	})

	t.Run("missing required field", func(t *testing.T) {
		raw := "---\napw_ticket: 1\nid: miss-1\nrepo: apw-agent\nmode: review\n---\n\nbody\n"
		_, err := ParseTicket("T-miss-1.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeMissingField, -1)
	})

	t.Run("unsupported apw_ticket version", func(t *testing.T) {
		raw := "---\napw_ticket: 2\nid: ver-1\nrepo: apw-agent\nmode: review\ntitle: ok\n---\n\nbody\n"
		_, err := ParseTicket("T-ver-1.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeUnsupportedVersion, 2)
	})

	t.Run("invalid id format", func(t *testing.T) {
		raw := "---\napw_ticket: 1\nid: bad_id_with_underscore\nrepo: apw-agent\nmode: review\ntitle: ok\n---\n\nbody\n"
		_, err := ParseTicket("T-bad_id_with_underscore.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeInvalidField, 3)
	})

	t.Run("id too long", func(t *testing.T) {
		longID := strings.Repeat("a", 41)
		raw := "---\napw_ticket: 1\nid: " + longID + "\nrepo: apw-agent\nmode: review\ntitle: ok\n---\n\nbody\n"
		_, err := ParseTicket("T-"+longID+".md", []byte(raw), nil)
		assertRejectCode(t, err, CodeInvalidField, 3)
	})

	t.Run("title over 200 chars", func(t *testing.T) {
		longTitle := strings.Repeat("x", 201)
		raw := "---\napw_ticket: 1\nid: t-1\nrepo: apw-agent\nmode: review\ntitle: " + longTitle + "\n---\n\nbody\n"
		_, err := ParseTicket("T-t-1.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeInvalidField, 6)
	})

	t.Run("title multiline via escape", func(t *testing.T) {
		raw := "---\napw_ticket: 1\nid: t-2\nrepo: apw-agent\nmode: review\ntitle: \"line1\\nline2\"\n---\n\nbody\n"
		_, err := ParseTicket("T-t-2.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeInvalidField, 6)
	})

	t.Run("11 acceptance items", func(t *testing.T) {
		var b strings.Builder
		b.WriteString("---\napw_ticket: 1\nid: acc-11\nrepo: apw-agent\nmode: review\ntitle: ok\nacceptance:\n")
		for i := 1; i <= 11; i++ {
			b.WriteString("  - item\n")
		}
		b.WriteString("---\n\nbody\n")
		_, err := ParseTicket("T-acc-11.md", []byte(b.String()), nil)
		assertRejectCode(t, err, CodeInvalidField, 18)
	})

	t.Run("acceptance item over 200 chars", func(t *testing.T) {
		raw := "---\napw_ticket: 1\nid: acc-len\nrepo: apw-agent\nmode: review\ntitle: ok\nacceptance:\n  - " +
			strings.Repeat("y", 201) + "\n---\n\nbody\n"
		_, err := ParseTicket("T-acc-len.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeInvalidField, 8)
	})

	t.Run("id mismatch", func(t *testing.T) {
		_, err := ParseTicket("T-other.md", validTicketBytes(), nil)
		assertRejectCode(t, err, CodeIDMismatch, 3)
	})

	t.Run("id mismatch when filename includes extra T-", func(t *testing.T) {
		raw := strings.Replace(string(validTicketBytes()), "id: 20261210-0001", "id: T-20261210-0001", 1)
		_, err := ParseTicket("T-20261210-0001.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeIDMismatch, 3)
	})

	t.Run("empty body", func(t *testing.T) {
		raw := "---\napw_ticket: 1\nid: empty-1\nrepo: apw-agent\nmode: review\ntitle: ok\n---\n   \n\t\n"
		_, err := ParseTicket("T-empty-1.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeEmptyBody, 0)
	})
}

func TestParseTicket_RepoAndModeChecks(t *testing.T) {
	badRepos := []string{"../x", "a/b", `a\b`, "C:x", "..", "."}
	for _, repo := range badRepos {
		t.Run("bad_repo_"+repo, func(t *testing.T) {
			raw := "---\napw_ticket: 1\nid: repo-1\nrepo: " + repo + "\nmode: review\ntitle: ok\n---\n\nbody\n"
			_, err := ParseTicket("T-repo-1.md", []byte(raw), nil)
			assertRejectCode(t, err, CodeBadRepo, 4)
		})
	}

	cfg := &Config{
		DriveRoot: `G:\My Drive\APW-Bridge`,
		Repos: map[string]RepoConfig{
			"apw-agent": {
				Config:       `D:\APW_Project\apw-agent\apw.json`,
				AllowedModes: []string{"review"},
			},
		},
	}

	t.Run("unknown repo with config", func(t *testing.T) {
		raw := "---\napw_ticket: 1\nid: unk-repo\nrepo: other-repo\nmode: review\ntitle: ok\n---\n\nbody\n"
		_, err := ParseTicket("T-unk-repo.md", []byte(raw), cfg)
		assertRejectCode(t, err, CodeUnknownRepo, 4)
	})

	t.Run("execute mode refused without config", func(t *testing.T) {
		raw := "---\napw_ticket: 1\nid: mode-1\nrepo: apw-agent\nmode: execute\ntitle: ok\n---\n\nbody\n"
		_, err := ParseTicket("T-mode-1.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeModeNotAllowed, 5)
	})

	t.Run("execute mode refused with config", func(t *testing.T) {
		raw := "---\napw_ticket: 1\nid: mode-2\nrepo: apw-agent\nmode: execute\ntitle: ok\n---\n\nbody\n"
		_, err := ParseTicket("T-mode-2.md", []byte(raw), cfg)
		assertRejectCode(t, err, CodeModeNotAllowed, 5)
	})

	t.Run("verify mode refused without config", func(t *testing.T) {
		raw := "---\napw_ticket: 1\nid: mode-3\nrepo: apw-agent\nmode: verify\ntitle: ok\n---\n\nbody\n"
		_, err := ParseTicket("T-mode-3.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeModeNotAllowed, 5)
	})

	t.Run("preview refused when repo only allows review", func(t *testing.T) {
		raw := "---\napw_ticket: 1\nid: mode-4\nrepo: apw-agent\nmode: preview\ntitle: ok\n---\n\nbody\n"
		_, err := ParseTicket("T-mode-4.md", []byte(raw), cfg)
		assertRejectCode(t, err, CodeModeNotAllowed, 5)
	})

	t.Run("deterministic order: id_mismatch before bad_repo before mode_not_allowed before empty_body before secret", func(t *testing.T) {
		raw := "---\napw_ticket: 1\nid: ord-1\nrepo: ../x\nmode: execute\ntitle: ok\n---\n"
		_, err := ParseTicket("T-wrong.md", []byte(raw), cfg)
		assertRejectCode(t, err, CodeIDMismatch, 3)

		_, err = ParseTicket("T-ord-1.md", []byte(raw), cfg)
		assertRejectCode(t, err, CodeBadRepo, 4)

		raw2 := "---\napw_ticket: 1\nid: ord-2\nrepo: apw-agent\nmode: execute\ntitle: ok\n---\n"
		_, err = ParseTicket("T-ord-2.md", []byte(raw2), cfg)
		assertRejectCode(t, err, CodeModeNotAllowed, 5)

		raw3 := "---\napw_ticket: 1\nid: ord-3\nrepo: apw-agent\nmode: review\ntitle: AKIAIOSFODNN7EXAMPLE\n---\n"
		_, err = ParseTicket("T-ord-3.md", []byte(raw3), cfg)
		assertRejectCode(t, err, CodeEmptyBody, 0)
	})
	t.Run("exact boundary sizes and 10 acceptance items pass", func(t *testing.T) {
		// Exact 32 KiB file passes.
		base := "---\napw_ticket: 1\nid: " + strings.Repeat("a", 40) + "\nrepo: apw-agent\nmode: review\ntitle: ok\nacceptance:\n"
		for i := 0; i < 10; i++ {
			base += "  - item\n"
		}
		base += "---\n\n"
		exact32 := append([]byte(base), bytes.Repeat([]byte("b"), MaxTicketFileBytes-len(base))...)
		if _, err := ParseTicket("T-"+strings.Repeat("a", 40)+".md", exact32, nil); err != nil {
			t.Fatalf("exact 32 KiB ticket failed: %v", err)
		}
		over32 := append(append([]byte{}, exact32...), 'c')
		_, err := ParseTicket("T-"+strings.Repeat("a", 40)+".md", over32, nil)
		assertRejectCode(t, err, CodeTooLarge, 0)

		// Exact 4 KiB front matter passes, 4097 bytes fails.
		prefix := "apw_ticket: 1\nid: fm-ok\nrepo: apw-agent\nmode: review\ntitle: ok\n# "
		fmExact := prefix + strings.Repeat("z", MaxFrontMatterBytes-len(prefix))
		rawExactFM := "---\n" + fmExact + "\n---\n\nbody\n"
		if _, err := ParseTicket("T-fm-ok.md", []byte(rawExactFM), nil); err != nil {
			t.Fatalf("exact 4 KiB front matter failed: %v", err)
		}
		rawOverFM := "---\n" + fmExact + "z\n---\n\nbody\n"
		_, err = ParseTicket("T-fm-ok.md", []byte(rawOverFM), nil)
		assertRejectCode(t, err, CodeFrontMatterTooLarge, 0)
	})

	t.Run("empty acceptance item and inconsistent indent", func(t *testing.T) {
		rawEmpty := "---\napw_ticket: 1\nid: acc-empty\nrepo: apw-agent\nmode: review\ntitle: ok\nacceptance:\n  - \"\"\n---\n\nbody\n"
		_, err := ParseTicket("T-acc-empty.md", []byte(rawEmpty), nil)
		assertRejectCode(t, err, CodeInvalidField, 8)

		rawIndent := "---\napw_ticket: 1\nid: acc-ind\nrepo: apw-agent\nmode: review\ntitle: ok\nacceptance:\n  - one\n    - two\n---\n\nbody\n"
		_, err = ParseTicket("T-acc-ind.md", []byte(rawIndent), nil)
		assertRejectCode(t, err, CodeInvalidFrontMatter, 9)
	})

	t.Run("trailing characters after quote rejected", func(t *testing.T) {
		raw := "---\napw_ticket: 1\nid: qt-1\nrepo: apw-agent\nmode: review\ntitle: \"ok\"bad\n---\n\nbody\n"
		_, err := ParseTicket("T-qt-1.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeInvalidFrontMatter, 6)
	})

	t.Run("quoted apw_ticket version rejected", func(t *testing.T) {
		raw := "---\napw_ticket: \"1\"\nid: ver-q\nrepo: apw-agent\nmode: review\ntitle: ok\n---\n\nbody\n"
		_, err := ParseTicket("T-ver-q.md", []byte(raw), nil)
		assertRejectCode(t, err, CodeUnsupportedVersion, 2)
	})
}

func TestBuildInstruction(t *testing.T) {
	if UntrustedInstructionHeader == "" {
		t.Fatal("UntrustedInstructionHeader must not be empty")
	}
	lowerHeader := strings.ToLower(UntrustedInstructionHeader)
	for _, phrase := range []string{"apw drive bridge", "untrusted", "trust", "push", "deploy", "credential"} {
		if !strings.Contains(lowerHeader, phrase) {
			t.Errorf("UntrustedInstructionHeader missing expected phrase %q: %s", phrase, UntrustedInstructionHeader)
		}
	}

	tk := Ticket{
		Title:      "Add retry helper",
		Body:       "Retry transient Drive sync errors.",
		Acceptance: []string{"unit tests pass", "no new deps"},
	}
	inst := BuildInstruction(tk)
	if !strings.HasPrefix(inst, UntrustedInstructionHeader) {
		t.Fatalf("instruction must start with UntrustedInstructionHeader, got:\n%s", inst)
	}
	titleIdx := strings.Index(inst, tk.Title)
	bodyIdx := strings.Index(inst, tk.Body)
	accIdx := strings.Index(inst, "unit tests pass")
	if titleIdx <= 0 || bodyIdx <= titleIdx || accIdx <= bodyIdx {
		t.Fatalf("expected order header -> title -> body -> acceptance, got:\n%s", inst)
	}

	t.Run("without acceptance criteria", func(t *testing.T) {
		tkNoAcc := Ticket{
			Title: "Only title and body",
			Body:  "Do the work.",
		}
		instNoAcc := BuildInstruction(tkNoAcc)
		if strings.Contains(instNoAcc, "Acceptance criteria:") {
			t.Fatalf("unexpected acceptance section when empty:\n%s", instNoAcc)
		}
	})
}

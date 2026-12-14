package executor

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Request routing: a plain question ("how do I get CROWDSEC_BOUNCER_KEY?") is answered from the
// source in one read-only model call instead of planning, editing and verifying a change.
// Routing is rule based (no model call) and conservative: anything that asks for a change, or is
// not clearly a question, keeps the requested mode.

// Route modes (Executor.Route).
const (
	RouteOff  = "off"
	RouteAuto = "auto"
)

var (
	questionEnglish = regexp.MustCompile(`(?i)(^|[^a-z])(how|what|why|where|which|when|who|whose|is there|are there|does|do i|can i|should i|explain|describe|tell me)([^a-z]|$)`)
	editEnglish     = regexp.MustCompile(`(?i)(^|[^a-z])(add|fix|change|create|implement|refactor|update|remove|delete|rename|write|generate|make|build|convert|replace|move|migrate|upgrade|install|patch|edit|modify|set up|setup|document|resolve|repair|solve|debug|diagnose|clean|correct)([^a-z]|$)`)
	errorEnglish    = regexp.MustCompile(`(?i)(^|[^a-z])(error|failed|failure|fail|crash|panic|broken|bug|issue|exception|syntax|warning|warn)([^a-z]|$)`)
	questionThai    = []string{"ยังไง", "อย่างไร", "อะไร", "ทำไม", "ที่ไหน", "ตรงไหน", "เมื่อไหร่", "ไหม", "หรือไม่", "หรือเปล่า", "รึเปล่า", "ได้มา", "คือ", "แปลว่า", "อธิบาย", "หมายความ", "เท่าไหร่", "แบบไหน", "อันไหน"}
	editThai        = []string{"แก้", "เพิ่ม", "สร้าง", "ลบ", "เปลี่ยน", "ปรับ", "เขียน", "ทำให้", "ติดตั้ง", "อัปเดต", "อัพเดต", "ย้าย", "แทนที่", "ใส่", "เอาออก", "ตั้งค่า", "จัดการ", "รีแฟกเตอร์", "บันทึก", "แก้ไข", "ซ่อม", "ช่วยแก้"}
	errorThai       = []string{"ผิดพลาด", "ไม่ผ่าน", "พัง", "รันไม่ได้", "บิลด์ไม่ผ่าน", "ติด", "หลุด", "ค้าง", "ตาย", "เออเร่อ", "เออร์เรอร์", "มีปัญหา", "ใช้ไม่ได้"}
)

const (
	smallTalkMaxRunes = 40
	smallTalkMaxWords = 4
)

var smallTalkPhrases = map[string]struct{}{
	"ทดสอบ":     {},
	"เทส":       {},
	"สวัสดี":    {},
	"หวัดดี":    {},
	"ดีครับ":    {},
	"ดีค่ะ":     {},
	"ดีคะ":      {},
	"ขอบคุณ":    {},
	"โอเค":      {},
	"ok":        {},
	"okay":      {},
	"test":      {},
	"testing":   {},
	"ping":      {},
	"hi":        {},
	"hello":     {},
	"hey":       {},
	"thanks":    {},
	"thank you": {},
	"yo":        {},
}

var smallTalkThaiParticles = []string{
	"นะครับ",
	"นะคะ",
	"ครับผม",
	"ครับ",
	"ค่ะ",
	"คะ",
	"นะจ๊ะ",
	"นะจ้ะ",
	"นะจ้า",
	"นะ",
	"จ้า",
	"จ้ะ",
	"ฮะ",
}

func hasActionOrErrorMarker(text string) bool {
	if editEnglish.MatchString(text) {
		return true
	}
	for _, w := range editThai {
		if strings.Contains(text, w) {
			return true
		}
	}
	// Error or failure reports are actionable tasks for an agent, not passive questions.
	if errorEnglish.MatchString(text) {
		return true
	}
	for _, w := range errorThai {
		if strings.Contains(text, w) {
			return true
		}
	}
	return false
}

func trimTrailingNonWord(s string) string {
	return strings.TrimRightFunc(s, func(r rune) bool {
		return unicode.IsSpace(r) ||
			unicode.IsPunct(r) ||
			unicode.IsSymbol(r) ||
			r == '\ufe0f' ||
			r == '\ufe0e' ||
			r == '\u200d' ||
			r == 'ๆ'
	})
}

func trimTrailingThaiParticle(s string) (string, bool) {
	for _, p := range smallTalkThaiParticles {
		if strings.HasSuffix(s, p) {
			return strings.TrimSuffix(s, p), true
		}
	}
	return s, false
}

// isSmallTalk reports whether instruction is a short conversational greeting,
// acknowledgement, or ping without any code change or error markers.
func isSmallTalk(instruction string) bool {
	text := strings.TrimSpace(instruction)
	if text == "" || utf8.RuneCountInString(text) > smallTalkMaxRunes {
		return false
	}
	if len(strings.Fields(text)) > smallTalkMaxWords {
		return false
	}
	if hasActionOrErrorMarker(text) {
		return false
	}
	clean := strings.ToLower(strings.Join(strings.Fields(text), " "))
	for clean != "" {
		clean = trimTrailingNonWord(clean)
		if clean == "" {
			return false
		}
		if _, ok := smallTalkPhrases[clean]; ok {
			return true
		}
		next, trimmed := trimTrailingThaiParticle(clean)
		if !trimmed {
			return false
		}
		clean = next
	}
	return false
}

// ShouldRouteDirectAnswer reports whether instruction should be answered directly
// without workspace planning, file edits, worktrees, or verification commands.
func ShouldRouteDirectAnswer(instruction string) bool {
	return isSmallTalk(instruction) || isQuestion(instruction)
}

// isQuestion reports whether instruction only asks for information (or is short conversational small talk):
// it has a question/small-talk marker and no request to change anything, nor any report of an error or failure to resolve.
func isQuestion(instruction string) bool {
	text := strings.TrimSpace(instruction)
	if text == "" || len(text) > 2000 {
		return false
	}
	if hasActionOrErrorMarker(text) {
		return false
	}
	if isSmallTalk(text) {
		return true
	}
	if strings.Contains(text, "?") || questionEnglish.MatchString(text) {
		return true
	}
	for _, w := range questionThai {
		if strings.Contains(text, w) {
			return true
		}
	}
	return false
}

// answerPrompt asks for a direct, evidence-based answer to a question about the workspace,
// or a brief natural reply when the message is conversational small talk.
func answerPrompt(question, overview string) string {
	if isSmallTalk(question) {
		ctxBlock := ""
		if trimmed := strings.TrimSpace(overview); trimmed != "" {
			ctxBlock = "\nContext:\n" + trimmed
		}
		return "The user sent a brief conversational greeting, acknowledgement, or ping (not a coding task). Reply naturally and concisely in the user's language, letting them know you are ready and briefly what you can help with. Do NOT describe or summarize the repository/codebase unless asked, do NOT run external shell commands, do NOT emit lookup requests, and do NOT complain about missing source files or workspace citations.\nMessage: " + question + ctxBlock
	}
	return "Answer the user's question directly and concisely from the supplied source and project files. Do NOT invoke external shell commands or local CLI file readers (rely only on the APW-supplied context; if essential omitted files must be inspected first, respond once with ONLY {\"lookup\":{\"grep\":[{\"pattern\":\"...\"}],\"glob\":[\"**/*\"],\"read\":[{\"file\":\"relative/path\",\"start\":1,\"end\":200}],\"symbol\":[]}}). Cite relevant file paths (file:line) as evidence. If the user asks about an issue or how to implement something, explain clearly. Answer in the language of the question.\nQuestion: " + question + "\n" + overview
}

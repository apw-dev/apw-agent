package executor

import (
	"regexp"
	"strings"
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

// isQuestion reports whether instruction only asks for information: it has a question marker and
// no request to change anything, nor any report of an error or failure to resolve.
func isQuestion(instruction string) bool {
	text := strings.TrimSpace(instruction)
	if text == "" || len(text) > 2000 {
		return false
	}
	if editEnglish.MatchString(text) {
		return false
	}
	for _, w := range editThai {
		if strings.Contains(text, w) {
			return false
		}
	}
	// Error or failure reports are actionable tasks for an agent, not passive questions.
	if errorEnglish.MatchString(text) {
		return false
	}
	for _, w := range errorThai {
		if strings.Contains(text, w) {
			return false
		}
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

// answerPrompt asks for a direct, evidence-based answer to a question about the workspace.
func answerPrompt(question, overview string) string {
	return "Answer the user's question directly and concisely from the supplied source and project files. Do NOT invoke external shell commands or local CLI file readers (rely only on the APW-supplied context; if essential omitted files must be inspected first, respond once with ONLY {\"lookup\":{\"grep\":[{\"pattern\":\"...\"}],\"glob\":[\"**/*\"],\"read\":[{\"file\":\"relative/path\",\"start\":1,\"end\":200}],\"symbol\":[]}}). Cite relevant file paths (file:line) as evidence. If the user asks about an issue or how to implement something, explain clearly. Answer in the language of the question.\nQuestion: " + question + "\n" + overview
}

<div align="center">

<img src="cmd/apw-desktop/build/appicon.png" alt="โลโก้ APW" width="112" height="112">

# APW Agent

**ทีม AI ช่วยเขียนโค้ดบนเดสก์ท็อปของคุณ**
วางแผน แก้โค้ด และรันเทสต์ใน Git worktree แยกต่างหาก ไฟล์จริงของคุณไม่ถูกแตะจนกว่าคุณจะกดอนุมัติ

[English](README.md) · **ภาษาไทย**

[![Latest release](https://img.shields.io/github/v/release/apw-dev/apw-agent?label=release&color=0A84FF)](https://github.com/apw-dev/apw-agent/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/apw-dev/apw-agent/total?color=34C759)](https://github.com/apw-dev/apw-agent/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078D4?logo=windows&logoColor=white)](#-เริ่มต้นใช้งาน)
[![Go](https://img.shields.io/badge/Go-1.27+-00ADD8?logo=go&logoColor=white)](go.mod)
[![Desktop](https://img.shields.io/badge/Wails_v2-React_19-61DAFB?logo=react&logoColor=white)](internal/desktop/web)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[**ดาวน์โหลดสำหรับ Windows**](https://github.com/apw-dev/apw-agent/releases/latest) · [เริ่มต้นใช้งาน](#-เริ่มต้นใช้งาน) · [ฟีเจอร์](#-ฟีเจอร์) · [คู่มือฉบับเต็ม](#-คู่มือฉบับเต็ม)

<img src="docs/images/agents.png" alt="APW เดสก์ท็อป: ทีม Agent ที่มี CEO เป็นหัวหน้า" width="860">

</div>

---

## 💡 ทำไมต้อง APW?

ผู้ช่วยเขียนโค้ดส่วนใหญ่แก้ไฟล์ในโปรเจกต์ของคุณโดยตรง ถ้าแก้ผิด คุณต้องตามเก็บเอง **APW ทำกลับกัน:**

- 🛡️ **แก้ในสำเนาแยก** ทุกการแก้ไขเกิดใน Git worktree ของตัวเอง โฟลเดอร์งานจริงไม่ถูกแตะจนกว่าการแก้จะผ่านการตรวจ และคุณกด **Apply**
- 🧠 **สองสมอง** **Architect** วางแผนและรีวิวด้วยโมเดลที่เก่งที่สุดของคุณ ส่วน **Reflex** เขียนแพตช์และแก้จุดที่พังด้วยโมเดลที่เร็วและประหยัดกว่า
- 🧪 **ตรวจและซ่อมเอง** รัน `lint` `build` `test` ของโปรเจกต์คุณเอง (เว็บแอปมีเปิดเบราว์เซอร์แบบ headless เช็กหน้าขาวด้วย) ถ้าพังจะซ่อมจนผ่าน
- 🔄 **ใช้โมเดลไหนก็ได้ มีตัวสำรอง** Antigravity, Claude Code, Codex ที่ล็อกอินไว้, API key, Ollama หรือ LM Studio ถ้าโมเดลติดโควตาจะสลับไปตัวสำรองให้เอง
- 💻 **ใช้แบบที่ถนัด** แอปเดสก์ท็อป (`APW.exe`), เชลล์ใน Terminal (`apw`), คำสั่ง CLI, Editor ผ่าน Agent Client Protocol หรือ Gemini บนเว็บผ่าน MCP ทุกช่องทางใช้บริการเบื้องหลังตัวเดียวกันคือ `apwd` ปิดหน้าต่างไปงานก็ยังทำต่อ

---

## ✨ ฟีเจอร์

<table>
<tr>
<td width="50%" valign="top">

### 👥 ทีม AI มี CEO เป็นหัวหน้า
สร้าง Agent สำหรับงาน UI, รีวิว, ความปลอดภัย ฯลฯ แต่ละตัวมีโมเดลและบทบาทของตัวเอง เลือก **CEO** ให้เป็นหัวหน้า คอยแบ่งงาน ส่งต่อให้ลูกทีม และตรวจผล

</td>
<td width="50%" valign="top">

### 💬 หนึ่งงาน หนึ่งห้องแชท
เวลา CEO ส่งงานให้ลูกทีม ทั้งงานจะอยู่ใน **แชทเดียว** เห็นว่าใครสั่งใคร ลูกทีมทำอะไรไปบ้าง และสรุปตอนจบว่าทำอะไร ตรวจอะไรแล้ว และยังเหลืออะไร

</td>
</tr>
<tr>
<td valign="top">

### ✨ ใช้กับ Gemini บนเว็บได้ (MCP)
APW เปิด MCP server ให้ทีม Agent ของคุณ เพิ่มเป็น custom connector ใน Gemini แล้ว Gemini จะอ่าน แก้ และเทสต์โปรเจกต์ผ่าน APW ได้ มีลิงก์ออนไลน์ถาวร ตั้ง token ได้ และดูสถานะสดได้

</td>
<td valign="top">

### 🔌 ต่อโมเดลได้หลายเจ้า
มีปุ่มสำเร็จรูปสำหรับ **Gemini, OpenAI, Claude, NVIDIA, OpenRouter, Groq, DeepSeek, Ollama** หรือ endpoint ที่เข้ากันได้กับ OpenAI ปุ่ม **ทดสอบการเชื่อมต่อ** ดึงรายชื่อโมเดลมาให้เลือกโดยไม่เสียโทเคน

</td>
</tr>
</table>

<div align="center">
<img src="docs/images/mcp.png" alt="เชื่อมทีม Agent กับ Gemini ผ่าน MCP" width="49%">
<img src="docs/images/providers.png" alt="ปุ่มสำเร็จรูปผู้ให้บริการ AI พร้อมทดสอบการเชื่อมต่อ" width="49%">
</div>

---

## 🚀 เริ่มต้นใช้งาน

### 1. ติดตั้ง

- **Windows:** ดาวน์โหลด `APW-Setup-<version>.exe` จาก [release ล่าสุด](https://github.com/apw-dev/apw-agent/releases/latest) แล้วติดตั้ง
- **Build จากซอร์ส** (ต้องมี Go 1.27 ขึ้นไป):

  ```bash
  git clone https://github.com/apw-dev/apw-agent.git
  cd apw-agent
  go install ./cmd/...
  ```

### 2. เชื่อมต่อโมเดล

เปิด APW แล้วเพิ่มโมเดลที่ **ตั้งค่า → ผู้ให้บริการ AI** หรือสั่งจากโฟลเดอร์โปรเจกต์:

```bash
apw auth    # หาบัญชีที่ล็อกอินไว้, API key และเซิร์ฟเวอร์ในเครื่องอย่าง Ollama
apw model   # เลือกโมเดลสำหรับ Architect และ Reflex
```

### 3. อนุญาตโปรเจกต์แล้วสั่งงาน

```bash
apw trust   # อนุญาตให้ APW รันคำสั่ง build และ test ของโปรเจกต์นี้
apw run "เพิ่ม flag --json ให้คำสั่ง export พร้อมเขียนเทสต์"
```

APW จะวางแผน แก้ใน worktree ตรวจผล แสดงสรุป แล้วถาม `Apply ... [y/N]`

> 💡 ชอบใช้แบบหน้าต่างมากกว่า? สั่ง `apw desktop` หรือเปิด **APW** จาก Start Menu

---

## 🛠️ คำสั่งที่ใช้บ่อย

| อยากทำอะไร | คำสั่ง |
| :--- | :--- |
| แก้โค้ด รันเทสต์ แล้วดู diff ก่อนนำไปใช้ | `apw run "<งาน>"` |
| แก้โค้ด แล้วนำไปใช้อัตโนมัติเมื่อเทสต์ผ่าน | `apw run --auto "<งาน>"` |
| ขอแค่แผน (ไม่แก้โค้ด) | `apw plan "<งาน>"` |
| ให้รีวิวโค้ดพร้อมอ้าง `ไฟล์:บรรทัด` | `apw review "<สิ่งที่อยากให้ตรวจ>"` |
| ดูหรือนำ diff ของงานไปใช้ | `apw diff <id>` / `apw apply <id>` |
| ทำงานที่ค้างกลางทางต่อ | `apw resume [id]` |

---

## ✨ เชื่อม Gemini ผ่าน MCP

ให้ **Gemini บนเว็บ** ทำงานในโปรเจกต์ของคุณร่วมกับทีม Agent ได้ โดยไม่ต้องมี API key

1. ใน APW เปิดหน้า **MCP** แล้วกด **เปิดระบบ**
2. กด **เปิดลิงก์ออนไลน์** เพื่อสร้างลิงก์ HTTPS สาธารณะของเครื่องนี้ (ใช้ Cloudflare named tunnel ตั้งค่าได้ใน *ตั้งค่าขั้นสูง*)
3. คัดลอก URL ของ **CEO** แล้วเพิ่มเป็น custom connector ที่ [หน้า Connectors ของ Gemini](https://gemini.google.com/customize/connectors) (ปุ่ม **ตั้งค่า Gemini Connectors** ใน APW จะเปิดหน้านี้ให้)
4. สั่งงานใน Gemini ได้เลย ทุกขั้นตอนจะขึ้นสดใน APW ทั้งการอ่านไฟล์ การแก้ไข การรันคำสั่ง การส่งงานให้ลูกทีม และสรุปตอนจบ

เครื่องมือที่เปิดให้ Gemini ใช้ เช่น `workspace_info`, `list_files`, `search_code`, `read_file`, `batch_read_files`, `write_file`, `patch_file`, `run_command`, `git_diff`, `list_team_agents`, `delegate_as_agent` และ `finish_turn` ตั้งให้ต้องใช้ token ได้ เลือกได้ว่าจะเปิด Agent ตัวไหน และอนุมัติคำสั่งเสี่ยงจากในแอปได้ ตัว tunnel จะปิดตามเมื่อปิด APW

---

## 🛡️ ความปลอดภัยฉบับ 1 นาที

- **โฟลเดอร์ของคุณไม่ถูกแตะ** จนกว่าจะกด Apply และตอน Apply จะเช็กว่าชนกับไฟล์ที่คุณแก้เองหรือไม่
- **โฟลเดอร์ใหม่เริ่มแบบไม่ไว้ใจ** APW อ่าน วางแผน และรีวิวได้ แต่จะรันสคริปต์ install/build/test ของโปรเจกต์ก็ต่อเมื่อสั่ง `apw trust` แล้ว
- **worktree ไม่ใช่ sandbox** ไว้ใจเฉพาะ repo ที่คุณกล้ารันเอง หรือเปิด [sandbox](#-คู่มือฉบับเต็ม) แบบ `restricted` หรือ `docker`
- **key อยู่ในเครื่องคุณ** API key เก็บในเครื่อง ไม่แสดงกลับบนหน้าจอ และข้อความ error ถูกปิดบังส่วนที่เป็นความลับ

---

## 📖 คู่มือฉบับเต็ม

<details>
<summary><b>สิ่งที่ต้องมี และวิธีติดตั้งแบบอื่น</b></summary>

### สิ่งที่ต้องมี

- **Git** เพราะ APW ทำงานใน Git repository
- **โมเดล AI อย่างน้อย 1 ตัว** แบบใดแบบหนึ่ง:
  - บัญชี CLI ที่ล็อกอินไว้: **Antigravity (`agy`)**, **Claude Code** หรือ **Codex / ChatGPT**
  - API key ของ **Gemini, OpenAI, Anthropic, NVIDIA, OpenRouter, Groq, DeepSeek** หรือ API ที่เข้ากันได้กับ OpenAI
  - เซิร์ฟเวอร์โมเดลในเครื่อง เช่น **Ollama**, **LM Studio** หรือ **vLLM**
  - หรือ **Gemini บนเว็บ** ผ่าน MCP (ไม่ต้องมี API key)
- **เครื่องมือของโปรเจกต์คุณเอง** (Go, Node.js, Rust, Python, .NET ฯลฯ) เพื่อให้ APW build และเทสต์สิ่งที่แก้ได้
- ถ้าจะ build จากซอร์ส: **Go 1.27 ขึ้นไป** (และ Node.js สำหรับหน้าเดสก์ท็อป)

### การติดตั้ง

**ตัวติดตั้ง Windows (แนะนำ)** รัน `APW-Setup-<version>.exe` จะติดตั้ง `APW.exe`, `apw.exe` และ `apwd.exe` สร้างทางลัดใน Start Menu และตัวถอนการติดตั้ง และเลือกเพิ่ม APW เข้า `PATH` ได้ ทุก release มีไฟล์ `.sha256` ให้ตรวจไฟล์ที่ดาวน์โหลด

> ตัวโปรแกรมยังไม่ได้ code-sign Windows SmartScreen อาจเตือน ถ้าไว้ใจแหล่งที่มาให้กด **More info → Run anyway**

**ZIP แบบพกพา** แตก ZIP ไว้ในโฟลเดอร์เดียว ให้ `APW.exe` (ในไฟล์ชื่อ `apw-desktop.exe`), `apw.exe` และ `apwd.exe` **อยู่ด้วยกันในโฟลเดอร์เดียว** เพราะ CLI และแอปจะเลือกใช้ `apwd.exe` ที่อยู่ข้างๆ เสมอ

**Build จากซอร์ส** `go install ./cmd/...` ติดตั้ง CLI `apw` และ daemon `apwd` ถ้าจะ build แอปเดสก์ท็อปและตัวติดตั้ง ดู [docs/release.md](docs/release.md) ส่วน Linux (CachyOS / Arch) ดู [docs/linux.md](docs/linux.md) ตรวจการติดตั้งด้วย `apw version`

</details>

<details>
<summary><b>สองบทบาท: Architect และ Reflex</b></summary>

| บทบาท | หน้าที่ | ควรเลือก |
| --- | --- | --- |
| **Architect** (สมอง 2) | วางแผนงานใหญ่และรีวิวโค้ด | โมเดลที่เก่งที่สุดที่มี |
| **Reflex** (สมอง 1) | ตอบคำถามสั้น เขียนแพตช์ แก้ build/test ที่พัง | โมเดลที่เร็วและถูกกว่า |

```bash
apw model                          # เลือกแบบโต้ตอบ
apw model set architect <provider> # หรือตั้งตรงๆ
apw model set reflex <provider>
```

ในแอปเดสก์ท็อปใช้ **ตั้งค่า** (`Ctrl+,`) ถ้าทั้งสองบทบาทยังไม่ได้ชี้ไปที่โมเดลจริง APW จะไม่รับงาน และบอกว่าเจอโมเดลอะไร หรือควรเชื่อมต่ออะไร

</details>

<details>
<summary><b>การใช้แอปเดสก์ท็อป</b></summary>

เปิดจาก Start Menu, รัน `APW.exe` หรือสั่ง `apw desktop` (ถ้าไม่มี `APW.exe` คำสั่ง `apw desktop` จะเปิดหน้าเดียวกันในหน้าต่างแอปของ Edge)

- **แชท**: ประวัติทุกบทสนทนา แยกตาม Agent และตามงานของทีม เริ่มแชทใหม่กับ Agent ตัวไหนก็ได้
- **Agent**: สร้าง แก้ ทำสำเนา ลบ Agent บันทึกแม่แบบของคุณเอง และเลือก CEO
- **MCP**: เปิด MCP server เปิดลิงก์ออนไลน์ คัดลอก URL ของแต่ละ Agent และดูงานของ Gemini แบบสด
- **ตั้งค่า**: หน้าเต็มจอ แบ่งเป็น ทั่วไป, หน้าตา, ผู้ให้บริการ AI, CEO & ทีม, MCP และเครื่องนี้
- **แผงรีวิว**: ดู diff แบบแยกหรือรวม log การตรวจ และผลตามเกณฑ์ แล้วกดนำไปใช้หรือทิ้ง
- **ภาษาและธีม**: UI อังกฤษ/ไทย ธีมสว่างและมืด ปรับขนาดตัวอักษรได้

| ปุ่มลัด | ทำอะไร |
| --- | --- |
| `Ctrl+K` | เมนูคำสั่ง |
| `Ctrl+,` | ตั้งค่า |
| `Ctrl+B` | ซ่อน/แสดงแถบซ้าย |
| `Ctrl+J` | ซ่อน/แสดงแผงรีวิว |
| `Esc` | ออกจากหน้าตั้งค่า |

ถ้าจะไว้ใจโฟลเดอร์ในแอปเดสก์ท็อป ใช้ป๊อปอัปของ workspace (หรือสั่ง `apw trust` ในโฟลเดอร์นั้น)

</details>

<details>
<summary><b>การใช้เชลล์ใน Terminal</b></summary>

สั่ง `apw` เฉยๆ เพื่อเปิดเชลล์ พิมพ์งานเป็นภาษาธรรมดา หรือถามคำถาม คำถามง่ายๆ จะได้คำตอบเลยโดยไม่ต้องเริ่มงาน

```text
  ▄▀█ █▀█ █░█░█
  █▀█ █▀▀ ▀▄▀▄▀   v0.1.0 (APW Agent)
 ───────────────────────────────────────────────────────
  Brain 1 (Reflex) : Reflex Engine [Available]
  Brain 2 (Deep)   : Architect     [Standby]
  Daemon (apwd)    : Running (PID: 14820) | 17 Skills Loaded
 ───────────────────────────────────────────────────────
  Workspace        : ~/projects/my-app (Go)

apw > _
```

| คำสั่ง | ทำอะไร |
| --- | --- |
| `/help` | ดูคำสั่งทั้งหมด |
| `/mode ask\|auto\|plan\|unverified` | เปลี่ยนโหมดอนุมัติ (`Shift+Tab` วนโหมด) |
| `/model`, `/auth` | เลือกโมเดล, เชื่อมต่อผู้ให้บริการ |
| `/trust` | อนุญาต build/test ใน workspace นี้ |
| `/plan <งาน>`, `/review <งาน>` | ขอแค่แผน หรือรีวิวแบบอ่านอย่างเดียว |
| `/tasks`, `/diff <id>`, `/apply <id>` | ดูรายการงาน, ดู diff, นำไปใช้ |
| `/cancel <id>`, `/resume [id]` | หยุดงาน หรือทำงานที่ค้างต่อจาก checkpoint |
| `/status`, `/skills` | สถานะและโมเดลที่ใช้อยู่, skill ที่โหลดไว้ |
| `/new`, `/clear` | เริ่ม session ใหม่, ล้างหน้าจอ |
| `/quit` | ออกจากเชลล์ (`apwd` ยังทำงานต่อ) กด `Ctrl+C` สองครั้งหรือ `Ctrl+D` ก็ออกได้ |

</details>

<details>
<summary><b>โหมดอนุมัติ</b></summary>

| โหมด | แก้ไฟล์? | รัน build/test? | ต้อง `apw trust`? | นำไปใช้กับโฟลเดอร์คุณ |
| --- | --- | --- | --- | --- |
| **`ask`** (ค่าเริ่มต้น) | ใน worktree | ใช่ | ใช่ | หลังคุณยืนยัน |
| **`auto`** | ใน worktree | ใช่ | ใช่ | อัตโนมัติเมื่อตรวจผ่าน |
| **`plan`** | ไม่ | ไม่ | ไม่ | ไม่เลย ได้แค่แผน |
| **`unverified`** | ใน worktree | ไม่ (เช็กแค่ไฟล์) | ไม่ | หลังคุณยืนยัน รายงานติดป้าย `UNVERIFIED` |

ตั้งค่าเริ่มต้นด้วย `"approval"` ใน `apw.json` หรือที่ **ตั้งค่า → CEO & ทีม** เปลี่ยนระหว่างใช้ด้วย `/mode` หรือ `Shift+Tab` หรือใช้ flag `--auto` / `--no-verify`

</details>

<details>
<summary><b>คำสั่งทั้งหมด</b></summary>

| อยากทำอะไร | คำสั่ง |
| --- | --- |
| แก้โค้ด เทสต์ แล้วรออนุมัติ | `apw run "<งาน>"` |
| แก้โค้ด แล้วนำไปใช้อัตโนมัติถ้าเทสต์ผ่าน | `apw run --auto "<งาน>"` |
| ขอ diff โดยไม่รันโค้ดของโปรเจกต์ | `apw preview "<งาน>"` |
| แก้โดยไม่ build/test (repo ที่ยังไม่ไว้ใจ) | `apw run --no-verify "<งาน>"` |
| ขอแค่แผน | `apw plan "<งาน>"` (บันทึกที่ `.apw/plans/`) |
| รีวิวโค้ดพร้อมอ้าง `ไฟล์:บรรทัด` | `apw review "<สิ่งที่อยากให้ตรวจ>"` |
| ดูงานทั้งหมด / รายงานของงานเดียว | `apw tasks` / `apw task <id>` |
| ดูหรือนำ diff ไปใช้ | `apw diff <id>` / `apw apply <id>` |
| ติดตามงานที่กำลังรัน | `apw watch <id>` (`Ctrl+C` เพื่อเลิกดู) |
| หยุดหรือทำงานต่อ | `apw cancel <id>` / `apw resume [id]` |
| รันการตรวจของโปรเจกต์เอง | `apw verify .` |
| คืนพื้นที่ดิสก์จากงานเก่า | `apw cleanup --dry-run` แล้วค่อย `apw cleanup` |
| ควบคุมบริการเบื้องหลัง | `apw daemon status\|start\|stop` |

ทุกคำสั่งที่เกี่ยวกับงานรับ `--config <path>` เพื่อใช้ `apw.json` ไฟล์อื่นได้ ดูทั้งหมดด้วย `apw help`

</details>

<details>
<summary><b>โปรเจกต์ที่รองรับและการตรวจผล</b></summary>

APW ดูชนิดโปรเจกต์จากไฟล์ที่รากของ repo แล้วรันการตรวจเหล่านี้ใน worktree:

| โปรเจกต์ (ดูจาก) | การตรวจ |
| --- | --- |
| **Go** (`go.mod`) | `gofmt` → `go vet` → `go build` → `go test` |
| **Node.js / TypeScript** (`package.json`) | `install` → `format:check` → `lint` → `typecheck` → `build` → `test` (เฉพาะสคริปต์ที่มี) |
| **Rust** (`Cargo.toml`) | `cargo fmt --check` → `cargo build` → `cargo test` |
| **Python** (`pyproject.toml`, `requirements.txt`) | `ruff check` (ถ้าติดตั้งไว้) → `pytest` (ถ้ามีเทสต์) |
| **.NET / C# / F#** (`*.sln`, `*.csproj`, `*.fsproj`) | `dotnet test` |
| **HTML/CSS แบบ static** (`index.html`) | เช็กว่าไฟล์ใน `src` / `href` มีอยู่จริง |

**เว็บแอป** (Vite, React, Vue, Svelte, Preact, Solid ที่มีสคริปต์ `build` และ HTML แบบ static) จะได้ตรวจด้วยเบราว์เซอร์แบบ headless หลัง build ด้วย APW เปิดหน้าที่ `127.0.0.1` และถือว่าไม่ผ่านถ้ามี error ตอนรันหรือหน้าขาว ภาพหน้าจอเก็บไว้ที่ `<worktree>/.apw/browser/index.png` ปิดได้ด้วย `"verify": { "browser": "off" }`

**การตรวจแบบกำหนดเอง** สำหรับ monorepo หรือเครื่องมืออื่น ระบุขั้นตอนเองได้ แต่ละขั้นรันเป็นรายการอาร์กิวเมนต์ตรงๆ (ไม่ผ่าน shell):

```json
{
  "verify": {
    "stages": [
      { "name": "lint", "run": ["pnpm", "lint"] },
      { "name": "typecheck", "run": ["pnpm", "exec", "tsc", "--noEmit"] },
      { "name": "test", "run": ["pnpm", "test"], "env": { "CI": "true" }, "timeout_sec": 600 }
    ]
  }
}
```

</details>

<details>
<summary><b>การตั้งค่า (<code>apw.json</code>)</b></summary>

APW อ่าน **`apw.json`** ที่รากของโปรเจกต์ คำสั่ง `apw auth`, `apw model` และหน้าตั้งค่าในแอปจะเขียนไฟล์นี้ให้ ดูทุกส่วนได้ใน [`apw.example.json`](apw.example.json) อย่าเอาไฟล์ตัวอย่างไปทับ `apw.json` ที่มีอยู่แล้ว

```json
{
  "approval": "ask",
  "roles": {
    "architect": "agy:claude-sonnet-5-5-high",
    "reflex": "agy:gemini-3.8-flash-high"
  },
  "failover": {
    "architect": ["agy:claude-opus-5-5-high"],
    "reflex": ["claude-sub:claude-haiku-5-5"]
  },
  "budget": { "max_repairs": 3, "task_timeout_sec": 600 },
  "research": { "enabled": false }
}
```

- **`roles`**: โมเดลของ Architect และ Reflex
- **`failover`**: โมเดลสำรอง ลองตามลำดับเมื่อโมเดลติดโควตาหรือหมดเวลา APW รอเฉพาะโควตาที่ติด และจำว่าตัวสำรองไหนใช้ได้ตลอดงานนั้น
- **`budget`**: ซ่อมได้กี่รอบ และงานหนึ่งใช้เวลาได้นานแค่ไหน
- **`research`**: ให้ Architect อ่านเอกสารทางการ (pkg.go.dev, docs.rs, MDN, react.dev, vite.dev, npm และ `research.hosts` ของคุณ) หรือค้นด้วย Brave Search (`BRAVE_API_KEY`) ก่อนวางแผน
- **`planning.proposals`** / **`planning.judge`**: ขอแผนจากหลายโมเดลแล้วเลือกแผนที่ดีที่สุด
- **`retention`**: เก็บงานที่เสร็จแล้วไว้นานแค่ไหน (ใช้กับ `apw cleanup`)

**คำสั่งประจำโปรเจกต์** ใส่ **`APW.md`** (หรือ `AGENTS.md`) ที่ราก repo เขียนกติกาของคุณ เช่น สไตล์โค้ด กติกาสถาปัตยกรรม ภาษา UI ที่ต้องการ APW จะใส่เนื้อหาสูงสุด 12 KiB ลงในทุก prompt ของการวางแผน รีวิว และแพตช์ แต่ใช้ลบล้างกฎความปลอดภัยของ APW ไม่ได้

</details>

<details>
<summary><b>ความปลอดภัยและ sandbox</b></summary>

- **โฟลเดอร์ของคุณไม่ถูกแตะ** จนกว่าจะ Apply งานเกิดใน worktree แยก: `%LOCALAPPDATA%\apw\wt\<workspace>\<task>` บน Windows และ `~/.cache/apw/wt/...` บน Linux
- **Apply เช็กการชนกันก่อน** ถ้าระหว่างนั้นคุณแก้ไฟล์เดียวกัน APW จะตรวจเจอแทนที่จะเขียนทับ
- **เริ่มแบบไม่ไว้ใจ** สคริปต์ของ repo จะรันหลัง `apw trust` เท่านั้น worktree อย่างเดียว **ไม่ได้** ป้องกันโค้ด build หรือเทสต์ที่ประสงค์ร้าย ไว้ใจเฉพาะ repo ที่คุณกล้ารันเอง
- **sandbox สำหรับโค้ดที่ไม่ไว้ใจ** รันการตรวจแบบแยกด้วย OS หรือ container:

  ```json
  {
    "sandbox": {
      "mode": "restricted",
      "network": "install",
      "memory_mb": 4096,
      "pass_env": ["NPM_TOKEN"]
    }
  }
  ```

  - `restricted`: ใช้ low-integrity job object บน Windows หรือ `bubblewrap` บน Linux เขียนได้เฉพาะใน worktree
  - `docker`: แต่ละขั้นรันใน container ใหม่ (`sandbox.image`) ที่ mount เฉพาะ worktree
  - ทั้งสองโหมดซ่อนตัวแปรแวดล้อมที่ดูเหมือนความลับ (`*KEY*`, `*TOKEN*`, `*SECRET*`, `*PASSWORD*`, `APW_*`) ยกเว้นที่ระบุใน `pass_env`

รายละเอียดโมเดลความปลอดภัยทั้งหมดอยู่ที่ [docs/task-lifecycle.md](docs/task-lifecycle.md)

</details>

<details>
<summary><b>การเชื่อมต่ออื่นๆ</b></summary>

```bash
apw issue 42     # GitHub issue → แก้และตรวจบน branch ใหม่ → draft PR (ต้องมี gh)
apw acp          # Agent Client Protocol server บน stdio สำหรับ editor ที่รองรับ ACP
apw channel      # ตั้งบอท Telegram (token + user ID ที่อนุญาต) เพื่อสั่งงานจากแชท
apw eval         # วัดผล APW กับ repo ตัวอย่างที่มีเทสต์ซ่อน (ดู docs/eval.md)
```

- **`apw issue`** ถามก่อน push ใช้ branch สะอาดชื่อ `apw/issue-<n>-...` และไม่แตะ working tree ในเครื่องคุณ
- **`apw acp`** ให้ editor ใช้โหมดเดียวกัน (`ask`, `auto`, `plan`, `unverified`) เห็นความคืบหน้าสด และถามก่อนนำไปใช้

</details>

<details>
<summary><b>แก้ปัญหา</b></summary>

| ปัญหา | วิธีแก้ |
| --- | --- |
| งานถูกปฏิเสธ และพูดถึง `apw-builtin` | ยังไม่ได้ตั้งโมเดลจริง สั่ง `apw auth` แล้ว `apw model` (หรือ **ตั้งค่า** ในแอป `Ctrl+,`) |
| `run` หรือ `verify` ไม่ยอมรัน | โฟลเดอร์ยังไม่ได้รับความไว้ใจ สั่ง `apw trust` หรือใช้ `apw preview` / `--no-verify` แทน |
| **ทดสอบการเชื่อมต่อ** บอกว่า API key ผิด | ตรวจ key และดูว่าเลือกปุ่มตรงกับผู้ให้บริการ (เปลี่ยนปุ่มแล้ว key จะถูกล้างโดยตั้งใจ) |
| ลิงก์ออนไลน์ขึ้น "maximum number of connections" | ยังมี tunnel อีกตัวค้างอยู่ ปิดแล้วเปิดระบบใน APW ใหม่ APW จะเก็บ tunnel ที่ค้างของตัวเองให้ |
| โมเดลติดโควตาบ่อย | เพิ่มโมเดลสำรองใน `failover` ของ `apw.json` |
| CLI ไม่ยอมใช้ daemon ที่รันอยู่ | `apw`, `apwd` และ `APW.exe` มาจากคนละเวอร์ชัน สั่ง `apw daemon stop` แล้วใช้ไฟล์จาก release เดียวกัน ตรวจด้วย `apw version --json` และ `apwd --version` |
| งานหยุดกลางทาง | `apw resume <task-id>` ทำต่อจากขั้นล่าสุดที่เสร็จ |
| เว็บแอปตรวจไม่ผ่านเพราะหน้าขาว | ดูภาพที่ `<worktree>/.apw/browser/index.png` หรือปิดการตรวจด้วย `"verify": { "browser": "off" }` |
| ดิสก์เต็มขึ้นเรื่อยๆ | `apw cleanup --dry-run` ดูก่อนว่าจะลบอะไร หยุด daemon ก่อนถ้าจะล้างเต็มที่ |
| Windows SmartScreen บล็อกตัวติดตั้ง | ตัวโปรแกรมยังไม่ได้ sign กด **More info → Run anyway** ถ้าไว้ใจแหล่งที่มา |

</details>

<details>
<summary><b>การอัปเกรด</b></summary>

1. ดูงานที่รันอยู่ด้วย `apw tasks` แล้วหยุด daemon: `apw daemon stop`
2. ปิดเชลล์ `apw` และหน้าต่าง `APW.exe` ทั้งหมด (ตัวติดตั้งจะปิดโปรเซส APW ในโฟลเดอร์ของมันให้ด้วย)
3. เก็บสำเนาไฟล์เก่าไว้เผื่อต้องย้อนกลับ
4. เปลี่ยน **ทั้งสามไฟล์** พร้อมกัน (`APW.exe`, `apw.exe`, `apwd.exe`) หรือรันตัวติดตั้งใหม่
5. อย่าแตะ `apw.json`, `.apw` และ `.git` ของโปรเจกต์
6. เปิด APW ใหม่ ตรวจ `apw tasks` แล้ว `apw resume` งานที่ค้าง

</details>

---

## 📚 อ่านเพิ่มเติม (ภาษาอังกฤษ)

- [สถาปัตยกรรมและการทำงานภายใน](docs/architecture.md)
- [วงจรชีวิตของงานและโมเดลความปลอดภัย](docs/task-lifecycle.md)
- [การออก release และแพ็กเกจ](docs/release.md)
- [การวัดผล](docs/eval.md)
- [หลักฐานการตรวจรับ](docs/acceptance.md)
- [แผนงาน](docs/roadmap.md)

## สัญญาอนุญาต

เผยแพร่ภายใต้ [MIT License](LICENSE)

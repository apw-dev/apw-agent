<script lang="ts">
  import { onMount } from "svelte";
  import {
    Play,
    Square,
    Copy,
    Check,
    ExternalLink,
    Terminal,
    ChevronUp,
    ChevronDown,
    Globe,
    Trash2,
    Maximize2,
    FileText,
    WrapText,
    ArrowDown
  } from "lucide-svelte";
  import {
    terminalSessions,
    selectedTerminalSessionId,
    terminalDockOpen,
    terminalError,
    loadTerminalState,
    runCommandInAPW,
    openCommandInExternalTerminal,
    stopTerminalSession,
    clearFinishedTerminalSessions,
    copyTextToClipboard
  } from "../lib/stores/terminal";
  import { openExternalURL } from "../lib/shell";
  import { t, locale } from "../lib/i18n";

  let customCommand = $state("");
  let customPortInput = $state("");
  let copiedKey = $state("");
  let logEl: HTMLDivElement | undefined = $state();
  let lastOutputLen = 0;
  let isExpanded = $state(false);
  let wrapLines = $state(true);
  let userScrolledUp = $state(false);

  const runningSessions = $derived($terminalSessions.filter((s) => s.status === "running"));
  const selectedSession = $derived(
    $terminalSessions.find((s) => s.id === $selectedTerminalSessionId) ||
      runningSessions[0] ||
      $terminalSessions[$terminalSessions.length - 1] ||
      null
  );

  function parsedCustomPort(): number | undefined {
    const n = parseInt(customPortInput.trim(), 10);
    if (!Number.isNaN(n) && n >= 1024 && n <= 65535) {
      return n;
    }
    return undefined;
  }

  async function flashCopied(key: string, text: string) {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      copiedKey = key;
      setTimeout(() => {
        if (copiedKey === key) copiedKey = "";
      }, 1600);
    }
  }

  async function onRunCustom() {
    const cmd = customCommand.trim();
    if (!cmd) return;
    const p = parsedCustomPort();
    customCommand = "";
    await runCommandInAPW(cmd, p ? `http://localhost:${p}` : undefined, p);
  }

  async function onOpenExternalCustom() {
    const cmd = customCommand.trim();
    if (!cmd) return;
    await openCommandInExternalTerminal(cmd, parsedCustomPort());
  }

  function shortUrlLabel(u: string): string {
    return u.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  }

  // Deduplicate and normalize URLs (e.g. trim trailing slash so http://localhost:5173/ and http://localhost:5173 don't duplicate)
  const uniqueUrls = $derived.by(() => {
    const raw = selectedSession?.urls || [];
    const seen = new Set<string>();
    const res: string[] = [];
    for (const u of raw) {
      const clean = (u || "").trim();
      if (!clean) continue;
      const normalized = clean.replace(/\/+$/, "");
      if (!seen.has(normalized)) {
        seen.add(normalized);
        res.push(clean);
      }
    }
    return res;
  });

  // Emulate terminal carriage returns (\r) so in-place progress updates (cargo, npm, vite)
  // overwrite the current line cleanly instead of concatenating infinitely
  function processTerminalOutput(raw: string): string {
    if (!raw) return "";
    const rawLines = raw.split(/\r?\n/);
    const result: string[] = [];
    for (const line of rawLines) {
      if (line.includes("\r")) {
        const parts = line.split("\r");
        let active = "";
        for (const p of parts) {
          if (p.length > 0) active = p;
        }
        result.push(active);
      } else {
        result.push(line);
      }
    }
    while (result.length > 0 && result[result.length - 1].trim() === "") {
      result.pop();
    }
    return result.join("\n");
  }

  const cleanedOutput = $derived(processTerminalOutput(selectedSession?.output || ""));

  function onLogScroll() {
    if (!logEl) return;
    const threshold = 40;
    const atBottom = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight <= threshold;
    userScrolledUp = !atBottom;
  }

  function scrollToBottom() {
    if (logEl) {
      logEl.scrollTop = logEl.scrollHeight;
      userScrolledUp = false;
    }
  }

  $effect(() => {
    const outLen = cleanedOutput.length;
    if (outLen !== lastOutputLen) {
      lastOutputLen = outLen;
      if (!userScrolledUp) {
        queueMicrotask(() => {
          scrollToBottom();
        });
      }
    }
  });

  onMount(() => {
    void loadTerminalState();
    const timer = setInterval(() => {
      void loadTerminalState();
    }, 2500);
    return () => clearInterval(timer);
  });
</script>

<!-- Project commands live in each response's launch block (TaskCard). This dock only shows the
     console for commands started there, and a reopen control while something is still running. -->
{#if $terminalDockOpen || runningSessions.length > 0}
<section class="apw-run-dock" aria-label="APW Console" data-testid="apw-run-dock">
  <div class="console-head">
    <button
      type="button"
      class="dock-toggle-btn"
      class:active={$terminalDockOpen || runningSessions.length > 0}
      onclick={() => terminalDockOpen.update((v) => !v)}
      data-testid="toggle-run-dock-btn"
      aria-expanded={$terminalDockOpen}
    >
      <Terminal size={13} />
      <span class="dock-title">Console</span>
      {#if runningSessions.length > 0}
        <span class="running-pill mono">
          <span class="pulse-dot"></span>
          {$t(`Running ${runningSessions.length}`, `กำลังรัน ${runningSessions.length}`)}
        </span>
      {/if}
      {#if $terminalDockOpen}
        <ChevronDown size={13} />
      {:else}
        <ChevronUp size={13} />
      {/if}
    </button>
  </div>

  {#if $terminalDockOpen}
    <div class="console-drawer" data-testid="apw-console-drawer">
      {#if $terminalError}
        <div class="term-err-banner">{$terminalError}</div>
      {/if}

      <div class="custom-cmd-bar">
        <span class="cmd-prompt mono">PS&gt;</span>
        <input
          type="text"
          class="cmd-input mono"
          bind:value={customCommand}
          placeholder={$t("Enter custom command, e.g. npm run dev", "พิมพ์คำสั่งรันเอง เช่น npm run dev")}
          onkeydown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void onRunCustom();
            }
          }}
          data-testid="custom-terminal-input"
        />
        <label
          class="port-override-box mono"
          title={$t(
            "Override port to avoid conflicts (leave blank to auto-assign a free port)",
            "กำหนดพอร์ตเองเพื่อไม่ให้ชนกับระบบอื่น (เว้นว่างให้ APW หาพอร์ตว่างให้อัตโนมัติ)"
          )}
        >
          <span>PORT:</span>
          <input
            type="text"
            class="port-override-input mono"
            bind:value={customPortInput}
            placeholder={$t("Auto", "อัตโนมัติ")}
            maxlength="5"
          />
        </label>
        <button
          type="button"
          class="cmd-act-btn primary"
          disabled={!customCommand.trim()}
          onclick={onRunCustom}
          title={$t("Run inside APW Console with automatic port conflict protection", "รันคำสั่งภายใน APW Console พร้อมกำหนดพอร์ตไม่ให้ชนกับระบบอื่น")}
        >
          <Play size={11} />
          <span>{$t("Run in APW", "รันใน APW")}</span>
        </button>
        <button
          type="button"
          class="cmd-act-btn"
          disabled={!customCommand.trim()}
          onclick={onOpenExternalCustom}
          title={$t("Open in a separate PowerShell window", "เปิดหน้าต่าง PowerShell แยกเพื่อรันคำสั่งนี้")}
        >
          <ExternalLink size={11} />
          <span>{$t("Open Terminal", "เปิด Terminal")}</span>
        </button>
        <button
          type="button"
          class="cmd-act-btn"
          disabled={!customCommand.trim()}
          onclick={() => flashCopied("custom-cmd", customCommand.trim())}
          title={$t("Copy command", "คัดลอกคำสั่ง")}
        >
          {#if copiedKey === "custom-cmd"}
            <Check size={11} />
            <span>{$t("Copied", "คัดลอกแล้ว")}</span>
          {:else}
            <Copy size={11} />
            <span>{$t("Copy", "คัดลอก")}</span>
          {/if}
        </button>
      </div>

      {#if $terminalSessions.length > 0}
        <div class="session-tabs-bar">
          <div class="session-tabs">
            {#each $terminalSessions as sess (sess.id)}
              <button
                type="button"
                class="sess-tab mono"
                class:active={selectedSession?.id === sess.id}
                onclick={() => selectedTerminalSessionId.set(sess.id)}
              >
                <span class="sess-dot {sess.status}"></span>
                <span class="sess-cmd">{sess.command}</span>
                {#if sess.urls?.length}
                  <span class="sess-port-tag">
                    {sess.urls[0].replace(/^https?:\/\/localhost/i, "").replace(/\/+$/, "")}
                  </span>
                {:else if sess.port}
                  <span class="sess-port-tag">:{sess.port}</span>
                {/if}
              </button>
            {/each}
          </div>

          <button
            type="button"
            class="clear-sess-btn"
            onclick={clearFinishedTerminalSessions}
            title={$t("Clear finished sessions", "ล้างรายการที่รันเสร็จแล้ว")}
          >
            <Trash2 size={11} />
            <span>{$t("Clear Finished", "ล้างที่จบแล้ว")}</span>
          </button>
        </div>

        {#if selectedSession}
          <div class="session-viewer" class:expanded={isExpanded}>
            <!-- Modern Terminal Window Titlebar -->
            <div class="terminal-titlebar">
              <div class="titlebar-left">
                <div class="window-dots" aria-hidden="true">
                  <span class="dot dot-close"></span>
                  <span class="dot dot-min"></span>
                  <span class="dot dot-max"></span>
                </div>
                <div class="session-info mono">
                  <span class="status-badge {selectedSession.status}">
                    {#if selectedSession.status === "running"}
                      <span class="pulse-indicator"></span>
                      <span>{$t("Running", "กำลังรัน")}</span>
                      {#if selectedSession.pid}
                        <span class="pid-pill">PID {selectedSession.pid}</span>
                      {/if}
                    {:else if selectedSession.status === "exited"}
                      <span class="status-symbol">✓</span>
                      <span>{$t("Done", "เสร็จสิ้น")} (Exit 0)</span>
                    {:else if selectedSession.status === "stopped"}
                      <span class="status-symbol">■</span>
                      <span>{$t("Stopped", "หยุดแล้ว")}</span>
                    {:else}
                      <span class="status-symbol">✗</span>
                      <span>{$t("Failed", "ล้มเหลว")} ({selectedSession.exit_code})</span>
                    {/if}
                  </span>
                  <span class="cmd-pill" title={selectedSession.command}>{selectedSession.command}</span>
                </div>
              </div>

              <div class="titlebar-right">
                {#each uniqueUrls as u (u)}
                  <button
                    type="button"
                    class="url-glow-btn mono"
                    onclick={() => openExternalURL(u)}
                    title={$t(`Open ${shortUrlLabel(u)}`, `เปิด ${shortUrlLabel(u)}`)}
                  >
                    <Globe size={11} />
                    <span>{$t(`Open ${shortUrlLabel(u)}`, `เปิด ${shortUrlLabel(u)}`)}</span>
                    <ExternalLink size={10} />
                  </button>
                {/each}

                <div class="tool-btn-group">
                  <button
                    type="button"
                    class="tool-btn"
                    class:active={wrapLines}
                    onclick={() => (wrapLines = !wrapLines)}
                    title={wrapLines
                      ? $t("Disable wrap", "ปิดการตัดบรรทัด")
                      : $t("Enable wrap", "เปิดการตัดบรรทัด")}
                  >
                    <WrapText size={12} />
                  </button>

                  <button
                    type="button"
                    class="tool-btn"
                    class:active={isExpanded}
                    onclick={() => (isExpanded = !isExpanded)}
                    title={isExpanded
                      ? $t("Collapse terminal", "ย่อหน้าต่าง Terminal")
                      : $t("Expand terminal", "ขยายหน้าต่าง Terminal")}
                  >
                    {#if isExpanded}
                      <ChevronUp size={13} />
                    {:else}
                      <Maximize2 size={12} />
                    {/if}
                  </button>

                  <button
                    type="button"
                    class="tool-btn"
                    onclick={() => flashCopied("sess-cmd-" + selectedSession.id, selectedSession.command)}
                    title={$t("Copy Command", "คัดลอกคำสั่ง")}
                  >
                    {#if copiedKey === "sess-cmd-" + selectedSession.id}
                      <Check size={12} class="text-green" />
                    {:else}
                      <Copy size={12} />
                    {/if}
                  </button>

                  <button
                    type="button"
                    class="tool-btn"
                    onclick={() => flashCopied("sess-out-" + selectedSession.id, cleanedOutput)}
                    title={$t("Copy Log", "คัดลอก Log ทั้งหมด")}
                  >
                    {#if copiedKey === "sess-out-" + selectedSession.id}
                      <Check size={12} class="text-green" />
                    {:else}
                      <FileText size={12} />
                    {/if}
                  </button>

                  <button
                    type="button"
                    class="tool-btn"
                    onclick={() => openCommandInExternalTerminal(selectedSession.command, selectedSession.port)}
                    title={$t("Open in External Terminal", "เปิดใน Terminal ภายนอก")}
                  >
                    <ExternalLink size={12} />
                  </button>
                </div>

                {#if selectedSession.status === "running"}
                  <button
                    type="button"
                    class="proc-btn stop"
                    onclick={() => stopTerminalSession(selectedSession.id)}
                    title={$t("Stop Process", "หยุดโปรเซส")}
                  >
                    <Square size={10} />
                    <span>{$t("Stop", "หยุด")}</span>
                  </button>
                {:else}
                  <button
                    type="button"
                    class="proc-btn rerun"
                    onclick={() =>
                      runCommandInAPW(
                        selectedSession.command,
                        selectedSession.port ? `http://localhost:${selectedSession.port}` : undefined,
                        selectedSession.port
                      )}
                    title={$t("Rerun Command", "รันคำสั่งนี้ใหม่")}
                  >
                    <Play size={10} />
                    <span>{$t("Rerun", "รันใหม่")}</span>
                  </button>
                {/if}
              </div>
            </div>

            <!-- Terminal Screen Body -->
            <div
              class="terminal-screen"
              class:nowrap={!wrapLines}
              bind:this={logEl}
              onscroll={onLogScroll}
            >
              {#if cleanedOutput}
                <pre class="terminal-body mono selectable">{cleanedOutput}</pre>
              {:else}
                <div class="terminal-waiting mono">
                  <span class="prompt-sym">$</span>
                  <span>{$t("Waiting for process output...", "กำลังรอผลลัพธ์จากโปรเซส...")}</span>
                  <span class="cursor-blink"></span>
                </div>
              {/if}

              {#if userScrolledUp}
                <button
                  type="button"
                  class="scroll-bottom-fab mono"
                  onclick={scrollToBottom}
                  title={$t("Scroll to latest output", "เลื่อนลงล่างสุด")}
                >
                  <ArrowDown size={11} />
                  <span>{$t("Latest", "ล่าสุด")}</span>
                </button>
              {/if}
            </div>
          </div>
        {/if}
      {:else}
        <div class="empty-console-hint">
          {#if $locale === "th"}
            ยังไม่มีโปรเซสของโปรเจกต์นี้ที่กำลังรัน — หากพอร์ตเดิม (เช่น :5173 หรือ :8080) มีระบบอื่นใช้อยู่ APW จะสลับหาพอร์ตว่างให้อัตโนมัติ หรือพิมพ์เลขพอร์ตที่ต้องการในช่อง <b>PORT</b> ด้านบนได้เลยครับ
          {:else}
            No running processes for this project — if a default port (e.g. :5173 or :8080) is busy, APW automatically selects a free port, or you can specify one in the <b>PORT</b> field above.
          {/if}
        </div>
      {/if}
    </div>
  {/if}
</section>
{/if}

<style>
  .apw-run-dock {
    max-width: 820px;
    width: 100%;
    margin: 12px auto 16px;
    padding: 0 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .console-head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 12px;
    border-radius: 10px;
    border: 1px solid var(--line);
    background: var(--panel);
    box-shadow: var(--shadow-sm);
  }

  .dock-toggle-btn {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 4px 10px;
    border-radius: 7px;
    border: 1px solid var(--line);
    background: var(--panel-subtle);
    color: var(--text);
    font-size: 11.5px;
    font-weight: 600;
    transition: all 0.15s ease;
  }
  .dock-toggle-btn.active {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
  }
  .dock-toggle-btn:hover {
    background: var(--hover);
  }

  .running-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--ok-soft);
    color: var(--ok);
    font-size: 10.5px;
    font-weight: 600;
  }
  .pulse-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ok);
    animation: pulse 1.6s infinite ease-in-out;
  }

  @keyframes pulse {
    0% {
      opacity: 1;
      transform: scale(0.95);
    }
    50% {
      opacity: 0.4;
      transform: scale(1.15);
    }
    100% {
      opacity: 1;
      transform: scale(0.95);
    }
  }

  .console-drawer {
    border-radius: 12px;
    border: 1px solid var(--line-strong);
    background: var(--panel);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-shadow: var(--shadow-md);
  }

  .term-err-banner {
    padding: 7px 12px;
    border-radius: 7px;
    background: var(--err-soft);
    color: var(--err);
    font-size: 12px;
    border: 1px solid rgba(248, 113, 113, 0.2);
  }

  .custom-cmd-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    padding: 6px 10px;
    border-radius: 8px;
    border: 1px solid var(--line);
    background: var(--panel-subtle);
  }
  .cmd-prompt {
    font-size: 12px;
    font-weight: 700;
    color: var(--accent);
    flex: none;
    letter-spacing: 0.5px;
  }
  .cmd-input {
    flex: 1;
    min-width: 160px;
    border: none;
    background: transparent;
    color: var(--text);
    font-size: 12px;
    outline: none;
  }
  .port-override-box {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 7px;
    border-radius: 6px;
    border: 1px solid var(--line);
    background: var(--panel);
    font-size: 10.5px;
    color: var(--muted);
  }
  .port-override-input {
    width: 52px;
    border: none;
    background: transparent;
    color: var(--accent);
    font-size: 11px;
    font-weight: 600;
    outline: none;
  }
  .cmd-act-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 10px;
    border-radius: 6px;
    border: 1px solid var(--line);
    background: var(--panel);
    color: var(--text);
    font-size: 11px;
    font-weight: 500;
    flex: none;
    transition: all 0.15s ease;
  }
  .cmd-act-btn.primary {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-fg);
  }
  .cmd-act-btn:hover:not(:disabled) {
    background: var(--hover);
  }
  .cmd-act-btn.primary:hover:not(:disabled) {
    background: var(--accent-hover);
  }
  .cmd-act-btn:disabled {
    opacity: 0.45;
  }

  .session-tabs-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    border-bottom: 1px solid var(--line);
    padding-bottom: 8px;
  }
  .session-tabs {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
  }
  .sess-tab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 7px;
    border: 1px solid var(--line);
    background: var(--panel-subtle);
    color: var(--muted);
    font-size: 11px;
    max-width: 260px;
    transition: all 0.15s ease;
  }
  .sess-tab.active {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--text);
    font-weight: 600;
  }
  .sess-cmd {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sess-port-tag {
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--ok-soft);
    color: var(--ok);
    font-size: 10px;
    font-weight: 700;
  }
  .sess-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex: none;
    background: var(--muted);
  }
  .sess-dot.running {
    background: var(--ok);
    box-shadow: 0 0 6px rgba(16, 185, 129, 0.4);
  }
  .sess-dot.exited {
    background: var(--accent);
  }
  .sess-dot.failed {
    background: var(--err);
  }
  .sess-dot.stopped {
    background: var(--warn);
  }

  .clear-sess-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border: none;
    background: transparent;
    color: var(--muted);
    font-size: 11px;
    padding: 4px 7px;
    border-radius: 5px;
    transition: all 0.15s ease;
  }
  .clear-sess-btn:hover {
    background: var(--hover);
    color: var(--text);
  }

  /* Sleek Modern Terminal Viewer */
  .session-viewer {
    display: flex;
    flex-direction: column;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 10px;
    overflow: hidden;
    background: #090c14;
    box-shadow: 0 8px 30px rgba(0, 0, 0, 0.38);
    transition: all 0.2s ease;
  }
  :global([data-theme="light"]) .session-viewer {
    border: 1px solid #1e293b;
    background: #0f172a;
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.2);
  }

  .terminal-titlebar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    padding: 8px 12px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    background: rgba(255, 255, 255, 0.03);
  }
  .titlebar-left {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .window-dots {
    display: flex;
    align-items: center;
    gap: 5px;
    flex: none;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    opacity: 0.85;
  }
  .dot-close {
    background: #ef4444;
  }
  .dot-min {
    background: #f59e0b;
  }
  .dot-max {
    background: #10b981;
  }

  .session-info {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    font-size: 11px;
  }
  .status-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 600;
    flex: none;
  }
  .status-badge.running {
    background: rgba(16, 185, 129, 0.16);
    color: #34d399;
    border: 1px solid rgba(16, 185, 129, 0.3);
  }
  .status-badge.exited {
    background: rgba(56, 189, 248, 0.14);
    color: #38bdf8;
    border: 1px solid rgba(56, 189, 248, 0.25);
  }
  .status-badge.stopped {
    background: rgba(245, 158, 11, 0.16);
    color: #fbbf24;
    border: 1px solid rgba(245, 158, 11, 0.3);
  }
  .status-badge.failed {
    background: rgba(244, 63, 94, 0.16);
    color: #fb7185;
    border: 1px solid rgba(244, 63, 94, 0.3);
  }
  .pulse-indicator {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #34d399;
    animation: pulse 1.6s infinite ease-in-out;
  }
  .pid-pill {
    padding: 0 4px;
    border-radius: 3px;
    background: rgba(0, 0, 0, 0.35);
    color: #a7f3d0;
    font-size: 9.5px;
    font-weight: 700;
    margin-left: 2px;
  }
  .status-symbol {
    font-weight: 700;
  }
  .cmd-pill {
    color: #94a3b8;
    font-size: 11.5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 220px;
  }

  .titlebar-right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .url-glow-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 6px;
    border: 1px solid rgba(16, 185, 129, 0.45);
    background: rgba(16, 185, 129, 0.15);
    color: #34d399;
    font-size: 11px;
    font-weight: 600;
    box-shadow: 0 0 10px rgba(16, 185, 129, 0.15);
    transition: all 0.15s ease;
  }
  .url-glow-btn:hover {
    background: rgba(16, 185, 129, 0.28);
    border-color: #34d399;
    transform: translateY(-1px);
  }

  .tool-btn-group {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border-radius: 6px;
    border: 1px solid rgba(255, 255, 255, 0.08);
    background: rgba(255, 255, 255, 0.04);
  }
  .tool-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: #94a3b8;
    cursor: pointer;
    transition: all 0.15s ease;
  }
  .tool-btn:hover {
    background: rgba(255, 255, 255, 0.1);
    color: #f1f5f9;
  }
  .tool-btn.active {
    background: rgba(56, 189, 248, 0.2);
    color: #38bdf8;
  }

  .proc-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 9px;
    border-radius: 6px;
    font-size: 11px;
    font-weight: 600;
    transition: all 0.15s ease;
  }
  .proc-btn.stop {
    border: 1px solid rgba(244, 63, 94, 0.4);
    background: rgba(244, 63, 94, 0.15);
    color: #fb7185;
  }
  .proc-btn.stop:hover {
    background: rgba(244, 63, 94, 0.25);
    border-color: #fb7185;
  }
  .proc-btn.rerun {
    border: 1px solid rgba(56, 189, 248, 0.4);
    background: rgba(56, 189, 248, 0.15);
    color: #38bdf8;
  }
  .proc-btn.rerun:hover {
    background: rgba(56, 189, 248, 0.25);
    border-color: #38bdf8;
  }

  /* Terminal Screen */
  .terminal-screen {
    position: relative;
    height: 230px;
    overflow-y: auto;
    overflow-x: auto;
    padding: 12px 14px;
    background: #080a11;
    transition: height 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .session-viewer.expanded .terminal-screen {
    height: 480px;
  }

  .terminal-body {
    margin: 0;
    padding: 0;
    font-family: "Cascadia Code", "JetBrains Mono", "Fira Code", Consolas, monospace;
    font-size: 11.5px;
    line-height: 1.55;
    letter-spacing: 0.15px;
    color: #e2e8f0;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .terminal-screen.nowrap .terminal-body {
    white-space: pre;
    word-break: normal;
  }

  .terminal-waiting {
    display: flex;
    align-items: center;
    gap: 7px;
    color: #64748b;
    font-size: 12px;
  }
  .prompt-sym {
    color: #34d399;
    font-weight: 700;
  }
  .cursor-blink {
    display: inline-block;
    width: 7px;
    height: 14px;
    background: #38bdf8;
    animation: blink 1s step-start infinite;
  }

  @keyframes blink {
    50% {
      opacity: 0;
    }
  }

  .scroll-bottom-fab {
    position: sticky;
    float: right;
    bottom: 8px;
    right: 8px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid rgba(56, 189, 248, 0.4);
    background: rgba(15, 23, 42, 0.9);
    color: #38bdf8;
    font-size: 10.5px;
    font-weight: 600;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.5);
    backdrop-filter: blur(8px);
    cursor: pointer;
    z-index: 10;
    transition: all 0.15s ease;
  }
  .scroll-bottom-fab:hover {
    background: #1e293b;
    border-color: #38bdf8;
    transform: translateY(-1px);
  }

  .empty-console-hint {
    padding: 12px;
    text-align: center;
    font-size: 12px;
    color: var(--muted);
  }

  :global(.text-green) {
    color: #10b981 !important;
  }
</style>

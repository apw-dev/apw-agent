import { test, expect } from "@playwright/test";

// Runs against the real desktop.Server (embedded dist, CSP, token guard, approvals) served by
// `go run ./internal/desktop/e2ehelper` (see playwright.config.ts) with a deterministic backend
// built from the real Go types. Set APW_DESKTOP_URL to point at another running Desktop.

test("Desktop React UI completion gate: load -> new conversation -> review -> preview -> open diff -> execute/ready -> apply/approval -> reload keeps applied -> delete conversation", async ({
  page,
  request
}) => {
  const problems: string[] = [];
  page.on("pageerror", (err) => problems.push("pageerror: " + err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console: ${msg.text()} (${msg.location().url})`);
  });
  page.on("response", (res) => {
    if (res.status() >= 400) {
      problems.push(`HTTP ${res.status()} ${res.request().method()} ${new URL(res.url()).pathname}`);
    }
  });

  const index = await request.get("/");
  expect(index.status()).toBe(200);
  const csp = index.headers()["content-security-policy"] || "";
  expect(csp).toContain("script-src 'self'");
  expect(csp).not.toContain("'unsafe-eval'");
  expect(await index.text()).not.toContain("__APW_TOKEN__");

  await page.goto("/");
  await expect(page.getByTestId("app-shell")).toBeVisible();

  // Start a new conversation thread.
  await page.getByTestId("new-conversation-btn").click();
  await expect(page.getByTestId("session-item")).toHaveCount(1);

  // Simplified v3 sidebar: no team list, no workspace nav row, and worktrees row hidden without active jobs.
  await expect(page.getByTestId("sidebar-workspace-nav-btn")).toHaveCount(0);
  await expect(page.getByTestId("sidebar-team-list")).toHaveCount(0);
  await expect(page.getByTestId("sidebar-worktrees-row")).toHaveCount(0);

  // Header agent picker opens listbox popover and closes on Escape.
  await page.getByTestId("workspace-agent-picker").click();
  const agentPickerMenu = page.getByTestId("workspace-agent-picker-menu");
  await expect(agentPickerMenu).toBeVisible();
  await expect(agentPickerMenu.getByRole("listbox")).toBeVisible();
  await expect(agentPickerMenu.getByTestId("workspace-agent-picker-manage")).toBeVisible();
  await expect(agentPickerMenu.getByTestId("workspace-agent-picker-new")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(agentPickerMenu).toHaveCount(0);

  const selectRunMode = async (mode: "execute" | "preview" | "review" | "unverified") => {
    await page.getByTestId("workspace-more-menu").click();
    const popover = page.getByTestId("workspace-more-popover");
    await expect(popover).toBeVisible();
    await popover.getByTestId("run-mode-select").selectOption(mode);
    await page.getByTestId("workspace-more-menu").click();
    await expect(popover).toHaveCount(0);
  };

  // React UI selects task mode via the run-mode dropdown inside workspace-more-menu instead of parsing slash commands.
  await selectRunMode("review");
  await page.getByTestId("composer-input").fill("/review ตรวจสอบไฟล์ autonomy.go");
  await page.getByTestId("composer-send-btn").click();

  await expect(page.getByTestId("conversation-turn")).toHaveCount(1);
  const task1Card = page.locator('[data-testid="task-card"][data-task-id="task-1"]');
  await expect(task1Card).toContainText("Review: governor limits are reset on pause");
  await expect(task1Card.getByTestId("task-status")).toHaveText("Verified");

  // Run a preview task to produce a unified diff for internal/store/autonomy.go.
  await selectRunMode("preview");
  await page.getByTestId("composer-input").fill("/preview เตรียมแก้ limit ของ governor");
  await page.getByTestId("composer-send-btn").click();

  await expect(page.getByTestId("conversation-turn")).toHaveCount(2);
  const task2Card = page.locator('[data-testid="task-card"][data-task-id="task-2"]');
  await expect(task2Card).toContainText("Preview ready: governor keeps configured limits.");
  await expect(task2Card.getByTestId("task-status")).toHaveText("Verified");

  // Open the diff inspector from the task card's Review Diff button (close first so opening is exercised).
  await page.getByTestId("inspector-close-btn").click();
  await expect(page.getByTestId("review-panel")).toHaveCount(0);
  await task2Card.getByTestId("review-diff-btn").click();

  const diffView = page.getByTestId("diff-view");
  await expect(diffView).toBeVisible();
  await expect(diffView).toContainText("internal/store/autonomy.go");
  await expect(diffView).toContainText("defaultLimit");

  // Submit an execute task; e2ehelper keeps execute in-flight ("patching") until cancel + resume.
  await selectRunMode("execute");
  await page.getByTestId("composer-input").fill("แก้ไขและรันทดสอบ governor");
  const runResponsePromise = page.waitForResponse(
    (res) => new URL(res.url()).pathname === "/api/run" && res.request().method() === "POST"
  );
  await page.getByTestId("composer-send-btn").click();
  const runRes = await runResponsePromise;
  expect(runRes.status()).toBe(200);
  const execJob = (await runRes.json()) as { id: string };
  const execTaskId = execJob.id;

  await expect(page.getByTestId("conversation-turn")).toHaveCount(3);
  const execTaskCard = page.locator(`[data-testid="task-card"][data-task-id="${execTaskId}"]`);
  await expect(execTaskCard.getByTestId("task-status")).toHaveText(/Running\.\.\.|กำลังทำงาน\.\.\./);

  // Wait for an active poll cycle to settle before transitioning via the API so the next 900ms poll observes "ready".
  await page.waitForResponse(
    (res) => new URL(res.url()).pathname === `/v1/tasks/${execTaskId}` && res.status() === 200
  );

  // While a job is active, the compact worktrees row reflects exact friendly status counts and opens its popover.
  const worktreesRow = page.getByTestId("sidebar-worktrees-row");
  await expect(worktreesRow).toBeVisible();
  await expect(worktreesRow).toHaveText(/1 กำลังทำ · 1 พรีวิว|1 running, 1 preview/);
  await worktreesRow.click();
  const worktreesPopover = page.getByTestId("parallel-worktree-tasks");
  await expect(worktreesPopover).toBeVisible();
  await expect(worktreesPopover).toContainText(/Parallel tasks|งานขนาน/);
  await expect(worktreesPopover.getByTestId("worktree-task-item").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(worktreesPopover).toHaveCount(0);

  // React UI has no Resume button; drive cancel -> resume via same-origin fetch using the page's apw-token.
  const transitioned = await page.evaluate(async (taskId) => {
    const token = document.querySelector('meta[name="apw-token"]')?.getAttribute("content") || "";
    const headers = {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    };
    const cancelRes = await fetch(`/v1/tasks/${encodeURIComponent(taskId)}/cancel`, {
      method: "POST",
      headers,
      body: "{}"
    });
    if (!cancelRes.ok) {
      return { ok: false, step: "cancel", status: cancelRes.status, body: await cancelRes.text() };
    }
    const resumeRes = await fetch(`/v1/tasks/${encodeURIComponent(taskId)}/resume`, {
      method: "POST",
      headers,
      body: "{}"
    });
    if (!resumeRes.ok) {
      return { ok: false, step: "resume", status: resumeRes.status, body: await resumeRes.text() };
    }
    return { ok: true, job: await resumeRes.json() };
  }, execTaskId);
  expect(transitioned).toMatchObject({ ok: true });

  // Wait for polling to pick up "ready" and show Apply controls.
  const applyBtn = execTaskCard.getByTestId("apply-task-btn");
  await expect(applyBtn).toBeVisible();
  await applyBtn.click();

  // While Apply waits for approval, both Apply buttons are disabled and /api/approvals is polled.
  await expect(applyBtn).toBeDisabled();
  await expect(page.getByTestId("review-apply-btn")).toBeDisabled();

  const approvalCard = page.getByTestId("approval-card");
  await expect(approvalCard).toBeVisible();
  await expect(approvalCard).toContainText(`apply task ${execTaskId}`);

  await approvalCard.getByTestId("approve-once-btn").click();
  await expect(approvalCard).toHaveCount(0);
  await expect(execTaskCard.getByTestId("task-status")).toHaveText("Applied");
  await expect(execTaskCard).toContainText("Verified changes were applied to the workspace.");
  await expect(page.getByTestId("apply-error-banner")).toHaveCount(0);

  // Reloading keeps the persisted session turns, applied status, and diff.
  await page.reload();
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await expect(page.getByTestId("session-item")).toHaveCount(1);
  await expect(page.getByTestId("conversation-turn")).toHaveCount(3);
  await expect(
    page.locator(`[data-testid="task-card"][data-task-id="${execTaskId}"]`).getByTestId("task-status")
  ).toHaveText("Applied");
  await expect(page.getByTestId("diff-view")).toContainText("defaultLimit");
  await expect(worktreesRow).toHaveText(/1 พรีวิว|1 preview/);

  // ReviewPanel renders only in workspace section while keeping its open preference across navigation.
  await page.getByTestId("sidebar-manage-agents-btn").click();
  await expect(page.getByTestId("review-panel")).toHaveCount(0);
  await page.getByTestId("sidebar-mcp-nav-btn").click();
  await expect(page.getByTestId("review-panel")).toHaveCount(0);
  await page.getByTestId("app-title-home-btn").click();
  await expect(page.getByTestId("review-panel")).toBeVisible();

  // Selecting the unapplied preview job from the worktrees popover opens ReviewPanel without overwriting apw_inspector_open,
  // and discarding it via ReviewPanel closes ReviewPanel and clears stale Verified/Diff UI on the task card.
  await page.getByTestId("inspector-close-btn").click();
  await expect(page.getByTestId("review-panel")).toHaveCount(0);
  await worktreesRow.click();
  await expect(worktreesPopover).toBeVisible();
  await worktreesPopover.getByTestId("worktree-task-item").filter({ hasText: "เตรียมแก้ limit ของ governor" }).click();
  await expect(worktreesPopover).toHaveCount(0);
  await expect(page.getByTestId("review-panel")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("apw_inspector_open"))).toBe("false");

  const discardBtn = page.getByTestId("review-discard-btn");
  await expect(discardBtn).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  const discardResPromise = page.waitForResponse(
    (res) => new URL(res.url()).pathname === "/api/tasks/task-2/discard" && res.request().method() === "POST"
  );
  await discardBtn.click();
  expect((await discardResPromise).status()).toBe(200);
  await expect(page.getByTestId("review-panel")).toHaveCount(0);
  await expect(worktreesRow).toHaveCount(0);

  await expect(task2Card.getByTestId("task-status")).toHaveText(/ทิ้งแล้ว|Discarded/);
  await expect(task2Card.getByTestId("task-status")).toHaveAttribute("title", "cancelled");
  await expect(task2Card).not.toContainText("Verified");
  await expect(task2Card).not.toContainText("Preview ready");
  await expect(task2Card).not.toContainText("cancelled");
  await expect(task2Card.getByTestId("review-diff-btn")).toHaveCount(0);

  // Delete the conversation from the sidebar.
  const sessionItem = page.getByTestId("session-item").first();
  await sessionItem.hover();
  await sessionItem.getByTestId("delete-session-btn").click();
  await expect(page.getByTestId("session-item")).toHaveCount(0);

  expect(problems, problems.join("\n")).toEqual([]);
});

function trackPageProblems(page: import("@playwright/test").Page): string[] {
  const problems: string[] = [];
  page.on("pageerror", (err) => problems.push("pageerror: " + err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console: ${msg.text()} (${msg.location().url})`);
  });
  page.on("response", (res) => {
    if (res.status() >= 400) {
      problems.push(`HTTP ${res.status()} ${res.request().method()} ${new URL(res.url()).pathname}`);
    }
  });
  return problems;
}

async function assertOnlySelectedRow(
  sidebar: import("@playwright/test").Locator,
  row: import("@playwright/test").Locator
) {
  const activeRows = sidebar.locator(
    '[data-testid="session-item"][data-active="true"], [data-testid="mcp-thread-item"][data-active="true"]'
  );
  const ariaCurrentRows = sidebar.locator(
    '[data-testid="session-item"][aria-current="true"], [data-testid="mcp-thread-item"][aria-current="true"]'
  );
  await expect(activeRows).toHaveCount(1);
  await expect(ariaCurrentRows).toHaveCount(1);
  await expect(row).toHaveAttribute("data-active", "true");
  await expect(row).toHaveAttribute("aria-current", "true");
}

async function createPreviewSession(
  page: import("@playwright/test").Page,
  instruction: string,
  previousSessionId?: string | null
): Promise<string> {
  const sidebar = page.getByTestId("workspace-sidebar");
  const main = page.locator("main");

  await page.getByTestId("new-conversation-btn").click();
  const activeSession = sidebar.locator('[data-testid="session-item"][data-active="true"]');
  await expect(activeSession).toHaveCount(1);
  if (previousSessionId) {
    await expect(activeSession).not.toHaveAttribute("data-session-id", previousSessionId);
  }
  const sessionId = await activeSession.getAttribute("data-session-id");
  expect(sessionId).toBeTruthy();

  await page.getByTestId("workspace-more-menu").click();
  const popover = page.getByTestId("workspace-more-popover");
  await expect(popover).toBeVisible();
  await popover.getByTestId("run-mode-select").selectOption("preview");
  await page.getByTestId("workspace-more-menu").click();
  await expect(popover).toHaveCount(0);

  await page.getByTestId("composer-input").fill(instruction);
  await page.getByTestId("composer-send-btn").click();
  await expect(main).toContainText(instruction);
  await expect(main).toContainText("Preview ready: governor keeps configured limits.");
  return sessionId!;
}

async function deleteSessionById(page: import("@playwright/test").Page, sessionId: string) {
  const row = page.getByTestId("workspace-sidebar").locator(`[data-testid="session-item"][data-session-id="${sessionId}"]`);
  await row.hover();
  await row.getByTestId("delete-session-btn").click();
  await expect(row).toHaveCount(0);
}

test("Sidebar history maintains single highlight and switches view between MCP thread and sessions", async ({ page }) => {
  const problems = trackPageProblems(page);

  await page.goto("/");
  await expect(page.getByTestId("app-shell")).toBeVisible();

  const sidebar = page.getByTestId("workspace-sidebar");
  const main = page.locator("main");

  const sessionAId = await createPreviewSession(page, "/preview alpha task");
  const sessionBId = await createPreviewSession(page, "/preview beta task", sessionAId);

  const sessionARow = sidebar.locator(`[data-testid="session-item"][data-session-id="${sessionAId}"]`);
  const sessionBRow = sidebar.locator(`[data-testid="session-item"][data-session-id="${sessionBId}"]`);
  await assertOnlySelectedRow(sidebar, sessionBRow);
  await expect(main).toContainText("/preview beta task");
  await expect(main).not.toContainText("/preview alpha task");

  const mcpThreads = sidebar.getByTestId("mcp-thread-item");
  if ((await mcpThreads.count()) > 0) {
    const firstMcp = mcpThreads.first();
    await firstMcp.click();
    await assertOnlySelectedRow(sidebar, firstMcp);
    await expect(sidebar.locator('[data-testid="session-item"][data-active="true"]')).toHaveCount(0);
    await expect(page.getByTestId("mcp-chat-history-stream")).toBeVisible();
    await expect(main).not.toContainText("/preview alpha task");
    await expect(main).not.toContainText("/preview beta task");
  }

  await sessionARow.click();
  await assertOnlySelectedRow(sidebar, sessionARow);
  await expect(sidebar.locator('[data-testid="mcp-thread-item"][data-active="true"]')).toHaveCount(0);
  await expect(page.getByTestId("mcp-chat-history-stream")).toHaveCount(0);
  await expect(main).toContainText("/preview alpha task");
  await expect(main).not.toContainText("/preview beta task");

  await sessionBRow.click();
  await assertOnlySelectedRow(sidebar, sessionBRow);
  await expect(main).toContainText("/preview beta task");
  await expect(main).not.toContainText("/preview alpha task");

  await deleteSessionById(page, sessionAId);
  await deleteSessionById(page, sessionBId);
  expect(problems, problems.join("\n")).toEqual([]);
});

test("Sidebar history clears MCP view and switches sessions when MCP thread is present", async ({ page }) => {
  const problems = trackPageProblems(page);

  const seededThread = {
    id: "mcpt_e2e_1",
    agent_id: "ceo",
    agent_name: "CEO Orchestrator",
    title: "MCP e2e thread",
    started_at: "2026-12-12T09:00:00Z",
    last_at: "2026-12-12T09:05:00Z",
    call_count: 1,
  };
  await page.route(
    (url: URL) => url.pathname === "/api/mcp" || url.pathname.startsWith("/api/mcp/"),
    async (route) => {
      const reqUrl = new URL(route.request().url());
      if (reqUrl.pathname === "/api/mcp/stream") {
        await route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: "",
        });
        return;
      }
      if (reqUrl.pathname === "/api/mcp/thread") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            thread: seededThread,
            calls: [
              {
                id: "c_e2e_1",
                timestamp: "2026-12-12T09:05:00Z",
                agent_id: "ceo",
                agent_name: "CEO Orchestrator",
                thread_id: "mcpt_e2e_1",
                tool: "read_file",
                status: "done",
                success: true,
                duration_ms: 4,
                file_path: "src/e2e_mcp_target.ts",
              },
            ],
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          running: false,
          port: 0,
          configured_port: 18790,
          tunnel_running: false,
          cloudflared_installed: false,
          require_auth: false,
          token: "",
          auto_start: false,
          agents: [],
          tools: [],
          recent_calls: [],
          threads: [seededThread],
          current_threads: {},
        }),
      });
    }
  );

  await page.goto("/");
  await expect(page.getByTestId("app-shell")).toBeVisible();

  const sidebar = page.getByTestId("workspace-sidebar");
  const main = page.locator("main");

  const sessionAId = await createPreviewSession(page, "/preview alpha task");
  const sessionBId = await createPreviewSession(page, "/preview beta task", sessionAId);

  const mcpRow = sidebar.locator('[data-testid="mcp-thread-item"][data-mcp-thread-id="mcpt_e2e_1"]');
  await expect(mcpRow).toBeVisible();
  await mcpRow.click();

  await assertOnlySelectedRow(sidebar, mcpRow);
  await expect(page.getByTestId("mcp-chat-history-stream")).toBeVisible();
  await expect(main).toContainText("src/e2e_mcp_target.ts");
  await expect(main).not.toContainText("/preview alpha task");
  await expect(main).not.toContainText("/preview beta task");

  const sessionARow = sidebar.locator(`[data-testid="session-item"][data-session-id="${sessionAId}"]`);
  await sessionARow.click();
  await assertOnlySelectedRow(sidebar, sessionARow);
  await expect(mcpRow).not.toHaveAttribute("data-active", "true");
  await expect(page.getByTestId("mcp-chat-history-stream")).toHaveCount(0);
  await expect(main).not.toContainText("src/e2e_mcp_target.ts");
  await expect(main).toContainText("/preview alpha task");
  await expect(main).not.toContainText("/preview beta task");

  const sessionBRow = sidebar.locator(`[data-testid="session-item"][data-session-id="${sessionBId}"]`);
  await sessionBRow.click();
  await assertOnlySelectedRow(sidebar, sessionBRow);
  await expect(main).toContainText("/preview beta task");
  await expect(main).not.toContainText("/preview alpha task");

  await deleteSessionById(page, sessionAId);
  await deleteSessionById(page, sessionBId);
  expect(problems, problems.join("\n")).toEqual([]);
});

test("New chat after viewing an MCP thread shows no MCP turn content and live MCP banner opens thread", async ({ page }) => {
  const problems = trackPageProblems(page);

  const seededThread = {
    id: "mcpt_e2e_newchat",
    agent_id: "ceo",
    agent_name: "CEO Orchestrator",
    title: "MCP e2e seeded",
    started_at: "2026-12-13T08:00:00Z",
    last_at: "2026-12-13T08:05:00Z",
    call_count: 1,
  };
  let mcpCallRunning = false;

  await page.route(
    (url: URL) => url.pathname === "/api/mcp" || url.pathname.startsWith("/api/mcp/"),
    async (route) => {
      const reqUrl = new URL(route.request().url());
      if (reqUrl.pathname === "/api/mcp/stream") {
        await route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: "",
        });
        return;
      }
      const calls = [
        {
          id: "c_e2e_newchat_1",
          timestamp: "2026-12-13T08:05:00Z",
          agent_id: "ceo",
          agent_name: "CEO Orchestrator",
          thread_id: "mcpt_e2e_newchat",
          tool: mcpCallRunning ? "search_code" : "finish_turn",
          kind: mcpCallRunning ? "search" : "finish",
          status: mcpCallRunning ? "running" : "done",
          success: true,
          duration_ms: mcpCallRunning ? 0 : 12,
          output: mcpCallRunning ? "" : "สรุปจาก Gemini: e2e mcp turn sentinel",
          files: ["src/e2e_newchat_sentinel.ts"],
        },
      ];
      if (reqUrl.pathname === "/api/mcp/thread") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            thread: seededThread,
            calls,
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          running: false,
          port: 0,
          configured_port: 18790,
          tunnel_running: false,
          cloudflared_installed: false,
          require_auth: false,
          token: "",
          auto_start: false,
          agents: [],
          tools: [],
          recent_calls: calls,
          threads: [seededThread],
          current_threads: { ceo: "mcpt_e2e_newchat" },
        }),
      });
    }
  );

  await page.goto("/");
  await expect(page.getByTestId("app-shell")).toBeVisible();

  const sidebar = page.getByTestId("workspace-sidebar");
  const main = page.locator("main");

  const mcpRow = sidebar.locator('[data-testid="mcp-thread-item"][data-mcp-thread-id="mcpt_e2e_newchat"]');
  await expect(mcpRow).toBeVisible();
  await expect(mcpRow.getByTestId("history-row-who")).toHaveText("CEO Orchestrator");
  await expect(mcpRow.getByTestId("mcp-row-tag")).toHaveText("MCP");
  await expect(mcpRow.getByTestId("mcp-avatar-badge")).toBeVisible();

  await mcpRow.click();
  await assertOnlySelectedRow(sidebar, mcpRow);
  await expect(page.getByTestId("mcp-chat-history-stream")).toBeVisible();
  await expect(main).toContainText("e2e mcp turn sentinel");
  await expect(main).toContainText("src/e2e_newchat_sentinel.ts");

  await page.getByTestId("new-conversation-btn").click();
  const activeSession = sidebar.locator('[data-testid="session-item"][data-active="true"]');
  await assertOnlySelectedRow(sidebar, activeSession);
  const newSessionId = await activeSession.getAttribute("data-session-id");
  expect(newSessionId).toBeTruthy();

  await expect(activeSession.getByTestId("history-row-who")).toHaveText(/CEO \+ team|CEO \+ ทีม/);
  await expect(page.getByTestId("workspace-empty-state")).toBeVisible();
  await expect(page.getByTestId("mcp-chat-history-stream")).toHaveCount(0);
  await expect(page.getByTestId("mcp-grouped-turn")).toHaveCount(0);
  await expect(page.getByTestId("mcp-finish-summary")).toHaveCount(0);
  await expect(page.getByTestId("mcp-live-banner")).toHaveCount(0);
  await expect(main).not.toContainText("e2e mcp turn sentinel");
  await expect(main).not.toContainText("src/e2e_newchat_sentinel.ts");

  // When an MCP call is live while on a session, show mcp-live-banner and allow opening the MCP thread.
  mcpCallRunning = true;
  await page.reload();
  await expect(page.getByTestId("mcp-live-banner")).toBeVisible();
  await page.getByTestId("mcp-live-open-btn").click();
  await assertOnlySelectedRow(sidebar, mcpRow);
  await expect(page.getByTestId("mcp-chat-history-stream")).toBeVisible();
  await expect(page.getByTestId("mcp-live-banner")).toHaveCount(0);

  await deleteSessionById(page, newSessionId!);
  expect(problems, problems.join("\n")).toEqual([]);
});

test("Agents page chat button and new-chat menu open agent workspace and history rows show who-lines", async ({ page }) => {
  const problems = trackPageProblems(page);

  const builderAgent = {
    id: "builder",
    name: "Core Builder",
    role: "Go Engineer",
    tier: "specialist",
    avatar: "cube",
    expression: "happy",
    color: "#38BDF8",
  };
  const mcpThread = {
    id: "mcpt_e2e_who",
    agent_id: "builder",
    agent_name: "Core Builder",
    title: "MCP builder task",
    started_at: "2026-12-13T07:00:00Z",
    last_at: "2026-12-13T07:05:00Z",
    call_count: 1,
  };

  let seq = 0;
  let sessions: Array<{
    id: string;
    updated_at: string;
    turn_count: number;
    last_instruction: string;
    kind: "direct" | "group";
    agent: string;
  }> = [];

  await page.route(
    (url: URL) => url.pathname === "/api/agents",
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ agents: [builderAgent], lead_agent_id: "" }),
      });
    }
  );

  await page.route(
    (url: URL) => url.pathname === "/api/sessions" || url.pathname.startsWith("/api/sessions/"),
    async (route) => {
      const req = route.request();
      const reqUrl = new URL(req.url());
      const method = req.method().toUpperCase();

      if (reqUrl.pathname === "/api/sessions" && method === "GET") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(sessions),
        });
        return;
      }
      if (reqUrl.pathname === "/api/sessions" && method === "POST") {
        const body = (req.postDataJSON() || {}) as {
          kind?: "direct" | "group";
          agent?: string;
          reuse_empty?: boolean;
        };
        const kind = body.kind || "direct";
        const agent = kind === "group" ? "" : body.agent || "ceo";
        if (body.reuse_empty) {
          const existing = sessions.find(
            (s) => s.turn_count === 0 && s.kind === kind && (kind === "group" || s.agent === agent)
          );
          if (existing) {
            await route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({ id: existing.id }),
            });
            return;
          }
        }
        seq += 1;
        const id = `conv-e2e-agent-${seq}`;
        sessions = [
          {
            id,
            updated_at: new Date(Date.now() + seq * 1000).toISOString(),
            turn_count: 0,
            last_instruction: "",
            kind,
            agent,
          },
          ...sessions,
        ];
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ id }),
        });
        return;
      }
      if (reqUrl.pathname.endsWith("/delete")) {
        const parts = reqUrl.pathname.split("/");
        const id = decodeURIComponent(parts[3] || "");
        sessions = sessions.filter((s) => s.id !== id);
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ id, deleted: true }),
        });
        return;
      }
      const id = decodeURIComponent(reqUrl.pathname.slice("/api/sessions/".length));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ id, turns: [] }),
      });
    }
  );

  await page.route(
    (url: URL) => url.pathname === "/api/mcp" || url.pathname.startsWith("/api/mcp/"),
    async (route) => {
      const reqUrl = new URL(route.request().url());
      if (reqUrl.pathname === "/api/mcp/stream") {
        await route.fulfill({ status: 200, contentType: "text/event-stream", body: "" });
        return;
      }
      if (reqUrl.pathname === "/api/mcp/thread") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ thread: mcpThread, calls: [] }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          running: false,
          port: 0,
          configured_port: 18790,
          tunnel_running: false,
          cloudflared_installed: false,
          require_auth: false,
          token: "",
          auto_start: false,
          agents: [],
          tools: [],
          recent_calls: [],
          threads: [mcpThread],
          current_threads: { builder: "mcpt_e2e_who" },
        }),
      });
    }
  );

  await page.goto("/");
  await expect(page.getByTestId("app-shell")).toBeVisible();

  await page.getByTestId("sidebar-manage-agents-btn").click();
  await expect(page.getByTestId("agent-manager")).toBeVisible();

  const ceoChatBtn = page.locator('[data-testid="agent-chat-btn"][data-agent-id="ceo"]');
  const builderChatBtn = page.locator('[data-testid="agent-chat-btn"][data-agent-id="builder"]');
  await expect(ceoChatBtn).toBeVisible();
  await expect(builderChatBtn).toBeVisible();

  // Click Chat on non-lead agent -> lands in workspace in direct mode with Core Builder selected
  await builderChatBtn.click();
  await expect(page.getByTestId("workspace-agent-picker")).toContainText("Core Builder");
  await expect(page.locator("main")).toContainText(/Direct Mode|คุยเดี่ยว/);

  const sidebar = page.getByTestId("workspace-sidebar");
  const builderSessionRow = sidebar.locator('[data-testid="session-item"][data-active="true"]');
  await assertOnlySelectedRow(sidebar, builderSessionRow);
  await expect(builderSessionRow.getByTestId("history-row-who")).toHaveText("Core Builder");
  const builderSessionId = await builderSessionRow.getAttribute("data-session-id");
  expect(builderSessionId).toBeTruthy();

  // Use sidebar chevron menu to start a CEO + team session
  await page.getByTestId("new-chat-agent-menu-btn").click();
  const agentMenu = page.getByTestId("new-chat-agent-menu");
  await expect(agentMenu).toBeVisible();
  const options = agentMenu.getByTestId("new-chat-agent-option");
  await expect(options).toHaveCount(2);
  await expect(options.nth(0)).toHaveAttribute("data-agent-id", "ceo");
  await expect(options.nth(0)).toContainText(/CEO \+ team|CEO \+ ทีม/);
  await expect(options.nth(1)).toHaveAttribute("data-agent-id", "builder");
  await expect(options.nth(1)).toContainText("Core Builder");
  await options.nth(0).click();
  await agentMenu.getByTestId("new-chat-create-btn").click();
  await expect(agentMenu).toHaveCount(0);

  await expect(page.getByTestId("workspace-agent-picker")).toContainText("CEO Orchestrator + Agent Team");
  await expect(page.locator("main")).toContainText(/Team Mode: ON|โหมดทีม: เปิด/);

  const ceoSessionRow = sidebar.locator('[data-testid="session-item"][data-active="true"]');
  await assertOnlySelectedRow(sidebar, ceoSessionRow);
  await expect(ceoSessionRow).not.toHaveAttribute("data-session-id", builderSessionId!);

  // All history row types display their who-lines clearly
  await expect(ceoSessionRow.getByTestId("history-row-who")).toHaveText(/CEO \+ team|CEO \+ ทีม/);
  await expect(
    sidebar.locator(`[data-testid="session-item"][data-session-id="${builderSessionId}"]`).getByTestId("history-row-who")
  ).toHaveText("Core Builder");
  const whoMcpRow = sidebar.locator('[data-testid="mcp-thread-item"][data-mcp-thread-id="mcpt_e2e_who"]');
  await expect(whoMcpRow.getByTestId("history-row-who")).toHaveText("Core Builder");
  await expect(whoMcpRow.getByTestId("mcp-row-tag")).toHaveText("MCP");
  await expect(whoMcpRow.getByTestId("mcp-avatar-badge")).toBeVisible();

  expect(problems, problems.join("\n")).toEqual([]);
});

test("Rail navigates to Agents and back to Chats, and new chat dialog creates a direct chat with picked agent", async ({ page }) => {
  const problems = trackPageProblems(page);

  const designerAgent = {
    id: "designer",
    name: "UI Designer",
    role: "Design & Layout Specialist",
    tier: "specialist",
    avatar: "diamond",
    expression: "happy",
    color: "#38BDF8",
  };

  let seq = 0;
  let sessions: Array<{
    id: string;
    updated_at: string;
    turn_count: number;
    last_instruction: string;
    kind: "direct" | "group";
    agent: string;
  }> = [];

  await page.route(
    (url: URL) => url.pathname === "/api/agents",
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ agents: [designerAgent], lead_agent_id: "" }),
      });
    }
  );

  await page.route(
    (url: URL) => url.pathname === "/api/sessions" || url.pathname.startsWith("/api/sessions/"),
    async (route) => {
      const req = route.request();
      const reqUrl = new URL(req.url());
      const method = req.method().toUpperCase();

      if (reqUrl.pathname === "/api/sessions" && method === "GET") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(sessions),
        });
        return;
      }
      if (reqUrl.pathname === "/api/sessions" && method === "POST") {
        const body = (req.postDataJSON() || {}) as {
          kind?: "direct" | "group";
          agent?: string;
        };
        const kind = body.kind || "direct";
        const agent = kind === "group" ? "" : body.agent || "ceo";
        seq += 1;
        const id = `conv-e2e-dialog-${seq}`;
        sessions = [
          {
            id,
            updated_at: new Date(Date.now() + seq * 1000).toISOString(),
            turn_count: 0,
            last_instruction: "",
            kind,
            agent,
          },
          ...sessions,
        ];
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ id }),
        });
        return;
      }
      const id = decodeURIComponent(reqUrl.pathname.slice("/api/sessions/".length));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ id, turns: [] }),
      });
    }
  );

  await page.goto("/");
  await expect(page.getByTestId("app-shell")).toBeVisible();

  const navRail = page.getByTestId("nav-rail");
  await expect(navRail).toBeVisible();

  // Navigate via rail to Agents and back to Chats
  await navRail.getByTestId("sidebar-manage-agents-btn").click();
  await expect(page.getByTestId("agent-manager")).toBeVisible();
  await navRail.getByTestId("nav-rail-chats-btn").click();
  await expect(page.getByTestId("composer-input")).toBeVisible();

  // Open new chat dialog, fill name, pick non-lead agent, create, and land in direct chat
  await page.getByTestId("new-chat-agent-menu-btn").click();
  const dialog = page.getByTestId("new-chat-agent-menu");
  await expect(dialog).toBeVisible();

  await dialog.getByTestId("new-chat-name-input").fill("Design Shell Check");
  const designerOption = dialog.locator('[data-testid="new-chat-agent-option"][data-agent-id="designer"]');
  await expect(designerOption).toBeVisible();
  await designerOption.click();
  await expect(designerOption.getByRole("checkbox")).toBeChecked();

  await dialog.getByTestId("new-chat-create-btn").click();
  await expect(dialog).toHaveCount(0);

  await expect(page.getByTestId("workspace-agent-picker")).toContainText("UI Designer");
  await expect(page.locator("main")).toContainText(/Direct Mode|คุยเดี่ยว/);

  const sidebar = page.getByTestId("workspace-sidebar");
  const activeRow = sidebar.locator('[data-testid="session-item"][data-active="true"]');
  await assertOnlySelectedRow(sidebar, activeRow);
  await expect(activeRow.getByTestId("history-row-who")).toHaveText("UI Designer");
  await expect(activeRow).toContainText("Design Shell Check");

  expect(problems, problems.join("\n")).toEqual([]);
});

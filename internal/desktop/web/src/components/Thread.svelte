<script lang="ts">
  import { onMount } from "svelte";
  import { ArrowDown } from "lucide-svelte";
  import Message from "./Message.svelte";
  import TaskCard from "./TaskCard.svelte";
  import ApprovalCard from "./ApprovalCard.svelte";
  import RunConsoleDock from "./RunConsoleDock.svelte";
  import Composer from "./Composer.svelte";
  import { sessionTurns, currentSessionId, sessions, conversationProviders, loadConversationProviders, updateConversationProvider } from "../lib/stores/sessions";
  import { t } from "../lib/i18n";
  import type { TurnView, TaskJob } from "../lib/api";
  import {
    tasks,
    selectedTask,
    taskEvents,
    pendingApprovals,
    latestPlans,
    submitComposerInstruction
  } from "../lib/stores/tasks";

  let scrollEl: HTMLDivElement | undefined = $state();
  let showScrollDown = $state(false);
  let lastFeedSignature = "";
  let lastApprovalCount = 0;
  let lastTurnCount = 0;
  let lastTaskCount = 0;

  onMount(() => {
    void loadConversationProviders();
  });

  function onFeedScroll() {
    if (!scrollEl) return;
    const distanceFromBottom = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight;
    showScrollDown = distanceFromBottom > 80;
  }

  function scrollToBottom(smooth = true) {
    if (!scrollEl) return;
    scrollEl.scrollTo({
      top: scrollEl.scrollHeight,
      behavior: smooth ? "smooth" : "auto"
    });
    showScrollDown = false;
  }

  const visibleTasks = $derived.by(() => {
    const sid = $currentSessionId;
    const all = $tasks;
    const sel = $selectedTask;
    const turnTaskIds = new Set($sessionTurns.map((t) => t.task_id).filter(Boolean));
    // /v1/tasks returns newest first; reverse so base order is oldest -> newest
    const chronologicalAll = [...all].reverse();
    const bySession = sid
      ? chronologicalAll.filter((j) => j.session_id === sid || turnTaskIds.has(j.id))
      : [];
    const map = new Map<string, (typeof all)[number]>();
    for (const j of bySession) map.set(j.id, j);
    if (sel && (!sid || sel.session_id === sid || turnTaskIds.has(sel.id))) map.set(sel.id, sel);
    const list = Array.from(map.values());
    list.sort((a, b) => {
      const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
      const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
      if (ta && tb && ta !== tb) return ta - tb;
      return 0;
    });
    return list;
  });

  interface ConversationEntry {
    key: string;
    turn: TurnView;
    job?: TaskJob;
    sortTimeMs: number;
    sortOrder: number;
  }

  const conversationEntries = $derived.by((): ConversationEntry[] => {
    const allTasksById = new Map($tasks.map((j) => [j.id, j]));
    const entries: ConversationEntry[] = [];
    const seenTaskIds = new Set<string>();
    let order = 0;

    for (const turn of $sessionTurns) {
      const job = turn.task_id ? allTasksById.get(turn.task_id) : undefined;
      if (turn.task_id) {
        seenTaskIds.add(turn.task_id);
      }
      const tStr = job?.created_at || turn.timestamp || "";
      const ms = tStr ? new Date(tStr).getTime() : 0;
      entries.push({
        key: "turn-" + turn.index + "-" + (turn.task_id || turn.timestamp),
        turn,
        job,
        sortTimeMs: Number.isNaN(ms) ? 0 : ms,
        sortOrder: order++
      });
    }

    for (const job of visibleTasks) {
      if (seenTaskIds.has(job.id)) continue;
      seenTaskIds.add(job.id);
      const tStr = job.created_at || job.updated_at || "";
      const ms = tStr ? new Date(tStr).getTime() : 0;
      const syntheticTurn: TurnView = {
        index: order + 1,
        task_id: job.id,
        timestamp: tStr,
        instruction: job.instruction || job.id,
        success:
          job.status === "succeeded" ||
          job.status === "ready_to_apply" ||
          job.status === "preview_ready",
        applied: Boolean(job.report?.applied),
        summary: job.report?.summary || ""
      };
      entries.push({
        key: "task-" + job.id,
        turn: syntheticTurn,
        job,
        sortTimeMs: Number.isNaN(ms) ? 0 : ms,
        sortOrder: order++
      });
    }

    entries.sort((a, b) => {
      if (a.sortTimeMs > 0 && b.sortTimeMs > 0 && a.sortTimeMs !== b.sortTimeMs) {
        return a.sortTimeMs - b.sortTimeMs;
      }
      return a.sortOrder - b.sortOrder;
    });

    return entries;
  });

  $effect(() => {
    const evMap = $taskEvents;
    const evTotal = visibleTasks.reduce((sum, j) => sum + (evMap[j.id]?.length || 0), 0);
    const statusSig = visibleTasks.map((j) => `${j.id}:${j.status}`).join("|");
    const approvalCount = $pendingApprovals.length;
    const turnCount = $sessionTurns.length;
    const taskCount = visibleTasks.length;
    const sig = `${turnCount}|${taskCount}|${approvalCount}|${$latestPlans.length}|${evTotal}|${statusSig}`;

    const forceScroll =
      approvalCount > lastApprovalCount || turnCount > lastTurnCount || taskCount > lastTaskCount;
    lastApprovalCount = approvalCount;
    lastTurnCount = turnCount;
    lastTaskCount = taskCount;

    if (sig !== lastFeedSignature) {
      lastFeedSignature = sig;
      queueMicrotask(() => {
        if (forceScroll || !showScrollDown) {
          scrollToBottom(forceScroll);
        } else {
          onFeedScroll();
        }
      });
    }
  });
</script>

<main class="thread-view" aria-label={$t("Conversation and tasks", "บทสนทนาและงาน")}>
  {#each $sessions.filter((s) => s.id === $currentSessionId) as room (room.id)}
    {@const roomBusy = visibleTasks.some((j) => j.session_id === $currentSessionId && ["queued", "analyzing", "planning", "patching", "verifying", "applying"].includes(j.status))}
    <div class="room-strip">
      <strong>{room.kind === "direct" ? room.agent === "reflex" ? "1:1 · Reflex" : "1:1 · Architect" : $t("Agent group", "กลุ่มเอเจนต์ · APW team")}</strong>
      {#if room.kind !== "direct"}<span>Architect + Reflex + APW subagents</span>{/if}
      {#if room.kind === "direct"}
        <label class="provider-switch">
          <span>{$t("Model", "โมเดล")}</span>
          <select
            aria-label={$t("Model for this conversation", "โมเดลของบทสนทนานี้")}
            value={room.provider || ""}
            disabled={roomBusy}
            onchange={(event) => void updateConversationProvider(room.id, event.currentTarget.value)}
          >
            <option value="">{$t("Workspace default", "ค่าเริ่มต้นโปรเจกต์")}</option>
            {#each $conversationProviders as provider (provider.key)}
              <option value={provider.key}>{provider.model}</option>
            {/each}
          </select>
          <small>{roomBusy ? $t("Available after the current run", "เลือกได้หลังงานปัจจุบันเสร็จ") : $t("Next message", "ข้อความถัดไป")}</small>
        </label>
      {/if}
      {#if roomBusy}
        <span class="queue-hint">{room.kind === "group" ? $t("Steer the next agent turn from the composer", "สั่งแทรกรอบถัดไปได้จากช่องพิมพ์") : $t("New instructions queue after the current task", "คำสั่งใหม่จะต่อคิวหลังงานรอบนี้")}</span>
      {/if}
    </div>
  {/each}
  <div class="thread-scroll" id="feed" bind:this={scrollEl} onscroll={onFeedScroll}>
    <div class="col">
      {#if $sessionTurns.length === 0 && visibleTasks.length === 0 && $latestPlans.length === 0}
        <div class="empty-state">
          <img src="/bee-icon.png" alt="APW Agents" class="empty-bee-logo" />
          <h2>APW Desktop</h2>
          <p>
            {$t(
              "Review, edit, or build new features in an Isolated Git Worktree with automated verification.",
              "สั่งงานตรวจสอบ แก้ไข หรือสร้างฟีเจอร์ใหม่ใน Isolated Git Worktree พร้อมตรวจสอบอัตโนมัติ"
            )}
          </p>
          <div class="quick-row">
            <button
              type="button"
              class="q-chip"
              onclick={() =>
                submitComposerInstruction(
                  $t("Review project architecture and summarize key files", "ตรวจสอบโครงสร้างโค้ดและสรุปจุดสำคัญ"),
                  "review"
                )}
            >
              {$t("Review Project Code", "รีวิวโค้ดในโปรเจกต์")}
            </button>
            <button
              type="button"
              class="q-chip"
              onclick={() =>
                submitComposerInstruction(
                  $t("Prepare changes in Preview mode", "เตรียมการเปลี่ยนแปลงในโหมด Preview"),
                  "preview"
                )}
            >
              {$t("Create Preview Diff", "ทดลองสร้าง Preview Diff")}
            </button>
          </div>
        </div>
      {/if}

      {#each conversationEntries as entry (entry.key)}
        <div class="conv-pair">
          <Message turn={entry.turn} />
          {#if entry.job}
            {#if $sessions.some((room) => room.id === $currentSessionId && room.kind === "group")}
              {@const agentMessages = ($taskEvents[entry.job.id] || []).filter((event) => event.stage === "agent_message" && event.message.trim())}
              {#if agentMessages.length > 0}
                <div class="agent-message-list" data-testid="agent-message-list">
                  {#each agentMessages as message (message.seq)}
                    <article class="agent-message">
                      <div class="agent-message-author">{message.data?.actor || $t("APW agent", "เอเจนต์ APW")}</div>
                      <div class="agent-message-text selectable">{message.message}</div>
                    </article>
                  {/each}
                </div>
              {/if}
            {/if}
            <TaskCard job={entry.job} events={$taskEvents[entry.job.id] || []} />
          {/if}
        </div>
      {/each}

      {#each $latestPlans as item (item.id)}
        <div class="plan-card" data-testid="plan-card">
          <div class="plan-hdr">ExecutionPlan · {item.plan.plan_id}</div>
          <div class="plan-obj selectable">{item.plan.objective}</div>
          {#if item.plan.subtasks?.length}
            <ul class="plan-list selectable">
              {#each item.plan.subtasks as st (st.id)}
                <li><b class="mono">[{st.action}]</b> {st.target_file || st.id}: {st.description}</li>
              {/each}
            </ul>
          {/if}
        </div>
      {/each}

      {#each $pendingApprovals as req (req.id)}
        <ApprovalCard request={req} />
      {/each}
    </div>
  </div>

  {#if showScrollDown}
    <div class="scroll-down-anchor">
      <button
        type="button"
        class="scroll-down-btn"
        onclick={() => scrollToBottom(true)}
        aria-label={$t("Scroll to bottom", "เลื่อนลงล่างสุด")}
        title={$t("Scroll to bottom", "เลื่อนลงล่างสุด")}
        data-testid="scroll-down-btn"
      >
        <ArrowDown size={16} />
      </button>
    </div>
  {/if}

  <RunConsoleDock />

  <Composer />
</main>

<style>
  .thread-view {
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
    height: 100%;
    background: var(--bg);
  }
  .room-strip {
    flex: 0 0 auto;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 8px 20px;
    border-bottom: 1px solid var(--line);
    color: var(--muted);
    font-size: 11px;
  }
  .room-strip strong { color: var(--text); font-weight: 600; }
  .queue-hint { color: var(--accent, #d8a34d); }
  .provider-switch {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--muted);
    font-size: 11px;
  }
  .provider-switch select {
    max-width: 190px;
    min-height: 30px;
    padding: 4px 7px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--panel);
    color: var(--text);
    font: inherit;
  }
  .provider-switch small { color: var(--faint); }
  .thread-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 20px 0;
  }
  .scroll-down-anchor {
    display: flex;
    justify-content: center;
    height: 0;
    overflow: visible;
    position: relative;
    z-index: 20;
  }
  .scroll-down-btn {
    position: absolute;
    bottom: 8px;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    border: 1px solid var(--line-strong);
    background: var(--panel);
    color: var(--text);
    box-shadow: var(--shadow-sm);
    display: grid;
    place-items: center;
    transition: transform 0.15s ease, background 0.15s ease;
  }
  .scroll-down-btn:hover {
    background: var(--hover);
    transform: translateY(-1px);
  }
  .col {
    max-width: 760px;
    margin: 0 auto;
    padding: 0 20px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  .conv-pair {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .agent-message-list {
    display: flex;
    flex-direction: column;
    gap: 7px;
    max-width: 680px;
    margin-left: 42px;
  }
  .agent-message {
    padding: 9px 11px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--panel-subtle);
  }
  .agent-message-author {
    margin-bottom: 4px;
    color: var(--accent);
    font-size: 11px;
    font-weight: 650;
  }
  .agent-message-text {
    color: var(--text);
    font-size: 12px;
    line-height: 1.5;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .empty-state {
    margin: 48px auto 16px;
    text-align: center;
    max-width: 460px;
    color: var(--muted);
  }
  .empty-bee-logo {
    width: 68px;
    height: 68px;
    object-fit: contain;
    margin: 0 auto 10px;
    display: block;
  }
  .empty-state h2 {
    margin: 0 0 6px;
    font-size: 17px;
    color: var(--text);
  }
  .empty-state p {
    margin: 0 0 14px;
    font-size: 13px;
  }
  .quick-row {
    display: flex;
    justify-content: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .q-chip {
    padding: 6px 12px;
    border-radius: 999px;
    border: 1px solid var(--line);
    background: var(--panel);
    color: var(--text);
    font-size: 12px;
  }
  .q-chip:hover {
    background: var(--hover);
  }
  .plan-card {
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--panel);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .plan-hdr {
    font-weight: 600;
    font-size: 12px;
    color: var(--accent);
  }
  .plan-obj {
    font-size: 13px;
  }
  .plan-list {
    margin: 4px 0 0;
    padding-left: 18px;
    font-size: 12px;
    color: var(--muted);
  }
</style>

import * as React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  UserPlus,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import { cn } from '../framework/primitives';
import type { AgentProfile, MCPCallLog, TaskEvent, TaskJob } from '../lib/api';
import type { AgentAvatarConfig, AvatarExpression, LangMode } from '../types/workspace';
import { AgentAvatar, profileToAvatarConfig } from './AgentAvatar';
import {
  AcousticSpark,
  AgentHarmonyRing,
  AgentSonarArc,
  AgentWhistleRibbon,
  ArrivalHalo,
  DolphinAcousticSynth,
  drawPodMeshAndTracks,
  type AcousticEffectKind,
  type AcousticLink,
  type AcousticOverride,
  type Point2D,
} from './dolphinAcousticEngine';

interface PodSlotDef {
  slotId: string;
  agent: AgentProfile;
  x: number;
  y: number;
  hue: number;
  pitch: number;
  theme: 'blue' | 'violet' | 'harmony' | 'coral' | 'amber';
  waveColorHex: string;
}

interface LivePodTurn {
  id: string;
  speakerSlotId: string;
  targetSlotIds: string[];
  links: AcousticLink[];
  pattern: string;
  action: string;
  latency: string;
  time: string;
  effect: AcousticEffectKind;
  message: string;
  isHired?: boolean;
}

const DEFAULT_POD_COORDS: Record<number, Array<{ x: number; y: number }>> = {
  2: [{ x: 24, y: 54 }, { x: 76, y: 54 }],
  3: [{ x: 50, y: 24 }, { x: 20, y: 74 }, { x: 80, y: 74 }],
  4: [{ x: 18, y: 28 }, { x: 82, y: 28 }, { x: 22, y: 78 }, { x: 78, y: 78 }],
  5: [{ x: 50, y: 20 }, { x: 15, y: 46 }, { x: 85, y: 46 }, { x: 27, y: 82 }, { x: 73, y: 82 }],
};

const PALETTE_META: Array<{ hue: number; pitch: number; theme: PodSlotDef['theme']; color: string }> = [
  { hue: 198, pitch: 0.96, theme: 'blue', color: '#5EB2F7' },
  { hue: 278, pitch: 1.18, theme: 'violet', color: '#A855F7' },
  { hue: 348, pitch: 1.08, theme: 'coral', color: '#FB7185' },
  { hue: 162, pitch: 0.88, theme: 'harmony', color: '#34D399' },
  { hue: 40, pitch: 1.26, theme: 'amber', color: '#FBBF24' },
];

const CARD_THEMES: Record<PodSlotDef['theme'], string> = {
  blue: 'border-sky-400/30 bg-[#101827]/92 shadow-[0_14px_40px_rgba(14,165,233,0.16)]',
  violet: 'border-purple-400/30 bg-[#171226]/92 shadow-[0_14px_40px_rgba(168,85,247,0.16)]',
  harmony: 'border-emerald-400/30 bg-[#0f1f1c]/92 shadow-[0_14px_40px_rgba(52,211,153,0.16)]',
  coral: 'border-rose-400/30 bg-[#221218]/92 shadow-[0_14px_40px_rgba(244,63,94,0.16)]',
  amber: 'border-amber-400/30 bg-[#221a10]/92 shadow-[0_14px_40px_rgba(245,158,11,0.16)]',
};

function hexToHue(hex: string, fallbackHue: number): number {
  const clean = (hex || '').replace('#', '').trim();
  if (clean.length !== 6 && clean.length !== 3) return fallbackHue;
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return fallbackHue;
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return fallbackHue;
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return Math.round(((h * 60) + 360) % 360);
}

function VoiceWaveform({ active, color }: { active: boolean; color: string }) {
  const heights = ['h-2.5', 'h-4', 'h-3', 'h-2'];
  const delays = ['', 'dolphin-wave-bar-1', 'dolphin-wave-bar-2', 'dolphin-wave-bar-3'];
  return (
    <span className="inline-flex h-4 items-center gap-[2.5px]" aria-hidden="true">
      {heights.map((hClass, idx) => (
        <span
          key={idx}
          style={{ backgroundColor: color, transform: active ? undefined : 'scaleY(0.4)' }}
          className={cn('w-[2px] rounded-full transition-transform duration-200', hClass, active && 'dolphin-wave-bar', active && delays[idx])}
        />
      ))}
    </span>
  );
}

export function VisualAgentConversationView({
  lang,
  job,
  events,
  mcpCalls = [],
  agents,
  hiredAgents,
  leadAgent,
  onSendPrompt,
  onSaveEphemeralAgent,
}: {
  lang: LangMode;
  job: TaskJob | null;
  events: TaskEvent[];
  mcpCalls?: MCPCallLog[];
  agents: AgentProfile[];
  hiredAgents: AgentProfile[];
  leadAgent: AgentProfile;
  onSendPrompt: (text: string) => Promise<void>;
  onSaveEphemeralAgent: (ag: AgentProfile) => Promise<void>;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);

  const [scenario, setScenario] = React.useState<'live' | 'demo'>('live');
  const [fxOverride, setFxOverride] = React.useState<AcousticOverride>('auto');
  const [turnIndex, setTurnIndex] = React.useState(0);
  const [isAutoPlay, setIsAutoPlay] = React.useState(true);
  const [speed, setSpeed] = React.useState<1 | 1.5>(1);
  const [soundEnabled, setSoundEnabled] = React.useState(false);
  const [customInput, setCustomInput] = React.useState('');

  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const arenaRef = React.useRef<HTMLDivElement | null>(null);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const cachedCentersRef = React.useRef<Record<string, Point2D>>({});
  const synthRef = React.useRef<DolphinAcousticSynth | null>(null);

  const whistleRibbonsRef = React.useRef<AgentWhistleRibbon[]>([]);
  const sonarArcsRef = React.useRef<AgentSonarArc[]>([]);
  const harmonyRingsRef = React.useRef<AgentHarmonyRing[]>([]);
  const arrivalHalosRef = React.useRef<ArrivalHalo[]>([]);
  const sparksRef = React.useRef<AcousticSpark[]>([]);
  const trackOrbRef = React.useRef<number>(0);
  const pendingTimeoutsRef = React.useRef<number[]>([]);
  const currentTurnRef = React.useRef<LivePodTurn | null>(null);
  const lastLiveKeyRef = React.useRef<string>('');

  // Build active Pod roster: Lead CEO + permanent team + ephemeral auto-hired agents (capped 2..5 slots)
  const podRoster = React.useMemo<PodSlotDef[]>(() => {
    const merged: AgentProfile[] = [leadAgent];
    const seen = new Set<string>([leadAgent.id]);
    for (const ag of [...agents, ...hiredAgents]) {
      if (!seen.has(ag.id)) {
        seen.add(ag.id);
        merged.push(ag);
      }
    }
    if (merged.length < 2) {
      merged.push(
        { id: 'worker-research', name: 'Repo Investigator', role: 'Code & Trace Search', avatar: 'diamond', expression: 'sparkle', color: '#A855F7' },
        { id: 'worker-verifier', name: 'Test Verifier', role: 'Build & QA Gate', avatar: 'cube', expression: 'happy', color: '#34D399' }
      );
    }
    const visible = merged.slice(0, 5);
    const coords = DEFAULT_POD_COORDS[visible.length] || DEFAULT_POD_COORDS[5];
    return visible.map((ag, idx) => {
      const meta = PALETTE_META[idx % PALETTE_META.length];
      const av = profileToAvatarConfig(ag);
      return {
        slotId: ag.id,
        agent: ag,
        x: coords[idx].x,
        y: coords[idx].y,
        hue: hexToHue(av.color, meta.hue),
        pitch: meta.pitch,
        theme: meta.theme,
        waveColorHex: av.color || meta.color,
      };
    });
  }, [leadAgent, agents, hiredAgents]);

  const slotMap = React.useMemo(() => {
    const map: Record<string, PodSlotDef> = {};
    for (const s of podRoster) map[s.slotId] = s;
    return map;
  }, [podRoster]);

  // Convert live TaskEvents AND live MCP calls into interactive animated PodTurns!
  const turns = React.useMemo<LivePodTurn[]>(() => {
    const leadSlotId = podRoster[0]?.slotId || 'ceo';
    const otherIds = podRoster.slice(1).map((s) => s.slotId);

    if (scenario === 'live') {
      const liveTurns: LivePodTurn[] = [];

      if (events.length > 0) {
        const interesting = events.filter((ev) =>
          [
            'orchestrator_focus',
            'orchestrator_action',
            'agent_hired',
            'agent_consult_start',
            'agent_message',
            'worker_start',
            'worker_done',
            'verifying',
            'verified',
            'done',
          ].includes(ev.stage)
        );
        const source = interesting.length > 0 ? interesting : events.slice(-8);
        for (let idx = 0; idx < source.length; idx++) {
          const ev = source[idx];
          const actorName = (ev.data?.actor || '').toLowerCase();
          const evAgentId = ev.data?.agent_id || '';
          const matched =
            podRoster.find((s) => evAgentId && s.slotId === evAgentId) ||
            podRoster.find((s) => actorName && s.agent.name.toLowerCase() === actorName) ||
            podRoster[0];
          const speakerId = matched?.slotId || leadSlotId;
          const targets = speakerId === leadSlotId ? otherIds.slice(0, 1) : [leadSlotId];
          const links = targets.map((to) => ({ from: speakerId, to }));
          const effect: AcousticEffectKind =
            ev.stage === 'verified' || ev.stage === 'done'
              ? 'harmony'
              : ev.stage === 'verifying' || ev.stage === 'worker_start' || ev.stage === 'orchestrator_action'
                ? 'sonar'
                : 'whistle';
          liveTurns.push({
            id: `ev-${ev.seq}-${idx}`,
            speakerSlotId: speakerId,
            targetSlotIds: targets,
            links,
            pattern: ev.stage === 'verified' || ev.stage === 'done' ? 'consensus' : `1 → ${Math.max(1, targets.length)}`,
            action: ev.stage,
            latency: `${ev.data?.trace?.duration_ms ? `${Math.round(ev.data.trace.duration_ms)}ms` : 'live'}`,
            time: ev.timestamp ? new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '',
            effect,
            message: ev.message || ev.data?.focus || ev.stage,
            isHired: ev.stage === 'agent_hired',
          });
        }
      }

      if (mcpCalls.length > 0) {
        const chronological = [...mcpCalls].reverse().slice(-24);
        for (const call of chronological) {
          const matched =
            podRoster.find((s) => call.agent_id && s.slotId.toLowerCase() === call.agent_id.toLowerCase()) ||
            podRoster.find((s) => call.agent_name && s.agent.name.toLowerCase() === call.agent_name.toLowerCase()) ||
            podRoster[0];
          const speakerId = matched?.slotId || leadSlotId;
          const isBroadcast = call.tool === 'list_team_agents' || call.tool === 'workspace_info';
          const targets = isBroadcast
            ? otherIds
            : speakerId === leadSlotId
              ? otherIds.slice(0, 1)
              : [leadSlotId];
          const links = targets.map((to) => ({ from: speakerId, to }));
          const effect: AcousticEffectKind =
            call.tool === 'write_file' || call.tool === 'patch_file'
              ? 'harmony'
              : call.tool === 'read_file' || call.tool === 'search_code' || call.tool === 'list_files'
                ? 'sonar'
                : 'whistle';
          const delta =
            (call.lines_added || 0) > 0 || (call.lines_removed || 0) > 0
              ? ` (+${call.lines_added || 0} -${call.lines_removed || 0})`
              : '';
          liveTurns.push({
            id: `mcp-${call.id}`,
            speakerSlotId: speakerId,
            targetSlotIds: targets,
            links,
            pattern: isBroadcast ? `1 → ${targets.length}` : 'mcp',
            action: `mcp:${call.tool}`,
            latency: `${call.duration_ms}ms`,
            time: call.timestamp ? new Date(call.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '',
            effect,
            message: `${call.prompt_text || call.summary || call.tool}${delta}`,
          });
        }
      }

      if (liveTurns.length > 0) {
        return liveTurns.slice(-24);
      }
    }

    // Demo / idle Pod visualization showing CEO + Team auto-hire & verify loop
    const s0 = podRoster[0]?.slotId || 'ceo';
    const s1 = podRoster[1]?.slotId || s0;
    const s2 = podRoster[2]?.slotId || s1;
    return [
      {
        id: 'demo-1',
        speakerSlotId: s0,
        targetSlotIds: [s1],
        links: [{ from: s0, to: s1 }],
        pattern: '1 → 1',
        action: 'orchestrator_focus',
        latency: '140ms',
        time: 'Now',
        effect: 'whistle',
        message: `${podRoster[0]?.agent.name || 'CEO'} วิเคราะห์คำสั่งงานและตรวจดูว่าต้องจ้างผู้เชี่ยวชาญเฉพาะทางเพิ่มหรือไม่`,
      },
      {
        id: 'demo-2',
        speakerSlotId: s1,
        targetSlotIds: [s0],
        links: [{ from: s1, to: s0 }],
        pattern: 'consult',
        action: 'consult_agent',
        latency: '310ms',
        time: 'Now',
        effect: 'sonar',
        message: `สแกนไฟล์และ symbol ใน repository เพื่อส่งพิกัดแก้ไขให้ทีมอย่างแม่นยำ`,
      },
      {
        id: 'demo-3',
        speakerSlotId: s2,
        targetSlotIds: otherIds.filter((id) => id !== s2),
        links: [s0, s1].filter((t) => t !== s2).map((to) => ({ from: s2, to })),
        pattern: 'verify_consensus',
        action: 'verify_and_finish',
        latency: '220ms',
        time: 'Now',
        effect: 'harmony',
        message: `ทดสอบ Build / Test ใน Git worktree ผ่านครบทุกด่าน พร้อมให้ตรวจสอบ Diff และ Apply ได้เลย`,
      },
    ];
  }, [scenario, events, mcpCalls, podRoster]);

  // Jump to the latest turn only when a genuinely new live event or MCP call arrives.
  React.useEffect(() => {
    if (scenario !== 'live' || !isAutoPlay || turns.length === 0) return;
    const latestId = turns[turns.length - 1]?.id || '';
    if (latestId && latestId !== lastLiveKeyRef.current) {
      lastLiveKeyRef.current = latestId;
      setTurnIndex(turns.length - 1);
    }
  }, [turns, scenario, isAutoPlay]);

  const safeTurnIndex = Math.min(turnIndex, Math.max(0, turns.length - 1));
  const currentTurn = turns[safeTurnIndex] ?? turns[0];
  currentTurnRef.current = currentTurn ?? null;

  const getActiveEffect = React.useCallback(
    (turn: LivePodTurn): AcousticEffectKind => (fxOverride === 'auto' ? turn.effect : fxOverride),
    [fxOverride]
  );

  const scheduleBurst = React.useCallback((fn: () => void, delayMs: number) => {
    const id = window.setTimeout(() => {
      pendingTimeoutsRef.current = pendingTimeoutsRef.current.filter((t) => t !== id);
      if (!document.hidden) fn();
    }, delayMs);
    pendingTimeoutsRef.current.push(id);
  }, []);

  const updateCenters = React.useCallback(() => {
    const stageEl = stageRef.current;
    const arenaEl = arenaRef.current;
    if (!stageEl || !arenaEl) return;
    const sRect = stageEl.getBoundingClientRect();
    const aRect = arenaEl.getBoundingClientRect();
    const ox = aRect.left - sRect.left;
    const oy = aRect.top - sRect.top;
    const map: Record<string, Point2D> = {};
    for (const slot of podRoster) {
      map[slot.slotId] = {
        x: ox + (slot.x / 100) * aRect.width,
        y: oy + (slot.y / 100) * aRect.height - 16,
      };
    }
    cachedCentersRef.current = map;
  }, [podRoster]);

  const emitTurnFX = React.useCallback(
    (turn: LivePodTurn, playAudio: boolean) => {
      if (document.hidden) return;
      const centers = cachedCentersRef.current;
      const fx = getActiveEffect(turn);
      const speakerSlot = slotMap[turn.speakerSlotId] ?? podRoster[0];
      const synth = synthRef.current;
      const hue = speakerSlot?.hue ?? 198;

      if (fx === 'harmony') {
        podRoster.forEach((slot, idx) => {
          const pt = centers[slot.slotId];
          if (!pt) return;
          scheduleBurst(() => harmonyRingsRef.current.push(new AgentHarmonyRing(pt.x, pt.y, slot.hue)), idx * 110);
        });
        turn.links.forEach((link, idx) => {
          const s = centers[link.from];
          const e = centers[link.to];
          if (!s || !e) return;
          scheduleBurst(() => whistleRibbonsRef.current.push(new AgentWhistleRibbon(s, e, hue, idx % 2 === 0 ? 1 : -1)), idx * 90);
        });
        if (playAudio) synth?.playHarmony();
        return;
      }
      if (fx === 'whistle') {
        turn.links.forEach((link, idx) => {
          const s = centers[link.from];
          const e = centers[link.to];
          if (!s || !e) return;
          scheduleBurst(() => whistleRibbonsRef.current.push(new AgentWhistleRibbon(s, e, hue, idx % 2 === 0 ? 1 : -1)), idx * 100);
        });
        if (playAudio) synth?.playWhistle(speakerSlot?.pitch ?? 1.0);
        return;
      }
      turn.links.forEach((link, linkIdx) => {
        const s = centers[link.from];
        const e = centers[link.to];
        if (!s || !e) return;
        for (let i = 0; i < 3; i++) {
          scheduleBurst(() => sonarArcsRef.current.push(new AgentSonarArc(s, e, hue, false)), linkIdx * 85 + i * 130);
        }
      });
      if (playAudio) synth?.playSonar(speakerSlot?.pitch ?? 1.0);
    },
    [getActiveEffect, podRoster, scheduleBurst, slotMap]
  );

  const fireWaveFrom = (slotId: string) => {
    const targets = podRoster.filter((s) => s.slotId !== slotId).map((s) => s.slotId);
    if (!targets.length) return;
    emitTurnFX(
      {
        id: `ping-${Date.now()}`,
        speakerSlotId: slotId,
        targetSlotIds: targets,
        links: targets.map((to) => ({ from: slotId, to })),
        pattern: 'ping',
        action: 'ping',
        latency: 'now',
        time: '',
        effect: fxOverride === 'auto' ? 'whistle' : fxOverride,
        message: '',
      },
      true
    );
  };

  React.useEffect(() => {
    const synth = new DolphinAcousticSynth();
    synthRef.current = synth;
    return () => {
      for (const id of pendingTimeoutsRef.current) window.clearTimeout(id);
      synth.dispose();
    };
  }, []);

  React.useEffect(() => {
    const stageEl = stageRef.current;
    const canvasEl = canvasRef.current;
    if (!stageEl || !canvasEl) return;
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;

    let canvasW = 0;
    let canvasH = 0;
    let rafId = 0;
    let lastTime = performance.now();

    const resize = () => {
      const r = stageEl.getBoundingClientRect();
      canvasW = r.width;
      canvasH = r.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvasEl.width = Math.floor(canvasW * dpr);
      canvasEl.height = Math.floor(canvasH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      updateCenters();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(stageEl);

    const hueMap: Record<string, number> = {};
    for (const s of podRoster) hueMap[s.slotId] = s.hue;

    const frame = (now: number) => {
      const dt = Math.min(2.2, Math.max(0.4, (now - lastTime) / 16.667));
      lastTime = now;
      ctx.clearRect(0, 0, canvasW, canvasH);
      const activeTurn = currentTurnRef.current;
      trackOrbRef.current = (trackOrbRef.current + 0.012 * dt) % 1;
      drawPodMeshAndTracks(ctx, cachedCentersRef.current, activeTurn?.links || [], activeTurn?.effect === 'harmony', hueMap, trackOrbRef.current);

      whistleRibbonsRef.current = whistleRibbonsRef.current.filter((r) => {
        const alive = r.update(sparksRef.current, arrivalHalosRef.current, dt);
        r.draw(ctx);
        return alive;
      });
      sonarArcsRef.current = sonarArcsRef.current.filter((a) => {
        const alive = a.update(sonarArcsRef.current, arrivalHalosRef.current, dt);
        a.draw(ctx);
        return alive;
      });
      harmonyRingsRef.current = harmonyRingsRef.current.filter((h) => {
        const alive = h.update(dt);
        h.draw(ctx);
        return alive;
      });
      arrivalHalosRef.current = arrivalHalosRef.current.filter((h) => {
        const alive = h.update(dt);
        h.draw(ctx);
        return alive;
      });
      sparksRef.current = sparksRef.current.filter((s) => {
        const alive = s.update(dt);
        s.draw(ctx);
        return alive;
      });

      rafId = window.requestAnimationFrame(frame);
    };
    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [podRoster, updateCenters]);

  React.useEffect(() => {
    if (!currentTurn) return;
    emitTurnFX(currentTurn, true);
  }, [currentTurn?.id]);

  React.useEffect(() => {
    if (!isAutoPlay || turns.length === 0) return;
    const ms = speed === 1.5 ? 2500 : 3800;
    const id = window.setInterval(() => {
      if (scenario === 'demo') {
        if (turns.length > 1) {
          setTurnIndex((i) => (i + 1) % turns.length);
        }
        return;
      }
      // In live mode, advance forward to the latest event and NEVER wrap back to Event 1!
      setTurnIndex((i) => {
        const last = turns.length - 1;
        if (i < last) return i + 1;
        // If already on the latest live event and MCP/job is active, emit a gentle heartbeat wave.
        const latestCall = mcpCalls[0];
        const latestTs = latestCall?.timestamp ? Date.parse(latestCall.timestamp) : 0;
        const isFreshMcp = Boolean(latestCall && (latestCall.status === 'running' || (latestTs > 0 && Date.now() - latestTs < 15_000)));
        const isJobActive = Boolean(job && ['queued', 'analyzing', 'planning', 'patching', 'verifying', 'applying'].includes(job.status));
        if ((isFreshMcp || isJobActive) && currentTurnRef.current) {
          emitTurnFX(currentTurnRef.current, false);
        }
        return last;
      });
    }, ms);
    return () => window.clearInterval(id);
  }, [isAutoPlay, speed, turns.length, scenario, mcpCalls, job, emitTurnFX]);

  const speakerSlot = currentTurn ? (slotMap[currentTurn.speakerSlotId] ?? podRoster[0]) : podRoster[0];
  const waveColor = speakerSlot?.waveColorHex || '#38bdf8';

  const handleSubmitSteer = async (e: React.FormEvent) => {
    e.preventDefault();
    const txt = customInput.trim();
    if (!txt) return;
    setCustomInput('');
    await onSendPrompt(txt);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-zinc-50/70 dark:bg-[#0b0b0e]">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/90 bg-white px-3 py-2 sm:px-4 dark:border-zinc-800/90 dark:bg-[#0d0d10]">
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-900">
            {(['live', 'demo'] as const).map((modeId) => (
              <button
                key={modeId}
                type="button"
                onClick={() => setScenario(modeId)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-[11px] font-medium',
                  scenario === modeId ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-white' : 'text-zinc-500'
                )}
              >
                {modeId === 'live' ? tr('Live Team Events', 'การทำงานจริงของทีม') : tr('Pod Simulation', 'ตัวอย่างจำลอง')}
              </button>
            ))}
          </div>
          <span className="font-mono text-xs tabular-nums text-zinc-500">
            {podRoster.length} {tr('Agents Active', 'ตัวในสนาม')}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-900">
            {(['auto', 'whistle', 'sonar', 'harmony'] as const).map((fx) => (
              <button
                key={fx}
                type="button"
                onClick={() => setFxOverride(fx)}
                className={cn(
                  'rounded-md px-2 py-1 text-[11px] font-medium',
                  fxOverride === fx ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-sky-300' : 'text-zinc-500'
                )}
              >
                {fx === 'auto' ? 'Auto FX' : fx === 'whistle' ? 'Whistle' : fx === 'sonar' ? 'Sonar' : 'Harmony'}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center rounded-lg border border-zinc-200 bg-white p-0.5 dark:border-zinc-800 dark:bg-zinc-900">
            <button type="button" onClick={() => setTurnIndex((i) => (i - 1 + turns.length) % turns.length)} className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800">
              <ChevronLeft className="size-3.5" />
            </button>
            <button type="button" onClick={() => setIsAutoPlay((p) => !p)} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-sky-400">
              {isAutoPlay ? <Pause className="size-3" /> : <Play className="size-3" />}
              <span>{isAutoPlay ? 'Auto' : 'Paused'}</span>
            </button>
            <button type="button" onClick={() => setTurnIndex((i) => (i + 1) % turns.length)} className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800">
              <ChevronRight className="size-3.5" />
            </button>
          </div>

          <button type="button" onClick={() => { setTurnIndex(0); if (currentTurn) emitTurnFX(currentTurn, true); }} className="grid size-7 place-items-center rounded-lg border border-zinc-200 bg-white text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900">
            <RotateCcw className="size-3.5" />
          </button>
          <button type="button" onClick={() => setSpeed((s) => (s === 1 ? 1.5 : 1))} className="h-7 rounded-lg border border-zinc-200 bg-white px-2 font-mono text-[11px] tabular-nums dark:border-zinc-800 dark:bg-zinc-900">
            {speed}x
          </button>
          <button
            type="button"
            onClick={() => setSoundEnabled(synthRef.current?.toggle() ?? false)}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium',
              soundEnabled ? 'border-sky-400/50 bg-sky-500/15 text-sky-300' : 'border-zinc-200 bg-white text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900'
            )}
          >
            {soundEnabled ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
            <span>{soundEnabled ? 'Sound On' : 'Acoustic'}</span>
          </button>
        </div>
      </div>

      {/* Main Pod Stage */}
      <div className="mx-auto flex w-full max-w-[1040px] flex-1 flex-col gap-4 px-4 py-5">
        <section
          ref={stageRef}
          className="dolphin-agent-stage relative flex min-h-[500px] w-full flex-col justify-between overflow-hidden rounded-[24px] px-5 py-5"
        >
          <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 z-10 h-full w-full" />

          <header className="relative z-20 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <VoiceWaveform active={isAutoPlay} color={waveColor} />
              <h2 className="text-sm font-medium text-slate-100">Visual Agent Collaboration Pod</h2>
              <span className="font-mono text-xs tabular-nums text-sky-300">{podRoster.length} Agents</span>
              <span className="font-mono text-xs tabular-nums text-slate-400">Event {safeTurnIndex + 1}/{turns.length}</span>
            </div>
            {currentTurn && (
              <div className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#11141c]/90 px-3 py-1 font-mono text-[11px] tabular-nums text-slate-300">
                <Wrench className="size-3.5 text-slate-400" />
                <span>{currentTurn.action}</span>
                <span>·</span>
                <span className="text-slate-400">{currentTurn.latency}</span>
              </div>
            )}
          </header>

          <div className="relative z-20 mt-4 mb-3 flex justify-center">
            <AnimatePresence mode="wait">
              {currentTurn && (
                <motion.div
                  key={currentTurn.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.22 }}
                  className={cn('w-full max-w-[660px] rounded-2xl border px-4 py-3.5', CARD_THEMES[speakerSlot?.theme || 'blue'])}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <VoiceWaveform active={isAutoPlay} color={waveColor} />
                      <span className="text-xs font-semibold text-white">{speakerSlot?.agent.name}</span>
                      <span className="rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                        {speakerSlot?.agent.role || speakerSlot?.agent.tier || 'specialist'}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-slate-400">{currentTurn.time}</span>
                  </div>
                  <p className="text-[14px] leading-relaxed text-slate-100">{currentTurn.message}</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div ref={arenaRef} className="relative z-20 my-auto h-[280px] w-full select-none">
            {podRoster.map((slot) => {
              const isSpeaking = currentTurn?.speakerSlotId === slot.slotId;
              const isReceiving = !isSpeaking && (currentTurn?.targetSlotIds || []).includes(slot.slotId);
              const baseAv = profileToAvatarConfig(slot.agent);
              const expr: AvatarExpression = isSpeaking ? 'excited' : isReceiving ? 'sparkle' : baseAv.expression;
              const av: AgentAvatarConfig = { ...baseAv, expression: expr, style: 'frameless' };
              return (
                <div
                  key={slot.slotId}
                  style={{ left: `${slot.x}%`, top: `${slot.y}%` }}
                  className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
                >
                  <button
                    type="button"
                    onClick={() => fireWaveFrom(slot.slotId)}
                    className="group relative flex flex-col items-center focus:outline-none"
                  >
                    <div
                      className="pointer-events-none absolute -inset-6 rounded-full transition-opacity duration-500"
                      style={{
                        background: `radial-gradient(circle, ${av.color}44 0%, transparent 72%)`,
                        opacity: isSpeaking ? 0.95 : isReceiving ? 0.45 : 0.08,
                      }}
                    />
                    <div className={cn('relative transition-transform duration-300', isSpeaking ? 'dolphin-avatar-speaking scale-110' : 'dolphin-avatar-idle opacity-90')}>
                      <AgentAvatar avatar={av} size="lg" />
                    </div>
                    <span className="mt-1.5 rounded-full border border-white/10 bg-[#10131b]/90 px-2.5 py-0.5 text-[11px] font-medium text-slate-200">
                      {slot.agent.name}
                      {slot.agent.ephemeral && <span className="ml-1 text-amber-300">· Auto</span>}
                    </span>
                  </button>
                  {slot.agent.ephemeral && (
                    <button
                      type="button"
                      onClick={() => void onSaveEphemeralAgent(slot.agent)}
                      className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/30"
                    >
                      <UserPlus className="size-3" />
                      <span>{tr('Save to Team', 'บันทึกเข้าทีม')}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <form onSubmit={handleSubmitSteer} className="relative z-20 mt-2 flex items-center gap-2 rounded-2xl border border-white/10 bg-[#10131b]/90 p-2">
            <Sparkles className="ml-2 size-4 shrink-0 text-sky-400" />
            <input
              type="text"
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value)}
              placeholder={
                job && ['running', 'planning', 'patching', 'verifying'].includes(job.status)
                  ? tr('Steer the running CEO & team live...', 'ส่งคำสั่งแทรกให้ CEO และทีมปรับทิศทางทันที...')
                  : tr('Send a task to the CEO & Agent Pod...', 'สั่งงานให้ทีม CEO + Agent Pod ลงมือทำ...')
              }
              className="flex-1 bg-transparent px-1 text-sm text-white placeholder:text-slate-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!customInput.trim()}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-sky-500 px-3 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-40"
            >
              <Send className="size-3.5" />
              <span>{tr('Send', 'ส่ง')}</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}

import * as React from 'react';
import { Bookmark, Crown, PlugZap, Plus, Sparkles, Trash2, UserPlus } from 'lucide-react';
import { Button, cn } from '../framework/primitives';
import {
  deleteAgentTemplate,
  fetchAgentTemplates,
  saveAgentTemplate,
  type AgentProfile,
  type AgentTemplate,
  type ProviderOption,
} from '../lib/api';
import { AvatarCustomizer, AgentAvatar, profileToAvatarConfig } from './AgentAvatar';
import type { AgentAvatarConfig, LangMode } from '../types/workspace';

export interface SaveAgentPayload {
  id?: string;
  name: string;
  role: string;
  tier: 'ceo' | 'lead' | 'specialist';
  is_lead: boolean;
  can_auto_hire: boolean;
  provider: string;
  system_prompt: string;
  avatar: string;
  expression: string;
  color: string;
  capabilities: string[];
}

export function NewAgentView({
  lang,
  editingAgent,
  initialDraft,
  providers,
  defaultProvider,
  hasCEO,
  onSave,
  onSaveAndOpenMCP,
  onDelete,
  onBootstrapCEO,
  onCancel,
}: {
  lang: LangMode;
  editingAgent?: AgentProfile | null;
  initialDraft?: Partial<AgentProfile> | null;
  providers: ProviderOption[];
  defaultProvider: string;
  hasCEO: boolean;
  onSave: (payload: SaveAgentPayload) => Promise<{ ok: boolean; message: string }>;
  onSaveAndOpenMCP?: (payload: SaveAgentPayload) => Promise<{ ok: boolean; message: string }>;
  onDelete?: (id: string) => Promise<{ ok: boolean; message: string } | void> | void;
  onBootstrapCEO: () => Promise<{ ok: boolean; message: string }>;
  onCancel: () => void;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);

  const draftSource = editingAgent ? null : (initialDraft ?? null);
  const activeSource = editingAgent ?? draftSource;

  const resolveInitialTier = (src: Partial<AgentProfile> | null): 'ceo' | 'lead' | 'specialist' => {
    const raw = (src?.tier || '').trim().toLowerCase();
    if (raw === 'ceo' || raw === 'lead' || raw === 'specialist') return raw;
    if (src?.is_lead) return 'ceo';
    return !hasCEO ? 'ceo' : 'specialist';
  };

  const resolveInitialProvider = (src: Partial<AgentProfile> | null, isDraft: boolean): { value: string; note: string } => {
    const raw = src?.provider;
    const trimmed = (raw || '').trim();
    if (!isDraft) {
      return { value: trimmed || defaultProvider || '', note: '' };
    }
    if (raw === undefined) {
      return { value: defaultProvider || '', note: '' };
    }
    if (!trimmed) {
      return { value: '', note: '' };
    }
    if (providers.some((p) => p.key === trimmed)) {
      return { value: trimmed, note: '' };
    }
    return {
      value: defaultProvider || '',
      note: tr(
        `Template provider "${trimmed}" is not configured here — using default instead.`,
        `ไม่พบโมเดล "${trimmed}" ในคลังงานนี้ — ใช้โมเดลเริ่มต้นแทน`
      ),
    };
  };

  const resolveInitialAvatar = (src: Partial<AgentProfile> | null, resolvedTier: 'ceo' | 'lead' | 'specialist'): AgentAvatarConfig => {
    if (src) {
      return profileToAvatarConfig({
        ...src,
        name: src.name || 'Agent',
        tier: resolvedTier,
        is_lead: src.is_lead ?? (resolvedTier === 'ceo' || resolvedTier === 'lead'),
      });
    }
    return {
      name: !hasCEO ? 'CEO Orchestrator' : 'Specialist Agent',
      shape: !hasCEO ? 'dolphin' : 'cube',
      expression: !hasCEO ? 'pill' : 'happy',
      color: !hasCEO ? '#5EB2F7' : '#38BDF8',
      style: 'frameless',
    };
  };

  const initialTier = resolveInitialTier(activeSource);
  const initialProv = resolveInitialProvider(activeSource, Boolean(draftSource));

  const [name, setName] = React.useState(activeSource?.name || '');
  const [role, setRole] = React.useState(activeSource?.role || '');
  const [tier, setTier] = React.useState<'ceo' | 'lead' | 'specialist'>(initialTier);
  const [canAutoHire, setCanAutoHire] = React.useState(
    activeSource?.can_auto_hire ?? (initialTier === 'ceo' || initialTier === 'lead' || !hasCEO || Boolean(activeSource?.is_lead))
  );
  const [provider, setProvider] = React.useState(initialProv.value);
  const [systemPrompt, setSystemPrompt] = React.useState(activeSource?.system_prompt || '');
  const [capabilitiesText, setCapabilitiesText] = React.useState(
    (activeSource?.capabilities ?? (initialTier === 'ceo' ? ['plan', 'coordinate', 'hire', 'verify', 'review'] : ['code', 'test'])).join(', ')
  );
  const [avatarCfg, setAvatarCfg] = React.useState<AgentAvatarConfig>(() =>
    resolveInitialAvatar(activeSource, initialTier)
  );
  const [saving, setSaving] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [errMsg, setErrMsg] = React.useState('');
  const [templates, setTemplates] = React.useState<AgentTemplate[]>([]);
  const [savingTemplate, setSavingTemplate] = React.useState(false);
  const [templateStatus, setTemplateStatus] = React.useState<{ ok: boolean; message: string } | null>(null);
  const [templateNote, setTemplateNote] = React.useState(initialProv.note);

  const sourceKey = editingAgent
    ? `edit:${editingAgent.id}`
    : draftSource
      ? `draft:${JSON.stringify(draftSource)}`
      : 'new';
  const prevSourceKeyRef = React.useRef(sourceKey);

  React.useEffect(() => {
    if (prevSourceKeyRef.current === sourceKey) return;
    prevSourceKeyRef.current = sourceKey;
    const nextDraft = editingAgent ? null : (initialDraft ?? null);
    const nextSrc = editingAgent ?? nextDraft;
    const nextTier = resolveInitialTier(nextSrc);
    const nextProv = resolveInitialProvider(nextSrc, Boolean(nextDraft));
    setName(nextSrc?.name || '');
    setRole(nextSrc?.role || '');
    setTier(nextTier);
    setCanAutoHire(
      nextSrc?.can_auto_hire ?? (nextTier === 'ceo' || nextTier === 'lead' || !hasCEO || Boolean(nextSrc?.is_lead))
    );
    setProvider(nextProv.value);
    setSystemPrompt(nextSrc?.system_prompt || '');
    setCapabilitiesText(
      (nextSrc?.capabilities ?? (nextTier === 'ceo' ? ['plan', 'coordinate', 'hire', 'verify', 'review'] : ['code', 'test'])).join(', ')
    );
    setAvatarCfg(resolveInitialAvatar(nextSrc, nextTier));
    setErrMsg('');
    setTemplateStatus(null);
    setTemplateNote(nextProv.note);
  }, [sourceKey]);

  React.useEffect(() => {
    let cancelled = false;
    void fetchAgentTemplates().then((res) => {
      if (!cancelled && res.ok && Array.isArray(res.data?.templates)) {
        setTemplates(res.data.templates);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    if (tier === 'ceo' || tier === 'lead') {
      setCanAutoHire(true);
    }
  }, [tier]);

  const applyPreset = (kind: 'ceo' | 'builder' | 'auditor') => {
    setErrMsg('');
    setTemplateStatus(null);
    setTemplateNote('');
    if (kind === 'ceo') {
      setName('CEO Orchestrator');
      setRole('Lead Coordinator, Auto-Hirer & Verification Gate');
      setTier('ceo');
      setCanAutoHire(true);
      setCapabilitiesText('plan, coordinate, hire, verify, review');
      setSystemPrompt(
        'You are the Lead CEO Orchestrator. Break goals down cleanly, consult or delegate to specialists, auto-hire ephemeral domain agents when needed, and verify & iterate automatically until tests pass cleanly.'
      );
      setAvatarCfg({ name: 'CEO Orchestrator', shape: 'dolphin', expression: 'pill', color: '#5EB2F7', style: 'frameless' });
    } else if (kind === 'builder') {
      setName('Core Builder');
      setRole('Surgical Code & Test Engineer');
      setTier('specialist');
      setCanAutoHire(false);
      setCapabilitiesText('code, patch, refactor, test');
      setSystemPrompt('Write minimal, surgical patches and verify edge cases with automated tests.');
      setAvatarCfg({ name: 'Core Builder', shape: 'cube', expression: 'happy', color: '#38BDF8', style: 'frameless' });
    } else {
      setName('Quality Auditor');
      setRole('Diff Review & Security Verifier');
      setTier('specialist');
      setCanAutoHire(false);
      setCapabilitiesText('review, security, audit, verify');
      setSystemPrompt('Audit modified diffs strictly for bugs, edge cases, injection flaws, and test gaps.');
      setAvatarCfg({ name: 'Quality Auditor', shape: 'diamond', expression: 'sparkle', color: '#A855F7', style: 'frameless' });
    }
  };

  const applyUserTemplate = (tpl: AgentTemplate) => {
    setErrMsg('');
    setTemplateStatus(null);
    const nextName = tpl.name || '';
    const rawTier = (tpl.tier || '').trim().toLowerCase();
    const nextTier: 'ceo' | 'lead' | 'specialist' =
      rawTier === 'ceo' || rawTier === 'lead' || rawTier === 'specialist' ? rawTier : 'specialist';
    setName(nextName);
    setRole(tpl.role || '');
    setTier(nextTier);
    setCanAutoHire(nextTier === 'ceo' || nextTier === 'lead');
    setCapabilitiesText((tpl.capabilities || []).join(', '));
    setSystemPrompt(tpl.system_prompt || '');
    setAvatarCfg(
      profileToAvatarConfig({
        name: nextName || 'Agent',
        tier: nextTier,
        is_lead: nextTier === 'ceo' || nextTier === 'lead',
        avatar: tpl.avatar,
        expression: tpl.expression,
        color: tpl.color,
      })
    );

    const tplProvider = (tpl.provider || '').trim();
    if (!tplProvider) {
      setProvider('');
      setTemplateNote('');
    } else if (providers.some((p) => p.key === tplProvider)) {
      setProvider(tplProvider);
      setTemplateNote('');
    } else {
      setProvider(defaultProvider || '');
      setTemplateNote(
        tr(
          `Template provider "${tplProvider}" is not configured here — using default instead.`,
          `ไม่พบโมเดล "${tplProvider}" ในคลังงานนี้ — ใช้โมเดลเริ่มต้นแทน`
        )
      );
    }
  };

  const handleSaveAsTemplate = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setTemplateStatus({
        ok: false,
        message: tr('Please enter an agent name before saving a template.', 'กรุณาใส่ชื่อ Agent ก่อนบันทึกเป็นแม่แบบ'),
      });
      return;
    }
    setSavingTemplate(true);
    setTemplateStatus(null);
    const existing = templates.find((t) => t.name.trim().toLowerCase() === trimmedName.toLowerCase());
    const caps = capabilitiesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await saveAgentTemplate({
      id: existing?.id,
      name: trimmedName,
      role: role.trim(),
      tier,
      capabilities: caps,
      provider,
      system_prompt: systemPrompt.trim(),
      avatar: avatarCfg.shape || 'dolphin',
      expression: avatarCfg.expression,
      color: avatarCfg.color,
    });
    setSavingTemplate(false);
    if (!res.ok) {
      setTemplateStatus({
        ok: false,
        message: res.message || tr('Could not save template.', 'ไม่สามารถบันทึกแม่แบบได้'),
      });
      return;
    }
    if (Array.isArray(res.data?.templates)) {
      setTemplates(res.data.templates);
    } else if (res.data?.template) {
      const saved = res.data.template;
      setTemplates((prev) => {
        const idx = prev.findIndex((t) => t.id === saved.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = saved;
          return next;
        }
        return [...prev, saved];
      });
    }
    setTemplateStatus({
      ok: true,
      message: existing
        ? tr(`Updated template "${trimmedName}".`, `อัปเดตแม่แบบ "${trimmedName}" แล้ว`)
        : tr(`Saved template "${trimmedName}".`, `บันทึกแม่แบบ "${trimmedName}" แล้ว`),
    });
  };

  const handleDeleteTemplate = async (tpl: AgentTemplate) => {
    const confirmed = window.confirm(
      tr(`Delete template "${tpl.name}"?`, `ต้องการลบแม่แบบ "${tpl.name}" หรือไม่?`)
    );
    if (!confirmed) return;
    setTemplateStatus(null);
    const res = await deleteAgentTemplate(tpl.id);
    if (!res.ok) {
      setTemplateStatus({
        ok: false,
        message: res.message || tr('Could not delete template.', 'ไม่สามารถลบแม่แบบได้'),
      });
      return;
    }
    if (Array.isArray(res.data?.templates)) {
      setTemplates(res.data.templates);
    } else {
      setTemplates((prev) => prev.filter((item) => item.id !== tpl.id));
    }
  };

  const buildPayload = (): SaveAgentPayload => {
    const caps = capabilitiesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      id: editingAgent?.id,
      name: name.trim(),
      role: role.trim(),
      tier,
      is_lead: tier === 'ceo' || tier === 'lead',
      can_auto_hire: canAutoHire,
      provider,
      system_prompt: systemPrompt.trim(),
      avatar: avatarCfg.shape || 'dolphin',
      expression: avatarCfg.expression,
      color: avatarCfg.color,
      capabilities: caps,
    };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrMsg(tr('Please enter an agent name.', 'กรุณาใส่ชื่อ Agent'));
      return;
    }
    setSaving(true);
    setErrMsg('');
    const res = await onSave(buildPayload());
    setSaving(false);
    if (!res.ok) {
      setErrMsg(res.message);
    }
  };

  const handleSubmitAndOpenMCP = async () => {
    if (!onSaveAndOpenMCP) return;
    if (!name.trim()) {
      setErrMsg(tr('Please enter an agent name.', 'กรุณาใส่ชื่อ Agent'));
      return;
    }
    setSaving(true);
    setErrMsg('');
    const res = await onSaveAndOpenMCP(buildPayload());
    setSaving(false);
    if (!res.ok) {
      setErrMsg(res.message);
    }
  };

  const handleDelete = async () => {
    if (!editingAgent || deleting) return;
    const label = name.trim() || editingAgent.name;
    const confirmed = window.confirm(
      tr(`Delete "${label}"? This cannot be undone.`, `ลบ "${label}"? ย้อนกลับไม่ได้`)
    );
    if (!confirmed) return;
    if (!onDelete) return;
    setDeleting(true);
    setErrMsg('');
    try {
      const res = await onDelete(editingAgent.id);
      if (res && typeof res === 'object' && 'ok' in res && !res.ok) {
        setErrMsg(res.message || tr('Could not delete agent.', 'ไม่สามารถลบ Agent ได้'));
      }
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : tr('Could not delete agent.', 'ไม่สามารถลบ Agent ได้'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[16px] font-semibold text-zinc-950 dark:text-white">
              {editingAgent
                ? tr(`Edit Agent · ${editingAgent.name}`, `แก้ไข Agent · ${editingAgent.name}`)
                : tr('New Agent Studio', 'สร้าง Agent ใหม่ในทีม')}
            </h1>
            <p className="mt-1 text-[12px] text-zinc-500 dark:text-zinc-400">
              {tr(
                'Create a Lead/CEO Orchestrator who auto-hires & verifies until completion, or a specialized teammate.',
                'สร้างหัวหน้าทีม / CEO เพื่อวางแผน คุยข้ามทีม จ้าง Agent เฉพาะทางเพิ่มอัตโนมัติ และตรวจงานจนจบ หรือสร้างผู้เชี่ยวชาญเฉพาะด้าน'
              )}
            </p>
          </div>
          {!hasCEO && !editingAgent && (
            <Button variant="accent" size="sm" onClick={() => void onBootstrapCEO()}>
              <Crown className="size-3.5" />
              <span>{tr('Quick-Create CEO Agent', 'สร้าง CEO หัวหน้าทีมทันที')}</span>
            </Button>
          )}
        </div>

        {!editingAgent && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => applyPreset('ceo')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-600 hover:bg-sky-500/15 dark:text-sky-300"
            >
              <Crown className="size-3.5" />
              <span>{tr('Preset: CEO Orchestrator', 'แม่แบบ: หัวหน้าทีม CEO')}</span>
            </button>
            <button
              type="button"
              onClick={() => applyPreset('builder')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
            >
              <Sparkles className="size-3.5 text-zinc-500 dark:text-zinc-400" />
              <span>{tr('Preset: Core Builder', 'แม่แบบ: นักพัฒนาโค้ด')}</span>
            </button>
            <button
              type="button"
              onClick={() => applyPreset('auditor')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
            >
              <UserPlus className="size-3.5 text-zinc-500 dark:text-zinc-400" />
              <span>{tr('Preset: Quality Auditor', 'แม่แบบ: ผู้ตรวจคุณภาพ & ความปลอดภัย')}</span>
            </button>
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                data-testid="user-template-chip"
                onClick={() => applyUserTemplate(tpl)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-100/80 pl-2.5 pr-1 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-200/70 dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    applyUserTemplate(tpl);
                  }}
                  className="inline-flex items-center gap-1.5 text-left"
                >
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: tpl.color || '#38BDF8' }}
                    aria-hidden="true"
                  />
                  <span>{tpl.name}</span>
                </button>
                <button
                  type="button"
                  data-testid="user-template-delete"
                  aria-label={tr(`Delete template ${tpl.name}`, `ลบแม่แบบ ${tpl.name}`)}
                  title={tr('Delete template', 'ลบแม่แบบ')}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDeleteTemplate(tpl);
                  }}
                  className="grid size-5 place-items-center rounded text-zinc-500 hover:bg-rose-500/15 hover:text-rose-500 dark:text-zinc-400 dark:hover:text-rose-400"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={handleSubmit} className="grid gap-6 lg:grid-cols-12">
          {/* Left: Form fields */}
          <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 lg:col-span-7 dark:border-zinc-800 dark:bg-[#111115]">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="agent-name-input" className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  {tr('Agent Name', 'ชื่อ Agent')}
                </label>
                <input
                  id="agent-name-input"
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setAvatarCfg((prev) => ({ ...prev, name: e.target.value || 'Agent' }));
                  }}
                  placeholder="CEO Orchestrator / Security Auditor"
                  className="mt-1.5 h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              <div>
                <label htmlFor="agent-tier-select" className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  {tr('Role Tier', 'บทบาทในทีม')}
                </label>
                <select
                  id="agent-tier-select"
                  value={tier}
                  onChange={(e) => setTier(e.target.value as 'ceo' | 'lead' | 'specialist')}
                  className="mt-1.5 h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                >
                  <option value="ceo">{tr('CEO Orchestrator (Lead + Auto-Hire + Verify Loop)', 'CEO หัวหน้าใหญ่ (วางแผน + จ้างเพิ่ม + Verify จนจบ)')}</option>
                  <option value="lead">{tr('Team Lead (Coordinator & Verifier)', 'หัวหน้าทีมย่อย (ประสานงานและตรวจสอบ)')}</option>
                  <option value="specialist">{tr('Specialist Member', 'ผู้เชี่ยวชาญเฉพาะด้าน')}</option>
                </select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="agent-role-input" className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  {tr('Specialty / Title', 'ความเชี่ยวชาญ')}
                </label>
                <input
                  id="agent-role-input"
                  type="text"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  placeholder={tr('e.g. Fullstack Lead, SQL Optimizer', 'เช่น วางแผน ตรวจสอบโค้ด หรือ Frontend')}
                  className="mt-1.5 h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              <div>
                <label htmlFor="agent-provider-select" className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  {tr('Model / Provider', 'โมเดลประจำตัวของ Agent')}
                </label>
                <select
                  id="agent-provider-select"
                  value={provider}
                  onChange={(e) => {
                    setProvider(e.target.value);
                    setTemplateNote('');
                  }}
                  className="mt-1.5 h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                >
                  <option value="">{tr('Follow Lead / Workspace Default', 'ใช้โมเดลหลักของระบบอัตโนมัติ')}</option>
                  {providers.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.key} ({p.model || p.type})
                    </option>
                  ))}
                </select>
                {templateNote && (
                  <p data-testid="template-provider-note" className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                    {templateNote}
                  </p>
                )}
              </div>
            </div>

            <div>
              <label htmlFor="agent-capabilities-input" className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                {tr('Capabilities (comma separated)', 'ความสามารถ (คั่นด้วยจุลภาค)')}
              </label>
              <input
                id="agent-capabilities-input"
                type="text"
                value={capabilitiesText}
                onChange={(e) => setCapabilitiesText(e.target.value)}
                placeholder="plan, code, verify, review, hire"
                className="mt-1.5 h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono text-xs text-zinc-900 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>

            <label className="flex items-center gap-2.5 rounded-xl border border-zinc-200/80 bg-zinc-50/70 px-3.5 py-2.5 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-200">
              <input
                type="checkbox"
                checked={canAutoHire}
                onChange={(e) => setCanAutoHire(e.target.checked)}
                className="size-4 rounded accent-blue-600"
              />
              <span>
                {tr(
                  'Allow dynamic Auto-Hire (agent create auto) when a task needs missing expertise',
                  'อนุญาตให้จ้างผู้เชี่ยวชาญเฉพาะงานเพิ่มชั่วคราวอัตโนมัติ (agent create auto)'
                )}
              </span>
            </label>

            <div>
              <label htmlFor="agent-system-prompt-input" className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                {tr('System Prompt & Instructions', 'คำสั่งประจำตัว (System Prompt)')}
              </label>
              <textarea
                id="agent-system-prompt-input"
                rows={4}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder={tr('Describe how this agent thinks, collaborates, and verifies work...', 'ระบุวิธีคิด กติกาการทำงาน การตรวจโค้ด หรือรูปแบบการตอบ...')}
                className="mt-1.5 w-full rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-sm text-zinc-900 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>

            {errMsg && (
              <div
                data-testid="agent-form-error"
                role="alert"
                className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-500"
              >
                {errMsg}
              </div>
            )}

            {templateStatus && (
              <div
                data-testid="template-status-msg"
                className={cn(
                  'rounded-xl border px-3 py-2 text-xs',
                  templateStatus.ok
                    ? 'border-zinc-200 bg-zinc-100/80 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-200'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-500'
                )}
              >
                {templateStatus.message}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div>
                {editingAgent && (
                  <Button
                    type="button"
                    variant="danger"
                    data-testid="delete-agent-btn"
                    disabled={saving || deleting}
                    onClick={() => void handleDelete()}
                  >
                    <Trash2 className="size-4" />
                    <span>{deleting ? tr('Deleting...', 'กำลังลบ...') : tr('Delete agent', 'ลบ Agent')}</span>
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button variant="ghost" disabled={saving || deleting} onClick={onCancel}>
                  {tr('Cancel', 'ยกเลิก')}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="save-as-template-btn"
                  disabled={saving || deleting || savingTemplate}
                  onClick={() => void handleSaveAsTemplate()}
                >
                  <Bookmark className="size-4 text-zinc-500 dark:text-zinc-400" />
                  <span>
                    {savingTemplate
                      ? tr('Saving template...', 'กำลังบันทึกแม่แบบ...')
                      : tr('Save as template', 'บันทึกเป็นแม่แบบ')}
                  </span>
                </Button>
                {onSaveAndOpenMCP && (
                  <Button type="button" variant="secondary" disabled={saving || deleting} onClick={() => void handleSubmitAndOpenMCP()}>
                    <PlugZap className="size-4 text-sky-400" />
                    <span>{tr('Save & Copy MCP URL', 'บันทึก & เปิดหน้า Copy MCP URL')}</span>
                  </Button>
                )}
                <Button type="submit" variant="primary" disabled={saving || deleting}>
                  <Plus className="size-4" />
                  <span>
                    {saving
                      ? tr('Saving...', 'กำลังบันทึก...')
                      : editingAgent
                        ? tr('Save Agent Changes', 'บันทึกการแก้ไข')
                        : tr('Create & Add to Team', 'สร้างและเพิ่มเข้าทีม')}
                  </span>
                </Button>
              </div>
            </div>
          </div>

          {/* Right: 3D Clay Avatar Studio */}
          <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 lg:col-span-5 dark:border-zinc-800 dark:bg-[#111115]">
            <div className="flex items-center gap-4 rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-[#0b0b0e]">
              <AgentAvatar avatar={{ ...avatarCfg, name: name || 'Agent' }} size="xl" />
              <div className="min-w-0">
                <span className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
                  tier === 'ceo' || tier === 'lead'
                    ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                    : 'bg-zinc-200/80 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                )}>
                  {tier === 'ceo' ? 'CEO Lead' : tier === 'lead' ? 'Team Lead' : 'Specialist'}
                </span>
                <p className="mt-1 truncate text-[14px] font-semibold text-zinc-900 dark:text-white">
                  {name || tr('Unnamed Agent', 'ยังไม่มีชื่อ')}
                </p>
                <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                  {role || tr('Ready to collaborate', 'พร้อมร่วมงานกับทีม')}
                </p>
              </div>
            </div>
            <AvatarCustomizer avatar={avatarCfg} onChange={setAvatarCfg} />
          </div>
        </form>
      </div>
    </div>
  );
}

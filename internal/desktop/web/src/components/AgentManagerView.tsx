import * as React from 'react';
import { Bookmark, Copy, Crown, MessageSquare, Plus, Settings2, Trash2, UserPlus, Users } from 'lucide-react';
import { Button, cn } from '../framework/primitives';
import {
  deleteAgentTemplate,
  fetchAgentTemplates,
  saveAgentTemplate,
  type AgentProfile,
  type AgentTemplate,
  type ProviderOption,
} from '../lib/api';
import type { LangMode } from '../types/workspace';
import { AgentAvatar, profileToAvatarConfig } from './AgentAvatar';

type ManagerTab = 'agents' | 'templates';
type AgentTier = 'ceo' | 'lead' | 'specialist';

function normalizeTier(tier?: string, isLead?: boolean): AgentTier {
  const clean = (tier || '').trim().toLowerCase();
  if (clean === 'ceo' || clean === 'lead' || clean === 'specialist') {
    return clean;
  }
  return isLead ? 'ceo' : 'specialist';
}

export function AgentManagerView({
  lang,
  agents,
  leadAgentId = '',
  providers,
  defaultProvider = '',
  onNewAgent,
  onEditAgent,
  onDuplicateAgent,
  onSetLeadAgent,
  onUseBuiltinCEO,
  onDeleteAgent,
  onUseTemplate,
  onChatWithAgent,
}: {
  lang: LangMode;
  agents: AgentProfile[];
  leadAgentId?: string;
  providers: ProviderOption[];
  defaultProvider?: string;
  onNewAgent: () => void;
  onEditAgent: (ag: AgentProfile) => void;
  onDuplicateAgent: (ag: AgentProfile) => void;
  onSetLeadAgent: (id: string) => Promise<void> | void;
  onUseBuiltinCEO: () => Promise<void> | void;
  onDeleteAgent: (id: string) => Promise<{ ok: boolean; message: string } | void> | void;
  onUseTemplate: (tpl: AgentTemplate) => void;
  onChatWithAgent?: (agentId: string) => void;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);

  const [tab, setTab] = React.useState<ManagerTab>('agents');
  const [agentErrMsg, setAgentErrMsg] = React.useState('');
  const [busyAgentId, setBusyAgentId] = React.useState<string | null>(null);

  const [templates, setTemplates] = React.useState<AgentTemplate[]>([]);
  const [loadingTemplates, setLoadingTemplates] = React.useState(true);
  const [templateErrMsg, setTemplateErrMsg] = React.useState('');
  const [editingTemplateId, setEditingTemplateId] = React.useState<string | null>(null);
  const [savingTemplate, setSavingTemplate] = React.useState(false);

  // Inline template editor state
  const [tplName, setTplName] = React.useState('');
  const [tplRole, setTplRole] = React.useState('');
  const [tplTier, setTplTier] = React.useState<AgentTier>('specialist');
  const [tplCapabilitiesText, setTplCapabilitiesText] = React.useState('');
  const [tplProvider, setTplProvider] = React.useState('');
  const [tplSystemPrompt, setTplSystemPrompt] = React.useState('');
  const [tplAvatar, setTplAvatar] = React.useState('cube');
  const [tplExpression, setTplExpression] = React.useState('happy');
  const [tplColor, setTplColor] = React.useState('#38BDF8');

  React.useEffect(() => {
    let cancelled = false;
    setLoadingTemplates(true);
    void fetchAgentTemplates().then((res) => {
      if (cancelled) return;
      setLoadingTemplates(false);
      if (res.ok && Array.isArray(res.data?.templates)) {
        setTemplates(res.data.templates);
      } else if (!res.ok) {
        setTemplateErrMsg(res.message || tr('Could not load templates.', 'ไม่สามารถโหลดแม่แบบได้'));
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const effectiveLeadAgent = React.useMemo<AgentProfile | undefined>(() => {
    const wantId = (leadAgentId || '').trim();
    if (wantId) {
      const byId = agents.find((ag) => ag.id === wantId);
      if (byId) return byId;
    }
    return agents.find((ag) => {
      const tier = (ag.tier || '').trim().toLowerCase();
      return Boolean(ag.is_lead) || tier === 'ceo' || tier === 'lead';
    });
  }, [agents, leadAgentId]);

  const providerLabel = (providerKey?: string): string => {
    const key = (providerKey || '').trim();
    if (!key) return tr('Default model', 'โมเดลหลัก');
    const found = providers.find((p) => p.key === key);
    if (found?.model) return `${key} (${found.model})`;
    return key;
  };

  const tierLabel = (tier: AgentTier): string => {
    if (tier === 'ceo') return 'CEO';
    if (tier === 'lead') return tr('Lead', 'หัวหน้าทีม');
    return tr('Specialist', 'ผู้เชี่ยวชาญ');
  };

  const handleSetLead = async (id: string) => {
    setAgentErrMsg('');
    setBusyAgentId(id);
    try {
      await onSetLeadAgent(id);
    } catch (err: unknown) {
      setAgentErrMsg(err instanceof Error ? err.message : tr('Could not set CEO.', 'ไม่สามารถตั้งเป็น CEO ได้'));
    } finally {
      setBusyAgentId(null);
    }
  };

  const handleUseBuiltin = async () => {
    setAgentErrMsg('');
    setBusyAgentId('__builtin_ceo__');
    try {
      await onUseBuiltinCEO();
    } catch (err: unknown) {
      setAgentErrMsg(err instanceof Error ? err.message : tr('Could not switch CEO.', 'ไม่สามารถสลับ CEO ได้'));
    } finally {
      setBusyAgentId(null);
    }
  };

  const handleDeleteAgentClick = async (ag: AgentProfile) => {
    const confirmed = window.confirm(
      tr(`Delete "${ag.name}"? This cannot be undone.`, `ลบ "${ag.name}"? ย้อนกลับไม่ได้`)
    );
    if (!confirmed) return;
    setAgentErrMsg('');
    setBusyAgentId(ag.id);
    try {
      const res = await onDeleteAgent(ag.id);
      if (res && typeof res === 'object' && 'ok' in res && !res.ok) {
        setAgentErrMsg(res.message || tr('Could not delete agent.', 'ไม่สามารถลบ Agent ได้'));
      }
    } catch (err: unknown) {
      setAgentErrMsg(err instanceof Error ? err.message : tr('Could not delete agent.', 'ไม่สามารถลบ Agent ได้'));
    } finally {
      setBusyAgentId(null);
    }
  };

  const openNewTemplateEditor = () => {
    setTemplateErrMsg('');
    setEditingTemplateId('__new__');
    setTplName('');
    setTplRole('');
    setTplTier('specialist');
    setTplCapabilitiesText('code, test');
    setTplProvider(defaultProvider || '');
    setTplSystemPrompt('');
    setTplAvatar('cube');
    setTplExpression('happy');
    setTplColor('#38BDF8');
  };

  const openEditTemplateEditor = (tpl: AgentTemplate) => {
    setTemplateErrMsg('');
    setEditingTemplateId(tpl.id);
    setTplName(tpl.name || '');
    setTplRole(tpl.role || '');
    setTplTier(normalizeTier(tpl.tier));
    setTplCapabilitiesText((tpl.capabilities || []).join(', '));
    setTplProvider((tpl.provider || '').trim());
    setTplSystemPrompt(tpl.system_prompt || '');
    setTplAvatar(tpl.avatar || 'cube');
    setTplExpression(tpl.expression || 'happy');
    setTplColor(tpl.color || '#38BDF8');
  };

  const closeTemplateEditor = () => {
    setEditingTemplateId(null);
    setTemplateErrMsg('');
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = tplName.trim();
    if (!trimmedName) {
      setTemplateErrMsg(tr('Please enter a template name.', 'กรุณาใส่ชื่อแม่แบบ'));
      return;
    }
    setSavingTemplate(true);
    setTemplateErrMsg('');
    const caps = tplCapabilitiesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await saveAgentTemplate({
      id: editingTemplateId && editingTemplateId !== '__new__' ? editingTemplateId : undefined,
      name: trimmedName,
      role: tplRole.trim(),
      tier: tplTier,
      capabilities: caps,
      provider: tplProvider.trim(),
      system_prompt: tplSystemPrompt.trim(),
      avatar: tplAvatar,
      expression: tplExpression,
      color: tplColor,
    });
    setSavingTemplate(false);
    if (!res.ok) {
      setTemplateErrMsg(res.message || tr('Could not save template.', 'ไม่สามารถบันทึกแม่แบบได้'));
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
    setEditingTemplateId(null);
  };

  const handleDeleteTemplateClick = async (tpl: AgentTemplate) => {
    const confirmed = window.confirm(
      tr(`Delete template "${tpl.name}"?`, `ต้องการลบแม่แบบ "${tpl.name}" หรือไม่?`)
    );
    if (!confirmed) return;
    setTemplateErrMsg('');
    const res = await deleteAgentTemplate(tpl.id);
    if (!res.ok) {
      setTemplateErrMsg(res.message || tr('Could not delete template.', 'ไม่สามารถลบแม่แบบได้'));
      return;
    }
    if (editingTemplateId === tpl.id) {
      setEditingTemplateId(null);
    }
    if (Array.isArray(res.data?.templates)) {
      setTemplates(res.data.templates);
    } else {
      setTemplates((prev) => prev.filter((item) => item.id !== tpl.id));
    }
  };

  const renderTemplateEditor = (isNew: boolean) => {
    const hasMissingProvider = Boolean(tplProvider && !providers.some((p) => p.key === tplProvider));
    return (
      <form
        onSubmit={(e) => void handleSaveTemplate(e)}
        data-testid="template-editor-form-wrap"
        className="space-y-2 rounded-xl border border-zinc-200 bg-zinc-50/80 p-4 dark:border-zinc-800 dark:bg-zinc-900/70"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            {isNew ? tr('New Template', 'สร้างแม่แบบใหม่') : tr('Edit Template', 'แก้ไขแม่แบบ')}
          </h3>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="tpl-name-input" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
              {tr('Template Name', 'ชื่อแม่แบบ')}
            </label>
            <input
              id="tpl-name-input"
              data-testid="template-editor-name"
              type="text"
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              placeholder={tr('e.g. Security Auditor', 'เช่น ผู้ตรวจความปลอดภัย')}
              className="mt-1 h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-sky-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>
          <div>
            <label htmlFor="tpl-role-input" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
              {tr('Specialty / Role', 'ความเชี่ยวชาญ')}
            </label>
            <input
              id="tpl-role-input"
              data-testid="template-editor-role"
              type="text"
              value={tplRole}
              onChange={(e) => setTplRole(e.target.value)}
              placeholder={tr('e.g. AppSec Reviewer', 'เช่น ตรวจช่องโหว่และสิทธิ์')}
              className="mt-1 h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-sky-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>
          <div>
            <label htmlFor="tpl-tier-select" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
              {tr('Role Tier', 'บทบาทในทีม')}
            </label>
            <select
              id="tpl-tier-select"
              data-testid="template-editor-tier"
              value={tplTier}
              onChange={(e) => setTplTier(e.target.value as AgentTier)}
              className="mt-1 h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-sky-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            >
              <option value="specialist">{tr('Specialist Member', 'ผู้เชี่ยวชาญเฉพาะด้าน')}</option>
              <option value="lead">{tr('Team Lead', 'หัวหน้าทีมย่อย')}</option>
              <option value="ceo">{tr('CEO Orchestrator', 'CEO หัวหน้าใหญ่')}</option>
            </select>
          </div>
          <div>
            <label htmlFor="tpl-provider-select" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
              {tr('Model / Provider', 'โมเดล / Provider')}
            </label>
            <select
              id="tpl-provider-select"
              data-testid="template-editor-provider"
              value={tplProvider}
              onChange={(e) => setTplProvider(e.target.value)}
              className="mt-1 h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus:border-sky-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            >
              <option value="">{tr('Follow Lead / Workspace Default', 'ใช้โมเดลหลักของระบบอัตโนมัติ')}</option>
              {hasMissingProvider && (
                <option value={tplProvider}>{tplProvider}</option>
              )}
              {providers.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.key} ({p.model || p.type})
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="tpl-capabilities-input" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
            {tr('Capabilities (comma separated)', 'ความสามารถ (คั่นด้วยจุลภาค)')}
          </label>
          <input
            id="tpl-capabilities-input"
            data-testid="template-editor-capabilities"
            type="text"
            value={tplCapabilitiesText}
            onChange={(e) => setTplCapabilitiesText(e.target.value)}
            placeholder="code, review, verify"
            className="mt-1 h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 font-mono text-xs text-zinc-900 focus:border-sky-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
          />
        </div>
        <div>
          <label htmlFor="tpl-prompt-input" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
            {tr('System Prompt', 'คำสั่งประจำตัว (System Prompt)')}
          </label>
          <textarea
            id="tpl-prompt-input"
            data-testid="template-editor-system-prompt"
            rows={3}
            value={tplSystemPrompt}
            onChange={(e) => setTplSystemPrompt(e.target.value)}
            placeholder={tr('Instructions for agents created from this template...', 'คำสั่งและแนวทางการทำงานของแม่แบบนี้...')}
            className="mt-1 w-full rounded-lg border border-zinc-200 bg-white p-2.5 text-xs text-zinc-900 focus:border-sky-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
          />
        </div>
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" data-testid="template-editor-cancel" onClick={closeTemplateEditor}>
            {tr('Cancel', 'ยกเลิก')}
          </Button>
          <Button type="submit" variant="primary" size="sm" data-testid="template-editor-save" disabled={savingTemplate}>
            <span>{savingTemplate ? tr('Saving...', 'กำลังบันทึก...') : tr('Save template', 'บันทึกแม่แบบ')}</span>
          </Button>
        </div>
      </form>
    );
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-xl bg-sky-500/12 text-sky-500 dark:text-sky-400">
              <Users className="size-5" />
            </div>
            <div>
              <h1 className="text-[1.1875rem] font-semibold text-zinc-950 dark:text-white">
                {tr('Agent Manager', 'จัดการ Agent และแม่แบบ')}
              </h1>
              <p className="text-[0.875rem] text-zinc-500 dark:text-zinc-400">
                {tr(
                  'Add, edit, duplicate, delete agents, choose your CEO, or manage reusable templates.',
                  'เพิ่ม แก้ไข ทำสำเนา ลบ Agent เลือกหัวหน้าทีม CEO และจัดการแม่แบบของทีมได้จากหน้าเดียว'
                )}
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="accent"
            size="sm"
            data-testid="agent-manager-new-btn"
            onClick={onNewAgent}
          >
            <Plus className="size-4" />
            <span>{tr('New agent', 'สร้าง Agent')}</span>
          </Button>
        </div>

        {/* Tabs */}
        <div className="inline-flex rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-900">
          <button
            type="button"
            data-testid="agent-manager-tab-agents"
            aria-pressed={tab === 'agents'}
            onClick={() => setTab('agents')}
            className={cn(
              'inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-[0.875rem] font-medium transition-colors',
              tab === 'agents'
                ? 'bg-zinc-800 text-white'
                : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
            )}
          >
            <Users className="size-3.5" />
            <span>{tr('Agents', 'Agent')}</span>
          </button>
          <button
            type="button"
            data-testid="agent-manager-tab-templates"
            aria-pressed={tab === 'templates'}
            onClick={() => setTab('templates')}
            className={cn(
              'inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-[0.875rem] font-medium transition-colors',
              tab === 'templates'
                ? 'bg-zinc-800 text-white'
                : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
            )}
          >
            <Bookmark className="size-3.5" />
            <span>{tr('Templates', 'แม่แบบ')}</span>
          </button>
        </div>

        {tab === 'agents' && (
          <div data-testid="agent-manager" className="divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
            {agentErrMsg && (
              <div
                data-testid="agent-manager-error"
                role="alert"
                className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[12px] text-rose-500"
              >
                {agentErrMsg}
              </div>
            )}

            {/* First row: Built-in CEO Orchestrator (read-only) */}
            <div
              data-testid="agent-manager-builtin-row"
              className={cn(
                'flex flex-wrap items-center justify-between gap-3 rounded-xl px-3 py-3 transition-colors',
                !effectiveLeadAgent
                  ? 'bg-sky-500/[0.08]'
                  : 'hover:bg-zinc-100/70 dark:hover:bg-zinc-800/40'
              )}
            >
              <div className="flex min-w-0 items-center gap-3">
                <AgentAvatar
                  avatar={profileToAvatarConfig({
                    id: 'ceo',
                    name: 'CEO Orchestrator',
                    is_lead: true,
                    avatar: 'dolphin',
                    expression: 'pill',
                    color: '#5EB2F7',
                  })}
                  size="sm"
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[0.9375rem] font-semibold text-zinc-900 dark:text-white">
                      CEO Orchestrator
                    </span>
                    {!effectiveLeadAgent && (
                      <span
                        data-testid="agent-manager-builtin-ceo-badge"
                        className="inline-flex items-center gap-1 rounded-full bg-sky-500/12 px-2 py-0.5 text-[0.75rem] font-medium text-sky-600 dark:text-sky-300"
                      >
                        <Crown className="size-3" />
                        <span>CEO</span>
                      </span>
                    )}
                    <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[0.75rem] font-medium text-zinc-500 dark:bg-zinc-800/60 dark:text-zinc-400">
                      {tr('Built-in', 'ค่าเริ่มต้นของระบบ')}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[0.875rem] text-zinc-500 dark:text-zinc-400">
                    {tr('Lead Coordinator, Auto-Hirer & Verifier (read-only)', 'หัวหน้าทีมประสานงาน จ้างเพิ่มอัตโนมัติ และตรวจงาน (อ่านอย่างเดียว)')}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  variant="accent"
                  size="sm"
                  data-testid="agent-chat-btn"
                  data-agent-id="ceo"
                  disabled={busyAgentId === '__builtin_ceo__'}
                  onClick={() => onChatWithAgent?.('ceo')}
                >
                  <MessageSquare className="size-3.5" />
                  <span>{tr('Chat', 'คุยกับ agent นี้')}</span>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid="agent-manager-use-builtin-ceo"
                  disabled={busyAgentId === '__builtin_ceo__'}
                  onClick={() => void handleUseBuiltin()}
                >
                  <Crown className="size-3.5 text-zinc-400" />
                  <span>{tr('Use as CEO', 'ใช้เป็น CEO')}</span>
                </Button>
              </div>
            </div>

            {/* Custom Agent Rows */}
            {agents.length === 0 ? (
              <div
                data-testid="agent-manager-empty"
                className="py-10 text-center text-[13px] text-zinc-500 dark:text-zinc-400"
              >
                {tr(
                  'No custom agents yet. Click "New agent" to create your first teammate or CEO.',
                  'ยังไม่มี Agent ของคุณเอง กด "สร้าง Agent" เพื่อสร้างผู้เชี่ยวชาญหรือหัวหน้าทีมคนแรกได้เลย'
                )}
              </div>
            ) : (
              agents.map((ag) => {
                const isLead = effectiveLeadAgent ? ag.id === effectiveLeadAgent.id : false;
                const normTier = normalizeTier(ag.tier, ag.is_lead);
                const busy = busyAgentId === ag.id;
                return (
                  <div
                    key={ag.id}
                    data-testid="agent-manager-row"
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-3 rounded-xl px-3 py-3 transition-colors',
                      isLead
                        ? 'bg-sky-500/[0.08]'
                        : 'hover:bg-zinc-100/70 dark:hover:bg-zinc-800/40'
                    )}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <AgentAvatar avatar={profileToAvatarConfig(ag)} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-[0.9375rem] font-semibold text-zinc-900 dark:text-white">
                            {ag.name}
                          </span>
                          {isLead && (
                            <span
                              data-testid="agent-manager-lead-crown"
                              className="inline-flex items-center gap-1 rounded-full bg-sky-500/12 px-2 py-0.5 text-[0.75rem] font-medium text-sky-600 dark:text-sky-300"
                            >
                              <Crown className="size-3" />
                              <span>CEO</span>
                            </span>
                          )}
                          <span
                            data-testid="agent-manager-tier-badge"
                            className="rounded-full bg-zinc-100 px-2 py-0.5 text-[0.75rem] font-medium text-zinc-600 dark:bg-zinc-800/60 dark:text-zinc-400"
                          >
                            {tierLabel(normTier)}
                          </span>
                          <span className="truncate text-[0.75rem] text-zinc-500 dark:text-zinc-400">
                            {providerLabel(ag.provider)}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[0.875rem] text-zinc-500 dark:text-zinc-400">
                          {ag.role || tr('No specialty set', 'ยังไม่ระบุความเชี่ยวชาญ')}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap shrink-0 items-center gap-1.5">
                      <Button
                        type="button"
                        variant="accent"
                        size="sm"
                        data-testid="agent-chat-btn"
                        data-agent-id={ag.id}
                        disabled={busy}
                        onClick={() => onChatWithAgent?.(ag.id)}
                      >
                        <MessageSquare className="size-3.5" />
                        <span>{tr('Chat', 'คุยกับ agent นี้')}</span>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        data-testid="agent-manager-edit"
                        disabled={busy}
                        onClick={() => onEditAgent(ag)}
                      >
                        <Settings2 className="size-3.5" />
                        <span>{tr('Edit', 'แก้ไข')}</span>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        data-testid="agent-manager-duplicate"
                        disabled={busy}
                        onClick={() => onDuplicateAgent(ag)}
                      >
                        <Copy className="size-3.5" />
                        <span>{tr('Duplicate', 'ทำสำเนา')}</span>
                      </Button>
                      {!isLead && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-testid="agent-manager-set-ceo"
                          disabled={busy}
                          onClick={() => void handleSetLead(ag.id)}
                        >
                          <Crown className="size-3.5 text-zinc-400" />
                          <span>{tr('Set as CEO', 'ตั้งเป็น CEO')}</span>
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        data-testid="agent-manager-delete"
                        disabled={busy}
                        onClick={() => void handleDeleteAgentClick(ag)}
                      >
                        <Trash2 className="size-3.5" />
                        <span>{tr('Delete', 'ลบ')}</span>
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === 'templates' && (
          <div data-testid="template-manager" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12px] text-zinc-500 dark:text-zinc-400">
                {tr(
                  `${templates.length} saved template(s)`,
                  `มีแม่แบบที่บันทึกไว้ ${templates.length} รายการ`
                )}
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                data-testid="template-manager-new"
                onClick={openNewTemplateEditor}
              >
                <Plus className="size-3.5" />
                <span>{tr('New template', 'สร้างแม่แบบ')}</span>
              </Button>
            </div>

            {templateErrMsg && (
              <div
                data-testid="template-manager-error"
                role="alert"
                className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[12px] text-rose-500"
              >
                {templateErrMsg}
              </div>
            )}

            {editingTemplateId === '__new__' && renderTemplateEditor(true)}

            {loadingTemplates ? (
              <div className="py-8 text-center text-[12px] text-zinc-500">
                {tr('Loading templates…', 'กำลังโหลดแม่แบบ…')}
              </div>
            ) : templates.length === 0 && editingTemplateId !== '__new__' ? (
              <div
                data-testid="template-manager-empty"
                className="py-10 text-center text-[13px] text-zinc-500 dark:text-zinc-400"
              >
                {tr(
                  'No saved templates yet. Click "New template" to create a reusable persona.',
                  'ยังไม่มีแม่แบบที่บันทึกไว้ กด "สร้างแม่แบบ" เพื่อสร้างแม่แบบสำหรับนำกลับมาใช้ซ้ำ'
                )}
              </div>
            ) : (
              <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
                {templates.map((tpl) => {
                  const normTier = normalizeTier(tpl.tier);
                  const isEditing = editingTemplateId === tpl.id;
                  return (
                    <div
                      key={tpl.id}
                      data-testid="template-manager-row"
                      className="py-3 px-2 space-y-3 transition-colors hover:bg-zinc-100/50 dark:hover:bg-zinc-800/30"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <AgentAvatar
                            avatar={profileToAvatarConfig({
                              name: tpl.name || 'Template',
                              tier: normTier,
                              avatar: tpl.avatar,
                              expression: tpl.expression,
                              color: tpl.color,
                            })}
                            size="sm"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-[14px] font-semibold text-zinc-900 dark:text-white">
                                {tpl.name}
                              </span>
                              <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800/60 dark:text-zinc-400">
                                {tierLabel(normTier)}
                              </span>
                              {tpl.provider && (
                                <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                                  {tpl.provider}
                                </span>
                              )}
                            </div>
                            {tpl.role && (
                              <p className="mt-0.5 truncate text-[12px] text-zinc-600 dark:text-zinc-300">
                                {tpl.role}
                              </p>
                            )}
                            {tpl.capabilities && tpl.capabilities.length > 0 && (
                              <p className="mt-1 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                                {tpl.capabilities.join(', ')}
                              </p>
                            )}
                            {tpl.system_prompt && (
                              <p className="mt-1 line-clamp-2 text-[12px] text-zinc-500 dark:text-zinc-400">
                                {tpl.system_prompt}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap shrink-0 items-center gap-1.5">
                          <Button
                            type="button"
                            variant="accent"
                            size="sm"
                            data-testid="template-manager-use"
                            onClick={() => onUseTemplate(tpl)}
                          >
                            <UserPlus className="size-3.5" />
                            <span>{tr('Create agent from template', 'สร้าง Agent จากแม่แบบ')}</span>
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            data-testid="template-manager-edit"
                            onClick={() => (isEditing ? closeTemplateEditor() : openEditTemplateEditor(tpl))}
                          >
                            <Settings2 className="size-3.5" />
                            <span>{tr('Edit', 'แก้ไข')}</span>
                          </Button>
                          <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            data-testid="template-manager-delete"
                            onClick={() => void handleDeleteTemplateClick(tpl)}
                          >
                            <Trash2 className="size-3.5" />
                            <span>{tr('Delete', 'ลบ')}</span>
                          </Button>
                        </div>
                      </div>

                      {isEditing && renderTemplateEditor(false)}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

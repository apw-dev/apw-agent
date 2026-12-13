import * as React from 'react';
import {
  Bot,
  Cpu,
  Crown,
  KeyRound,
  Moon,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { Button, cn } from '../framework/primitives';
import type { AgentProfile, ModelsPayload, ProvidersPayload, StatusPayload } from '../lib/api';
import type { LangMode, ThemeMode } from '../types/workspace';
import { AgentAvatar, profileToAvatarConfig } from './AgentAvatar';

export type SettingsTabId = 'ceo' | 'providers' | 'workspace' | 'appearance';

export function SettingsModal({
  open,
  initialTab,
  lang,
  theme,
  version,
  status,
  models,
  providers,
  agents,
  onClose,
  onSetTheme,
  onSetLang,
  onSaveModels,
  onSetLeadAgent,
  onUseBuiltinCEO,
  onBootstrapCEO,
  onManageAgents,
  onRefreshProviders,
  onClearAutoProviders,
  onSaveProvider,
  onDeleteProvider,
  onTrustWorkspace,
  onInitInstructions,
}: {
  open: boolean;
  initialTab: SettingsTabId;
  lang: LangMode;
  theme: ThemeMode;
  version?: string;
  status: StatusPayload | null;
  models: ModelsPayload | null;
  providers: ProvidersPayload | null;
  agents: AgentProfile[];
  onClose: () => void;
  onSetTheme: (t: ThemeMode) => void;
  onSetLang: (l: LangMode) => void;
  onSaveModels: (patch: { lead_agent_id?: string; lead_provider?: string; approval?: string; sandbox_mode?: string }) => Promise<{ ok: boolean; message: string }>;
  onSetLeadAgent: (id: string) => Promise<void>;
  onUseBuiltinCEO?: () => Promise<void>;
  onBootstrapCEO: () => Promise<void>;
  onManageAgents?: () => void;
  onRefreshProviders: () => Promise<void>;
  onClearAutoProviders?: () => Promise<void>;
  onSaveProvider: (payload: { key: string; type: string; endpoint?: string; model: string; api_key?: string }) => Promise<{ ok: boolean; message: string }>;
  onDeleteProvider: (key: string) => Promise<{ ok: boolean; message: string }>;
  onTrustWorkspace: () => Promise<void>;
  onInitInstructions: () => Promise<void>;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const rawVersion = (version ?? status?.version ?? '').trim();
  const versionBadge = !rawVersion
    ? ''
    : rawVersion.toLowerCase() === 'dev'
      ? tr('dev build', 'รุ่นพัฒนา')
      : /^v/i.test(rawVersion)
        ? rawVersion
        : `v${rawVersion}`;
  const versionLabel = versionBadge
    ? tr(`APW version ${versionBadge}`, `เวอร์ชัน APW ${versionBadge}`)
    : '';
  const [tab, setTab] = React.useState<SettingsTabId>(initialTab);

  // Mirror backend EffectiveLeadAgent: explicit lead_agent_id first, then first lead/ceo/lead-tier agent.
  const effectiveLeadAgent = React.useMemo<AgentProfile | undefined>(() => {
    const wantId = (models?.lead_agent_id || '').trim();
    if (wantId) {
      const byId = agents.find((ag) => ag.id === wantId);
      if (byId) return byId;
    }
    return agents.find((ag) => {
      const tier = (ag.tier || '').trim().toLowerCase();
      return Boolean(ag.is_lead) || tier === 'ceo' || tier === 'lead';
    });
  }, [agents, models?.lead_agent_id]);

  const configuredProviderKeys = React.useMemo(
    () => new Set((models?.providers || []).map((p) => p.key)),
    [models?.providers]
  );

  const leadAgentProvider = (effectiveLeadAgent?.provider || '').trim();
  const hasLeadAgentProvider = Boolean(leadAgentProvider);
  const leadAgentProviderConfigured =
    Boolean(models) && hasLeadAgentProvider && configuredProviderKeys.has(leadAgentProvider);
  const leadProviderMismatch =
    Boolean(models) && hasLeadAgentProvider && !leadAgentProviderConfigured;
  const effectiveFallbackProvider = (models?.lead_provider || models?.architect || '').trim();
  const resolvedLeadProvider = leadAgentProviderConfigured
    ? leadAgentProvider
    : (models?.lead_provider || models?.architect || '');

  const [leadProvider, setLeadProvider] = React.useState(resolvedLeadProvider);
  const [approval, setApproval] = React.useState(models?.approval || 'ask');
  const [sandboxMode, setSandboxMode] = React.useState(models?.sandbox_mode || 'off');
  const [savingMsg, setSavingMsg] = React.useState('');

  // Provider creation state
  const [provKey, setProvKey] = React.useState('');
  const [provType, setProvType] = React.useState<'api' | 'openai' | 'local'>('openai');
  const [provModel, setProvModel] = React.useState('');
  const [provEndpoint, setProvEndpoint] = React.useState('');
  const [provApiKey, setProvApiKey] = React.useState('');
  const [showAdvancedProviderFields, setShowAdvancedProviderFields] = React.useState(false);

  const visibleProviders = React.useMemo(
    () => (providers?.providers || []).filter((p) => p.type !== 'mock' && p.key !== 'apw-builtin'),
    [providers?.providers]
  );
  const autoDiscoveredCount = React.useMemo(
    () =>
      visibleProviders.filter(
        (p) =>
          p.key.startsWith('agy:') ||
          p.key.startsWith('claude-sub:') ||
          p.key.startsWith('chatgpt-sub:') ||
          ['agy', 'claude-cli', 'codex-cli'].includes(p.type)
      ).length,
    [visibleProviders]
  );

  const applyPreset = (preset: 'gemini' | 'openai' | 'claude' | 'ollama') => {
    setSavingMsg('');
    if (preset === 'gemini') {
      setProvKey('gemini-api');
      setProvType('openai');
      setProvModel('gemini-2.5-flash');
      setProvEndpoint('https://generativelanguage.googleapis.com/v1beta/openai');
      setShowAdvancedProviderFields(false);
    } else if (preset === 'openai') {
      setProvKey('openai-gpt');
      setProvType('openai');
      setProvModel('gpt-4.1-mini');
      setProvEndpoint('https://api.openai.com/v1');
      setShowAdvancedProviderFields(false);
    } else if (preset === 'claude') {
      setProvKey('claude-api');
      setProvType('api');
      setProvModel('claude-sonnet-4-20250514');
      setProvEndpoint('https://api.anthropic.com');
      setShowAdvancedProviderFields(false);
    } else {
      setProvKey('ollama-local');
      setProvType('local');
      setProvModel('qwen2.5-coder:7b');
      setProvEndpoint('http://127.0.0.1:11434');
      setProvApiKey('');
      setShowAdvancedProviderFields(false);
    }
  };

  React.useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  React.useEffect(() => {
    if (models) {
      setLeadProvider(resolvedLeadProvider);
      setApproval(models.approval || 'ask');
      setSandboxMode(models.sandbox_mode || 'off');
    }
  }, [models, resolvedLeadProvider]);

  if (!open) return null;

  const renderAgentCard = (ag: AgentProfile) => {
    const isLead = effectiveLeadAgent
      ? ag.id === effectiveLeadAgent.id
      : Boolean(ag.is_lead) || (Boolean(models?.lead_agent_id) && ag.id === models?.lead_agent_id);
    return (
      <button
        key={ag.id}
        type="button"
        data-testid={`ceo-agent-card-${ag.id}`}
        onClick={() => void onSetLeadAgent(ag.id)}
        className={cn(
          'flex items-center gap-3 rounded-xl border p-2.5 text-left transition-colors',
          isLead
            ? 'border-sky-500/40 bg-sky-500/10'
            : 'border-zinc-200 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900'
        )}
      >
        <AgentAvatar avatar={profileToAvatarConfig(ag)} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[12px] font-semibold text-zinc-900 dark:text-white">{ag.name}</span>
            {isLead && <Crown className="size-3.5 shrink-0 text-sky-500 dark:text-sky-400" />}
          </div>
          <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
            {ag.provider || tr('Default model', 'โมเดลหลัก')}
          </p>
        </div>
      </button>
    );
  };

  const tabs: Array<{ id: SettingsTabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'ceo', label: tr('CEO & Team Routing', 'หัวหน้าทีม CEO & โหมด'), icon: Crown },
    { id: 'providers', label: tr('Models & Credentials', 'โมเดลและคีย์เชื่อมต่อ'), icon: KeyRound },
    { id: 'workspace', label: tr('Workspace & Policy', 'ความปลอดภัยคลังโค้ด'), icon: ShieldCheck },
    { id: 'appearance', label: tr('Appearance & Language', 'ธีมและภาษา'), icon: Sun },
  ];

  const handleSaveCeoRouting = async () => {
    setSavingMsg('');
    const patch: { lead_provider?: string; approval: string; sandbox_mode: string } = {
      approval,
      sandbox_mode: sandboxMode,
    };
    if (!leadAgentProviderConfigured) {
      patch.lead_provider = leadProvider;
    }
    const res = await onSaveModels(patch);
    setSavingMsg(res.ok ? tr('Saved CEO orchestrator policy.', 'บันทึกการตั้งค่า CEO แล้ว') : res.message);
  };

  const handleAddProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMsg('');
    const res = await onSaveProvider({
      key: provKey.trim(),
      type: provType,
      endpoint: provEndpoint.trim(),
      model: provModel.trim(),
      api_key: provApiKey.trim(),
    });
    if (res.ok) {
      setProvKey('');
      setProvModel('');
      setProvApiKey('');
      setSavingMsg(tr('Provider saved.', 'เพิ่ม Provider สำเร็จ'));
    } else {
      setSavingMsg(res.message);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
      <div className="flex h-[min(640px,90vh)] w-[min(920px,100%)] flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-[#111115]">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <Cpu className="size-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {tr('APW Settings', 'ตั้งค่า APW')}
            </h2>
            {versionBadge && (
              <span
                data-testid="settings-version-badge"
                title={versionLabel}
                aria-label={versionLabel}
                className="select-text rounded-full border border-zinc-200 bg-zinc-100 px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
              >
                {versionBadge}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="grid size-8 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          {/* Left Navigation Rail */}
          <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-zinc-200 bg-zinc-50/70 p-3 sm:w-56 sm:flex-col sm:border-r sm:border-b-0 dark:border-zinc-800 dark:bg-[#0d0d11]">
            {tabs.map((tItem) => {
              const Icon = tItem.icon;
              const active = tab === tItem.id;
              return (
                <button
                  key={tItem.id}
                  type="button"
                  onClick={() => setTab(tItem.id)}
                  className={cn(
                    'flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium whitespace-nowrap transition-colors',
                    active
                      ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                      : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800/60'
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                  <span>{tItem.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Content Pane */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {tab === 'ceo' && (
              <div className="space-y-5">
                <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-900/50">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-100">
                        {tr('Lead / CEO Orchestrator', 'โหมดหัวหน้าทีม CEO (แทนที่ 2-Brain เดิม)')}
                      </h3>
                      <p className="mt-1 text-[12px] text-zinc-600 dark:text-zinc-300">
                        {tr(
                          'A single Lead/CEO agent plans tasks, consults teammates, auto-hires specialists on demand, and loops verification until green.',
                          'ใช้ Agent หัวหน้าทีม (CEO) วางแผน คุยปรึกษาสมาชิก จ้าง Agent เฉพาะงานชั่วคราวเพิ่ม และรัน Verify/แก้ซ้ำอัตโนมัติจนงานผ่าน'
                        )}
                      </p>
                    </div>
                    {agents.length === 0 && (
                      <Button variant="accent" size="sm" onClick={() => void onBootstrapCEO()}>
                        {tr('Create CEO', 'สร้าง CEO')}
                      </Button>
                    )}
                  </div>
                </div>

                {/* Pick Lead CEO from Agent Roster */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[12px] font-semibold text-zinc-700 dark:text-zinc-200">
                      {tr('Active CEO / Lead Agent', 'เลือก Agent ที่เป็นหัวหน้าทีม (CEO)')}
                    </p>
                    <button
                      type="button"
                      data-testid="settings-manage-agents-link"
                      onClick={() => {
                        onClose();
                        onManageAgents?.();
                      }}
                      className="text-[12px] font-medium text-sky-500 hover:text-sky-400 hover:underline"
                    >
                      {tr('Manage agents…', 'จัดการ Agent…')}
                    </button>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      data-testid="ceo-builtin-card"
                      aria-pressed={!effectiveLeadAgent}
                      onClick={() => void onUseBuiltinCEO?.()}
                      className={cn(
                        'flex items-center gap-3 rounded-xl border p-2.5 text-left transition-colors',
                        !effectiveLeadAgent
                          ? 'border-sky-500/40 bg-sky-500/10'
                          : 'border-zinc-200 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900'
                      )}
                    >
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
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[12px] font-semibold text-zinc-900 dark:text-white">
                            {tr('Built-in CEO Orchestrator', 'CEO ของระบบ (CEO Orchestrator)')}
                          </span>
                          {!effectiveLeadAgent && <Crown className="size-3.5 shrink-0 text-sky-500 dark:text-sky-400" />}
                        </div>
                        <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                          {tr('Uses the primary CEO model below', 'ใช้โมเดลหลักของ CEO ด้านล่าง')}
                        </p>
                      </div>
                    </button>
                    {agents.map(renderAgentCard)}
                  </div>
                </div>

                {leadProviderMismatch && (
                  <div
                    data-testid="ceo-provider-mismatch"
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-700 dark:text-amber-300"
                  >
                    <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
                    <span>
                      {tr(
                        `This agent's model "${leadAgentProvider}" is not a configured provider, so the CEO actually runs on "${effectiveFallbackProvider || 'default'}".`,
                        `โมเดลของ agent นี้ "${leadAgentProvider}" ไม่อยู่ในรายการ provider ระบบเลยใช้ "${effectiveFallbackProvider || 'ค่าเริ่มต้น'}" แทน`
                      )}
                    </span>
                  </div>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="ceo-primary-model-select"
                      className="block text-xs font-medium text-zinc-600 dark:text-zinc-300"
                    >
                      {tr('Primary CEO Model', 'โมเดลหลักของ CEO')}
                    </label>
                    <select
                      id="ceo-primary-model-select"
                      value={leadProvider}
                      disabled={leadAgentProviderConfigured}
                      onChange={(e) => setLeadProvider(e.target.value)}
                      className={cn(
                        'mt-1.5 h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100',
                        leadAgentProviderConfigured && 'cursor-not-allowed opacity-60'
                      )}
                    >
                      {(models?.providers || []).map((p) => (
                        <option key={p.key} value={p.key}>
                          {p.key} ({p.model || p.type})
                        </option>
                      ))}
                    </select>
                    {leadAgentProviderConfigured && effectiveLeadAgent && (
                      <p
                        data-testid="ceo-provider-from-agent"
                        className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400"
                      >
                        {tr(
                          `Set by lead agent "${effectiveLeadAgent.name}". Change that agent's model to switch.`,
                          `ตั้งตามโมเดลของ agent หัวหน้าทีม "${effectiveLeadAgent.name}" — เปลี่ยนที่ตัว agent ถ้าจะสลับ`
                        )}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="ceo-approval-mode-select"
                      className="block text-xs font-medium text-zinc-600 dark:text-zinc-300"
                    >
                      {tr('Task Approval Mode', 'โหมดการอนุมัติและApply')}
                    </label>
                    <select
                      id="ceo-approval-mode-select"
                      value={approval}
                      onChange={(e) => setApproval(e.target.value)}
                      className="mt-1.5 h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    >
                      <option value="ask">{tr('Verify in worktree, ask before Apply', 'แก้และ Verify อัตโนมัติใน worktree แล้วรอคุณกด Apply')}</option>
                      <option value="auto">{tr('Full Auto (Verify & Apply when green)', 'Auto เต็มรูปแบบ (Apply ทันทีเมื่อ Verify ผ่าน)')}</option>
                      <option value="plan">{tr('Plan & Preview only', 'วางแผนและพรีวิวอย่างเดียว')}</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2">
                  <span className="text-[12px] text-zinc-600 dark:text-zinc-300">{savingMsg}</span>
                  <Button variant="accent" size="sm" onClick={() => void handleSaveCeoRouting()}>
                    {tr('Save Orchestrator Policy', 'บันทึกนโยบาย CEO')}
                  </Button>
                </div>
              </div>
            )}

            {tab === 'providers' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                      {tr('AI Models & API Keys', 'โมเดลและคีย์เชื่อมต่อ AI')}
                    </h3>
                    <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                      {tr(
                        'Only providers you add appear here — nothing is auto-imported by default.',
                        'แสดงเฉพาะโมเดลที่คุณเลือกเพิ่มเอง ไม่ดึงบัญชีอัตโนมัติ เพื่อให้ตั้งค่าได้ง่ายและสะอาด'
                      )}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {autoDiscoveredCount > 0 && onClearAutoProviders && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void onClearAutoProviders()}
                      >
                        <Trash2 className="size-3.5 text-rose-400" />
                        <span>{tr(`Clear ${autoDiscoveredCount} Auto`, `ล้างโมเดล Auto (${autoDiscoveredCount})`)}</span>
                      </Button>
                    )}
                    <Button variant="secondary" size="sm" onClick={() => void onRefreshProviders()}>
                      <RefreshCw className="size-3.5" />
                      <span>{tr('Scan Local CLI (Optional)', 'สแกน CLI ในเครื่อง (ขั้นสูง)')}</span>
                    </Button>
                  </div>
                </div>

                {/* Friendly list or clean empty state */}
                {visibleProviders.length === 0 ? (
                  <div className="rounded-xl border border-sky-500/20 bg-sky-500/[0.06] p-4 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                    <p className="font-semibold text-zinc-900 dark:text-white">
                      {tr('No API Key added yet (Optional)', 'ยังไม่ได้เพิ่ม API Key (ไม่บังคับ)')}
                    </p>
                    <p className="mt-1 text-zinc-600 dark:text-zinc-400">
                      {tr(
                        'If you use APW with Gemini on the web (MCP), you do not need any API key here. To chat directly inside APW, pick a 1-click preset below.',
                        'หากใช้งานผ่าน Gemini บนเว็บ (เมนู เชื่อมต่อ Gemini) สามารถใช้ฟรีได้ทันทีโดยไม่ต้องใส่ API Key แต่ถ้าต้องการแชทตรงในแอป เลือกผู้ให้บริการด้านล่างได้เลยครับ'
                      )}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {visibleProviders.map((p) => (
                      <div
                        key={p.key}
                        className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-zinc-50/70 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/60"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                            {p.key} <span className="ml-1 font-mono font-normal text-zinc-500">[{p.type}]</span>
                          </p>
                          <p className="truncate font-mono text-[11px] text-zinc-500">
                            {p.model} {p.credential_masked ? `· key ${p.credential_masked}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void onDeleteProvider(p.key)}
                          className="rounded-lg p-1.5 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-400"
                          title={tr('Remove provider', 'ลบออก')}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* 1-Click Quick Setup Presets */}
                <form onSubmit={handleAddProvider} className="space-y-3.5 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      {tr('Quick Setup — Choose a provider', 'ตั้งค่าง่ายๆ — เลือกผู้ให้บริการ AI')}
                    </p>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {[
                        { id: 'gemini' as const, name: 'Google Gemini', sub: 'API Key' },
                        { id: 'openai' as const, name: 'OpenAI', sub: 'GPT-4.1' },
                        { id: 'claude' as const, name: 'Anthropic', sub: 'Claude' },
                        { id: 'ollama' as const, name: 'Ollama', sub: tr('Local Free', 'ฟรีบนเครื่อง') },
                      ].map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => applyPreset(item.id)}
                          className={cn(
                            'rounded-xl border px-3 py-2 text-left transition-colors',
                            (item.id === 'gemini' && provKey === 'gemini-api') ||
                              (item.id === 'openai' && provKey === 'openai-gpt') ||
                              (item.id === 'claude' && provKey === 'claude-api') ||
                              (item.id === 'ollama' && provKey === 'ollama-local')
                              ? 'border-sky-500/60 bg-sky-500/10 text-sky-600 dark:text-sky-300'
                              : 'border-zinc-200 bg-zinc-50/70 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900/60 dark:hover:bg-zinc-800'
                          )}
                        >
                          <p className="text-xs font-semibold">{item.name}</p>
                          <p className="text-[10.5px] text-zinc-500 dark:text-zinc-400">{item.sub}</p>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <input
                      value={provKey}
                      onChange={(e) => setProvKey(e.target.value)}
                      placeholder={tr('Name (e.g. gemini-api, my-openai)', 'ตั้งชื่อเรียก (เช่น gemini-api)')}
                      className="h-9 rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                    />
                    <input
                      value={provModel}
                      onChange={(e) => setProvModel(e.target.value)}
                      placeholder={tr('Model (e.g. gemini-2.5-flash, gpt-4.1-mini)', 'ชื่อโมเดล (เช่น gemini-2.5-flash)')}
                      className="h-9 rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                    />
                    {provType !== 'local' && (
                      <input
                        type="password"
                        value={provApiKey}
                        onChange={(e) => setProvApiKey(e.target.value)}
                        placeholder={tr('Paste your API Key here', 'วาง API Key ที่นี่')}
                        className="h-9 rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-xs sm:col-span-2 dark:border-zinc-700 dark:bg-zinc-950"
                      />
                    )}
                  </div>

                  <div>
                    <button
                      type="button"
                      onClick={() => setShowAdvancedProviderFields((v) => !v)}
                      className="text-[11px] font-medium text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                    >
                      {showAdvancedProviderFields
                        ? tr('▾ Hide Endpoint & Protocol', '▾ ซ่อนการตั้งค่า Endpoint / โปรโตคอล')
                        : tr('▸ Custom Endpoint / Protocol (Optional)', '▸ ตั้งค่า Endpoint / โปรโตคอลเอง (ขั้นสูง)')}
                    </button>
                    {showAdvancedProviderFields && (
                      <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
                        <select
                          value={provType}
                          onChange={(e) => setProvType(e.target.value as 'api' | 'openai' | 'local')}
                          className="h-9 rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                        >
                          <option value="openai">OpenAI-Compatible API (Gemini / OpenAI / Groq)</option>
                          <option value="api">Anthropic Messages API (Claude)</option>
                          <option value="local">Local Ollama / vLLM</option>
                        </select>
                        <input
                          value={provEndpoint}
                          onChange={(e) => setProvEndpoint(e.target.value)}
                          placeholder="Endpoint URL (optional)"
                          className="h-9 rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                        />
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[12px] text-zinc-600 dark:text-zinc-300">{savingMsg}</span>
                    <Button type="submit" variant="accent" size="sm">
                      <Plus className="size-3.5" />
                      <span>{tr('Save & Use', 'บันทึกและใช้งาน')}</span>
                    </Button>
                  </div>
                </form>
              </div>
            )}

            {tab === 'workspace' && (
              <div className="space-y-4">
                <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                  <p className="text-xs font-semibold text-zinc-900 dark:text-white">
                    {tr('Repository Trust Status', 'สถานะสิทธิ์รันคำสั่งในโฟลเดอร์งาน')}
                  </p>
                  <p className="mt-1 font-mono text-xs text-zinc-500">{status?.workspace || '.'}</p>
                  <div className="mt-3 flex items-center gap-3">
                    {status?.trusted ? (
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-zinc-700 dark:text-zinc-300">
                        <ShieldCheck className="size-3.5 text-emerald-500 dark:text-emerald-400" />
                        <span>{tr('Trusted · Build & Verify Enabled', 'เชื่อถือแล้ว · รัน Build & Verify ได้')}</span>
                      </span>
                    ) : (
                      <Button variant="accent" size="sm" onClick={() => void onTrustWorkspace()}>
                        <ShieldCheck className="size-3.5" />
                        <span>{tr('Trust Workspace for Verification', 'เชื่อถือโฟลเดอร์นี้เพื่อให้ CEO รันเทสต์')}</span>
                      </Button>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-zinc-900 dark:text-white">
                        {tr('Workspace Instructions (APW.md)', 'ไฟล์กฎประจำโปรเจกต์ (APW.md)')}
                      </p>
                      <p className="mt-1 text-xs text-zinc-500">
                        {status?.instructions_loaded
                          ? `${status.instructions_path} (${status.instructions_lines} lines)`
                          : tr('No APW.md yet in this repository.', 'ยังไม่มีไฟล์ APW.md ในคลังโค้ดนี้')}
                      </p>
                    </div>
                    {!status?.instructions_loaded && (
                      <Button variant="secondary" size="sm" onClick={() => void onInitInstructions()}>
                        <Bot className="size-3.5" />
                        <span>{tr('Create APW.md', 'สร้าง APW.md')}</span>
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {tab === 'appearance' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                  <div>
                    <p className="text-sm font-medium text-zinc-900 dark:text-white">{tr('Theme', 'ธีมหน้าจอ')}</p>
                    <p className="text-xs text-zinc-500">{tr('Dark Studio or Crisp Light Paper', 'โหมดมืด Dark Studio หรือโหมดสว่าง')}</p>
                  </div>
                  <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-100 p-1 dark:border-zinc-800 dark:bg-zinc-900">
                    <button
                      type="button"
                      onClick={() => onSetTheme('dark')}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium',
                        theme === 'dark' ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white' : 'text-zinc-500'
                      )}
                    >
                      <Moon className="size-3.5" />
                      <span>Dark</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSetTheme('light')}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium',
                        theme === 'light' ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white' : 'text-zinc-500'
                      )}
                    >
                      <Sun className="size-3.5" />
                      <span>Light</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                  <div>
                    <p className="text-sm font-medium text-zinc-900 dark:text-white">{tr('Interface Language', 'ภาษาหน้าจอ')}</p>
                    <p className="text-xs text-zinc-500">ไทย / English</p>
                  </div>
                  <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-100 p-1 dark:border-zinc-800 dark:bg-zinc-900">
                    <button
                      type="button"
                      onClick={() => onSetLang('th')}
                      className={cn(
                        'rounded-md px-3 py-1.5 text-xs font-medium',
                        lang === 'th' ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white' : 'text-zinc-500'
                      )}
                    >
                      ภาษาไทย
                    </button>
                    <button
                      type="button"
                      onClick={() => onSetLang('en')}
                      className={cn(
                        'rounded-md px-3 py-1.5 text-xs font-medium',
                        lang === 'en' ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white' : 'text-zinc-500'
                      )}
                    >
                      English
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

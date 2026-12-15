import * as React from 'react';
import {
  Bot,
  ChevronDown,
  Cpu,
  Crown,
  ExternalLink,
  KeyRound,
  Loader2,
  Moon,
  PlugZap,
  Plus,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Trash2,
} from 'lucide-react';
import { Button, SegmentedControl, cn } from '../framework/primitives';
import {
  testProvider,
  type AgentProfile,
  type MCPStatusPayload,
  type ModelsPayload,
  type ProviderTestRequest,
  type ProviderTestResponse,
  type ProvidersPayload,
  type StatusPayload,
} from '../lib/api';
import { formatUpdateError, type UpdateState } from '../lib/shell';
import { formatClock, formatLocalDate } from '../lib/time';
import type { LangMode, ThemeMode } from '../types/workspace';
import { AgentAvatar, profileToAvatarConfig } from './AgentAvatar';

export type SettingsSectionId =
  | 'general'
  | 'appearance'
  | 'providers'
  | 'team'
  | 'mcp'
  | 'machine';

export type SettingsTabId = SettingsSectionId | 'ceo' | 'workspace';

export function resolveSettingsSection(tab?: SettingsTabId): SettingsSectionId {
  switch (tab) {
    case 'general':
    case 'appearance':
    case 'providers':
    case 'team':
    case 'mcp':
    case 'machine':
      return tab;
    case 'ceo':
      return 'team';
    case 'workspace':
      return 'machine';
    default:
      return 'general';
  }
}

export type PresetId =
  | 'gemini'
  | 'openai'
  | 'claude'
  | 'nvidia'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'ollama'
  | 'custom';

interface ProviderPresetDef {
  id: Exclude<PresetId, 'custom'>;
  key: string;
  name: string;
  type: 'api' | 'openai' | 'local';
  endpoint: string;
  model: string;
  subEn: string;
  subTh: string;
}

const PROVIDER_PRESETS: readonly ProviderPresetDef[] = [
  {
    id: 'gemini',
    key: 'gemini-api',
    name: 'Google Gemini',
    type: 'openai',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-flash',
    subEn: 'API key · Gemini',
    subTh: 'ต้องมี API key · Gemini',
  },
  {
    id: 'openai',
    key: 'openai-gpt',
    name: 'OpenAI',
    type: 'openai',
    endpoint: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    subEn: 'GPT-4.1 · API key',
    subTh: 'GPT · ต้องมี API key',
  },
  {
    id: 'claude',
    key: 'claude-api',
    name: 'Anthropic Claude',
    type: 'api',
    endpoint: 'https://api.anthropic.com',
    model: 'claude-sonnet-5-5',
    subEn: 'Claude · API key',
    subTh: 'Claude · ต้องมี API key',
  },
  {
    id: 'nvidia',
    key: 'nvidia-api',
    name: 'NVIDIA',
    type: 'openai',
    endpoint: 'https://integrate.api.nvidia.com/v1',
    model: '',
    subEn: 'Many free models · API key',
    subTh: 'รุ่นฟรีหลายตัว · ต้องมี API key',
  },
  {
    id: 'openrouter',
    key: 'openrouter-api',
    name: 'OpenRouter',
    type: 'openai',
    endpoint: 'https://openrouter.ai/api/v1',
    model: '',
    subEn: 'Multi-model · API key',
    subTh: 'รวมหลายค่าย · ต้องมี API key',
  },
  {
    id: 'groq',
    key: 'groq-api',
    name: 'Groq',
    type: 'openai',
    endpoint: 'https://api.groq.com/openai/v1',
    model: '',
    subEn: 'Fast LPU · API key',
    subTh: 'ประมวลผลเร็ว · ต้องมี API key',
  },
  {
    id: 'deepseek',
    key: 'deepseek-api',
    name: 'DeepSeek',
    type: 'openai',
    endpoint: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    subEn: 'DeepSeek · API key',
    subTh: 'DeepSeek · ต้องมี API key',
  },
  {
    id: 'ollama',
    key: 'ollama-local',
    name: 'Ollama',
    type: 'local',
    endpoint: 'http://127.0.0.1:11434',
    model: 'qwen2.5-coder:7b',
    subEn: 'Local Free',
    subTh: 'ฟรีบนเครื่อง',
  },
];

export interface SettingsViewProps {
  initialTab?: SettingsTabId;
  lang: LangMode;
  theme: ThemeMode;
  version?: string;
  status: StatusPayload | null;
  models: ModelsPayload | null;
  providers: ProvidersPayload | null;
  mcp?: MCPStatusPayload | null;
  agents: AgentProfile[];
  escDisabled?: boolean;
  onClose: () => void;
  onBack?: () => void;
  onSelectTab?: (section: SettingsSectionId) => void;
  onSetTheme: (t: ThemeMode) => void;
  onSetLang: (l: LangMode) => void;
  onSaveModels: (patch: {
    lead_agent_id?: string;
    lead_provider?: string;
    approval?: string;
    sandbox_mode?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  onSetLeadAgent: (id: string) => Promise<void>;
  onUseBuiltinCEO?: () => Promise<void>;
  onBootstrapCEO: () => Promise<void>;
  onManageAgents?: () => void;
  onOpenMCP?: () => void;
  onRefreshProviders: () => Promise<void>;
  onClearAutoProviders?: () => Promise<void>;
  onSaveProvider: (payload: {
    key: string;
    type: string;
    endpoint?: string;
    model: string;
    api_key?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  onDeleteProvider: (key: string) => Promise<{ ok: boolean; message: string }>;
  onTestProvider?: (payload: ProviderTestRequest) => Promise<ProviderTestResponse>;
  onTrustWorkspace: () => Promise<void>;
  onInitInstructions: () => Promise<void>;
  onOpenInstructions?: (path: string) => Promise<void> | void;
  updateState?: UpdateState | null;
  onCheckForUpdate?: () => Promise<void> | void;
  onDownloadUpdate?: () => Promise<void> | void;
  onCancelDownload?: () => Promise<void> | void;
  onInstallUpdate?: () => Promise<void> | void;
  onSetUpdateAutoCheck?: (on: boolean) => Promise<void> | void;
  onOpenReleasePage?: () => Promise<void> | void;
  onOpenWhatsNew?: () => void;
}

function formatUpdateCheckedAt(raw: string | undefined, lang: LangMode): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return lang === 'th' ? 'ยังไม่เคยตรวจ' : 'Never';
  }
  const dateLabel = formatLocalDate(trimmed, lang);
  if (!dateLabel) {
    return trimmed;
  }
  const clock = formatClock(trimmed);
  return clock ? `${dateLabel} ${clock}` : dateLabel;
}

export function SettingsView({
  initialTab = 'general',
  lang,
  theme,
  version,
  status,
  models,
  providers,
  mcp = null,
  agents,
  escDisabled = false,
  onClose,
  onBack,
  onSelectTab,
  onSetTheme,
  onSetLang,
  onSaveModels,
  onSetLeadAgent,
  onUseBuiltinCEO,
  onBootstrapCEO,
  onManageAgents,
  onOpenMCP,
  onRefreshProviders,
  onClearAutoProviders,
  onSaveProvider,
  onDeleteProvider,
  onTestProvider,
  onTrustWorkspace,
  onInitInstructions,
  onOpenInstructions,
  updateState = null,
  onCheckForUpdate,
  onDownloadUpdate,
  onCancelDownload,
  onInstallUpdate,
  onSetUpdateAutoCheck,
  onOpenReleasePage,
  onOpenWhatsNew,
}: SettingsViewProps) {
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

  const [tab, setTab] = React.useState<SettingsSectionId>(() => resolveSettingsSection(initialTab));

  const handleBack = React.useCallback(() => {
    if (onBack) onBack();
    else onClose();
  }, [onBack, onClose]);

  const selectSection = React.useCallback(
    (next: SettingsSectionId) => {
      setTab(next);
      onSelectTab?.(next);
    },
    [onSelectTab]
  );

  React.useEffect(() => {
    setTab(resolveSettingsSection(initialTab));
  }, [initialTab]);

  React.useEffect(() => {
    if (escDisabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleBack();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [escDisabled, handleBack]);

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
  const [defaultProvider, setDefaultProvider] = React.useState(effectiveFallbackProvider);
  const [approval, setApproval] = React.useState(models?.approval || 'ask');
  const [sandboxMode, setSandboxMode] = React.useState(models?.sandbox_mode || 'off');
  const [savingMsg, setSavingMsg] = React.useState('');
  const [generalMsg, setGeneralMsg] = React.useState('');
  const [providerMsg, setProviderMsg] = React.useState('');

  // Provider creation state
  const [provKey, setProvKey] = React.useState('');
  const [provType, setProvType] = React.useState<'api' | 'openai' | 'local'>('openai');
  const [provModel, setProvModel] = React.useState('');
  const [provEndpoint, setProvEndpoint] = React.useState('');
  const [provApiKey, setProvApiKey] = React.useState('');
  const [showAdvancedProviderFields, setShowAdvancedProviderFields] = React.useState(false);
  const [selectedPreset, setSelectedPreset] = React.useState<PresetId | null>(null);
  const [testingProvider, setTestingProvider] = React.useState(false);
  const [providerTestResult, setProviderTestResult] = React.useState<ProviderTestResponse | null>(null);
  const [testedModels, setTestedModels] = React.useState<string[]>([]);
  const [modelDropdownOpen, setModelDropdownOpen] = React.useState(false);
  const [modelFilterActive, setModelFilterActive] = React.useState(false);
  const [savedTestBusyKey, setSavedTestBusyKey] = React.useState<string | null>(null);
  const [savedTestResults, setSavedTestResults] = React.useState<Record<string, ProviderTestResponse>>({});
  const modelComboRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!modelDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (modelComboRef.current && !modelComboRef.current.contains(e.target as Node)) {
        setModelDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [modelDropdownOpen]);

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

  const applyPreset = (presetId: PresetId) => {
    const presetChanged = selectedPreset !== presetId;
    setProviderMsg('');
    setSelectedPreset(presetId);

    if (!presetChanged) {
      setShowAdvancedProviderFields(presetId === 'custom');
      return;
    }

    setProvApiKey('');
    setProviderTestResult(null);
    setTestedModels([]);
    setModelDropdownOpen(false);
    setModelFilterActive(false);

    if (presetId === 'custom') {
      setShowAdvancedProviderFields(true);
      if (PROVIDER_PRESETS.some((p) => p.key === provKey)) {
        setProvKey('');
        setProvModel('');
        setProvEndpoint('');
        setProvType('openai');
      }
      return;
    }

    const preset = PROVIDER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setProvKey(preset.key);
    setProvType(preset.type);
    setProvModel(preset.model);
    setProvEndpoint(preset.endpoint);
    setShowAdvancedProviderFields(false);
  };

  const executeProviderTest = async (
    payload: ProviderTestRequest
  ): Promise<ProviderTestResponse> => {
    if (onTestProvider) {
      return onTestProvider(payload);
    }
    const res = await testProvider(payload);
    if (res.data) {
      return res.data;
    }
    const errorCode =
      res.status === 401 || res.status === 403
        ? 'unauthorized'
        : res.status === 404
          ? 'not_found'
          : res.status === 408 || res.status === 504
            ? 'timeout'
            : res.status === 0
              ? 'network'
              : 'bad_response';
    return {
      ok: false,
      latency_ms: 0,
      models: [],
      error: res.message,
      error_code: errorCode,
    };
  };

  const formatProviderTestOutcome = (
    res: ProviderTestResponse
  ): { ok: boolean; text: string } => {
    if (res.ok) {
      const count = Array.isArray(res.models) ? res.models.length : 0;
      return {
        ok: true,
        text: tr(
          `Connected · ${res.latency_ms} ms · ${count} models`,
          `เชื่อมต่อได้ · ${res.latency_ms} ms · ${count} โมเดล`
        ),
      };
    }
    switch (res.error_code) {
      case 'unauthorized':
        return {
          ok: false,
          text: tr('Invalid API key or insufficient permissions', 'API key ไม่ถูกต้องหรือไม่มีสิทธิ์'),
        };
      case 'not_found':
        return {
          ok: false,
          text: tr('Endpoint not found — verify URL', 'ไม่พบ endpoint นี้ ตรวจ URL'),
        };
      case 'timeout':
        return {
          ok: false,
          text: tr('Connection timed out', 'เชื่อมต่อไม่ทันเวลา'),
        };
      case 'network':
        return {
          ok: false,
          text: tr('Cannot reach network', 'ต่อเครือข่ายไม่ได้'),
        };
      default: {
        const detail = (res.error || '').trim();
        return {
          ok: false,
          text: detail
            ? tr(`Provider error: ${detail}`, `ผู้ให้บริการตอบกลับผิดพลาด: ${detail}`)
            : tr('Invalid provider response', 'ผู้ให้บริการตอบกลับไม่ถูกต้อง'),
        };
      }
    }
  };

  const handleTestFormProvider = async () => {
    if (testingProvider) return;
    setTestingProvider(true);
    setProviderTestResult(null);
    const trimmedKey = provKey.trim();
    const matchesSaved = Boolean(
      trimmedKey && visibleProviders.some((p) => p.key === trimmedKey)
    );
    const payload: ProviderTestRequest = {
      type: provType,
      endpoint: provEndpoint.trim(),
      model: provModel.trim(),
    };
    if (provApiKey.trim()) {
      payload.api_key = provApiKey.trim();
    } else if (matchesSaved) {
      payload.provider_key = trimmedKey;
    }

    try {
      const result = await executeProviderTest(payload);
      setProviderTestResult(result);
      const nextModels = result.ok && Array.isArray(result.models) ? result.models : [];
      setTestedModels(nextModels);
      setModelFilterActive(false);
      setModelDropdownOpen(nextModels.length > 0);
    } finally {
      setTestingProvider(false);
    }
  };

  const handleTestSavedProvider = async (providerKey: string) => {
    if (savedTestBusyKey === providerKey) return;
    setSavedTestBusyKey(providerKey);
    try {
      const result = await executeProviderTest({ provider_key: providerKey });
      setSavedTestResults((prev) => ({ ...prev, [providerKey]: result }));
    } finally {
      setSavedTestBusyKey((prev) => (prev === providerKey ? null : prev));
    }
  };

  const hasFetchedModels = testedModels.length > 0;
  const normalizedModelInput = provModel.trim();
  const filteredModels = React.useMemo(() => {
    if (!hasFetchedModels) return [];
    if (!modelFilterActive || !normalizedModelInput) return testedModels;
    const needle = normalizedModelInput.toLowerCase();
    return testedModels.filter((m) => m.toLowerCase().includes(needle));
  }, [hasFetchedModels, modelFilterActive, normalizedModelInput, testedModels]);

  const showModelNotFoundWarning = Boolean(
    providerTestResult?.ok &&
      normalizedModelInput !== '' &&
      (hasFetchedModels
        ? !testedModels.includes(normalizedModelInput)
        : providerTestResult.model_found === false)
  );

  React.useEffect(() => {
    if (models) {
      setLeadProvider(resolvedLeadProvider);
      setDefaultProvider(effectiveFallbackProvider);
      setApproval(models.approval || 'ask');
      setSandboxMode(models.sandbox_mode || 'off');
    }
  }, [models, resolvedLeadProvider, effectiveFallbackProvider]);

  const handleSaveDefaultModel = async (nextProvider: string) => {
    setGeneralMsg('');
    setDefaultProvider(nextProvider);
    const res = await onSaveModels({
      lead_provider: nextProvider,
      approval,
      sandbox_mode: sandboxMode,
    });
    setGeneralMsg(res.ok ? tr('Settings saved.', 'บันทึกการตั้งค่าแล้ว') : res.message);
  };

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
    setProviderMsg('');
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
      setTestedModels([]);
      setProviderTestResult(null);
      setModelDropdownOpen(false);
      setModelFilterActive(false);
      setSelectedPreset(null);
      setProviderMsg(tr('Provider saved.', 'เพิ่ม Provider สำเร็จ'));
    } else {
      setProviderMsg(res.message);
    }
  };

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
          'flex items-center gap-3 rounded-xl border p-3 text-left transition-colors',
          isLead
            ? 'border-sky-500/40 bg-sky-500/10'
            : 'border-zinc-200 hover:bg-zinc-100/60 dark:border-zinc-800 dark:hover:bg-zinc-900'
        )}
      >
        <AgentAvatar avatar={profileToAvatarConfig(ag)} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[0.8125rem] font-semibold text-zinc-900 dark:text-white">
              {ag.name}
            </span>
            {isLead && <Crown className="size-3.5 shrink-0 text-sky-500 dark:text-sky-400" />}
          </div>
          <p className="truncate text-[0.75rem] text-zinc-500 dark:text-zinc-400">
            {ag.provider || tr('Default model', 'โมเดลหลัก')}
          </p>
        </div>
      </button>
    );
  };

  const navItems: Array<{
    id: SettingsSectionId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'general', label: tr('General', 'ทั่วไป'), icon: Settings2 },
    { id: 'appearance', label: tr('Appearance', 'หน้าตา'), icon: Sun },
    { id: 'providers', label: tr('AI providers', 'ผู้ให้บริการ AI'), icon: KeyRound },
    { id: 'team', label: tr('CEO & team', 'CEO & ทีม'), icon: Crown },
    { id: 'mcp', label: 'MCP', icon: PlugZap },
    { id: 'machine', label: tr('This machine', 'เครื่องนี้'), icon: Cpu },
  ];

  const cardClass =
    'overflow-hidden rounded-2xl border border-zinc-200/80 bg-zinc-50/40 divide-y divide-zinc-200/70 dark:border-zinc-800/80 dark:bg-zinc-900/35 dark:divide-zinc-800/70';
  const rowClass =
    'flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4';
  const rowTextClass = 'min-w-[200px] flex-1';
  const selectWrapClass = 'w-full sm:w-auto sm:min-w-[320px] max-w-full';
  const selectClass =
    'h-9 w-full min-w-0 rounded-lg border border-zinc-200 bg-white px-3 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-60';
  const rowTitleClass = 'text-[15px] font-semibold leading-snug text-zinc-900 dark:text-zinc-100';
  const rowDescClass = 'mt-0.5 text-[13.5px] leading-snug text-zinc-500 dark:text-zinc-400';

  const mcpPublicURL = (mcp?.tunnel_url || mcp?.custom_public_url || '').trim();

  return (
    <div
      data-testid="settings-view"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-white md:flex-row dark:bg-[#0c0c0f]"
    >
      {/* Left Navigation Column (~220px) */}
      <aside className="flex shrink-0 flex-col gap-3 border-b border-zinc-200/80 bg-zinc-50/70 p-4 md:w-[220px] md:border-r md:border-b-0 dark:border-zinc-800/80 dark:bg-[#0d0d11]">
        <button
          type="button"
          data-testid="settings-back-btn"
          onClick={handleBack}
          className="inline-flex w-fit items-center gap-1.5 rounded-lg px-2 py-1 text-[0.8125rem] font-medium text-zinc-600 transition-colors hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100"
        >
          {tr('← Back', '← กลับ')}
        </button>

        <h1 className="px-2 text-[1.125rem] font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
          {tr('Settings', 'ตั้งค่า')}
        </h1>

        <nav
          aria-label={tr('Settings sections', 'หมวดหมู่ตั้งค่า')}
          className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`settings-nav-${item.id}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => selectSection(item.id)}
                className={cn(
                  'flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[0.875rem] font-medium whitespace-nowrap transition-colors',
                  active
                    ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                    : 'text-zinc-600 hover:bg-zinc-200/50 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/60 dark:hover:text-zinc-100'
                )}
              >
                <Icon className="size-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Right Scrollable Content (~760px max width) */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8 sm:px-10">
        <div className="mx-auto w-full max-w-[760px] space-y-6">
          {tab === 'general' && (
            <div data-testid="settings-section-general" className="space-y-5">
              <header className="space-y-1">
                <h2 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                  {tr('General', 'ทั่วไป')}
                </h2>
                <p className="text-[14px] text-zinc-500 dark:text-zinc-400">
                  {tr(
                    'Default fallback model used across workspaces.',
                    'ตั้งค่าโมเดลเริ่มต้นสำหรับพื้นที่ทำงานเมื่อไม่ได้ระบุโมเดลเฉพาะไว้'
                  )}
                </p>
              </header>

              <section className={cardClass}>
                <div className={rowClass}>
                  <div className={rowTextClass}>
                    <label htmlFor="settings-default-model-select" className={rowTitleClass}>
                      {tr('Default model', 'โมเดลเริ่มต้น')}
                    </label>
                    <p className={rowDescClass}>
                      {tr(
                        'Fallback model used across workspaces when no agent model overrides it.',
                        'โมเดลหลักที่ใช้เป็นค่าเริ่มต้นเมื่อ Agent ไม่ได้ระบุโมเดลเฉพาะไว้'
                      )}
                    </p>
                  </div>
                  <div className={selectWrapClass}>
                    <select
                      id="settings-default-model-select"
                      data-testid="settings-default-model-select"
                      value={defaultProvider}
                      disabled={!(models?.providers || []).length}
                      onChange={(e) => void handleSaveDefaultModel(e.target.value)}
                      className={selectClass}
                    >
                      {!(models?.providers || []).length && (
                        <option value="">
                          {tr('No providers configured', 'ยังไม่มีผู้ให้บริการที่ตั้งค่าไว้')}
                        </option>
                      )}
                      {(models?.providers || []).map((p) => (
                        <option key={p.key} value={p.key}>
                          {p.key} ({p.model || p.type})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </section>

              {generalMsg && (
                <p className="text-[13px] text-zinc-600 dark:text-zinc-300">{generalMsg}</p>
              )}
            </div>
          )}

          {tab === 'appearance' && (
            <div data-testid="settings-section-appearance" className="space-y-5">
              <header className="space-y-1">
                <h2 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                  {tr('Appearance', 'หน้าตา')}
                </h2>
                <p className="text-[14px] text-zinc-500 dark:text-zinc-400">
                  {tr(
                    'Choose light or dark studio surfaces and your preferred UI language.',
                    'เลือกโทนสีของหน้าจอและภาษาสำหรับเมนูและการแจ้งเตือน'
                  )}
                </p>
              </header>

              <section className={cardClass}>
                <div className={rowClass}>
                  <div className={rowTextClass}>
                    <p className={rowTitleClass}>{tr('Theme', 'ธีมหน้าจอ')}</p>
                    <p className={rowDescClass}>
                      {tr('Dark Studio or Crisp Light Paper', 'โหมดมืด Dark Studio หรือโหมดสว่าง')}
                    </p>
                  </div>
                  <div className="shrink-0 max-w-full">
                    <SegmentedControl
                      ariaLabel={tr('Theme', 'ธีมหน้าจอ')}
                      value={theme}
                      onChange={onSetTheme}
                      options={[
                        { value: 'dark', label: 'Dark', icon: <Moon className="size-3.5" /> },
                        { value: 'light', label: 'Light', icon: <Sun className="size-3.5" /> },
                      ]}
                    />
                  </div>
                </div>

                <div className={rowClass}>
                  <div className={rowTextClass}>
                    <p className={rowTitleClass}>{tr('Interface Language', 'ภาษาหน้าจอ')}</p>
                    <p className={rowDescClass}>ไทย / English</p>
                  </div>
                  <div className="shrink-0 max-w-full">
                    <SegmentedControl
                      ariaLabel={tr('Interface Language', 'ภาษาหน้าจอ')}
                      value={lang}
                      onChange={onSetLang}
                      options={[
                        { value: 'th', label: 'ภาษาไทย' },
                        { value: 'en', label: 'English' },
                      ]}
                    />
                  </div>
                </div>
              </section>
            </div>
          )}

          {tab === 'providers' && (
            <div data-testid="settings-section-providers" className="space-y-5">
              <header className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                    {tr('AI providers', 'ผู้ให้บริการ AI')}
                  </h2>
                  <p className="text-[14px] text-zinc-500 dark:text-zinc-400">
                    {tr(
                      'Only providers you add appear here — nothing is auto-imported by default.',
                      'แสดงเฉพาะโมเดลที่คุณเลือกเพิ่มเอง ไม่ดึงบัญชีอัตโนมัติ เพื่อให้ตั้งค่าได้สะอาดและปลอดภัย'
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
                      <span>
                        {tr(`Clear ${autoDiscoveredCount} Auto`, `ล้างโมเดล Auto (${autoDiscoveredCount})`)}
                      </span>
                    </Button>
                  )}
                  <Button variant="secondary" size="sm" onClick={() => void onRefreshProviders()}>
                    <RefreshCw className="size-3.5" />
                    <span>{tr('Scan Local CLI (Optional)', 'สแกน CLI ในเครื่อง (ขั้นสูง)')}</span>
                  </Button>
                </div>
              </header>

              {/* Provider List */}
              {visibleProviders.length === 0 ? (
                <div className="rounded-2xl border border-sky-500/20 bg-sky-500/[0.06] p-5 text-[13.5px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                  <p className="text-[15px] font-semibold text-zinc-900 dark:text-white">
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
                <section className={cardClass}>
                  {visibleProviders.map((p) => {
                    const savedOutcome = savedTestResults[p.key]
                      ? formatProviderTestOutcome(savedTestResults[p.key])
                      : null;
                    const testingThisSaved = savedTestBusyKey === p.key;
                    return (
                      <div key={p.key} className={rowClass}>
                        <div className={rowTextClass}>
                          <p className={rowTitleClass}>
                            {p.key}{' '}
                            <span className="ml-1 font-mono text-xs font-normal text-zinc-500">
                              [{p.type}]
                            </span>
                          </p>
                          <p className={cn(rowDescClass, 'break-all font-mono text-[13px]')}>
                            {p.model} {p.credential_masked ? `· key ${p.credential_masked}` : ''}
                          </p>
                          {savedOutcome && (
                            <p
                              data-testid="saved-provider-test-result"
                              className={cn(
                                'mt-1 text-xs font-medium',
                                savedOutcome.ok
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              )}
                            >
                              {savedOutcome.text}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            data-testid="saved-provider-test-btn"
                            disabled={testingThisSaved}
                            onClick={() => void handleTestSavedProvider(p.key)}
                          >
                            {testingThisSaved && <Loader2 className="size-3.5 animate-spin" />}
                            <span>{tr('Test', 'ทดสอบ')}</span>
                          </Button>
                          <button
                            type="button"
                            onClick={() => void onDeleteProvider(p.key)}
                            className="shrink-0 rounded-lg p-2 text-zinc-400 transition-colors hover:bg-rose-500/10 hover:text-rose-500"
                            title={tr('Remove provider', 'ลบออก')}
                            aria-label={tr('Remove provider', 'ลบออก')}
                          >
                            <Trash2 className="size-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </section>
              )}

              {/* 1-Click Quick Setup Presets & Form */}
              <form
                onSubmit={handleAddProvider}
                className="space-y-4 rounded-2xl border border-zinc-200/80 bg-zinc-50/40 p-5 dark:border-zinc-800/80 dark:bg-zinc-900/35"
              >
                <div className="space-y-2.5">
                  <div>
                    <p className={rowTitleClass}>
                      {tr('Quick Setup — Choose a provider', 'ตั้งค่าง่ายๆ — เลือกผู้ให้บริการ AI')}
                    </p>
                    <p className={rowDescClass}>
                      {tr(
                        'Pick a preset or enter a custom OpenAI/Anthropic/Ollama endpoint.',
                        'เลือกผู้ให้บริการที่ต้องการ หรือใช้ Ollama บนเครื่องฟรี'
                      )}
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {PROVIDER_PRESETS.map((item) => {
                      const isSelected =
                        selectedPreset === item.id ||
                        (selectedPreset !== 'custom' && provKey === item.key);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => applyPreset(item.id)}
                          aria-pressed={isSelected}
                          className={cn(
                            'rounded-xl border px-3 py-2.5 text-left transition-colors',
                            isSelected
                              ? 'border-sky-500/60 bg-sky-500/10 text-sky-600 dark:text-sky-300'
                              : 'border-zinc-200 bg-white hover:bg-zinc-100/70 dark:border-zinc-800 dark:bg-zinc-900/70 dark:hover:bg-zinc-800'
                          )}
                        >
                          <p className="text-[13px] font-semibold">{item.name}</p>
                          <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
                            {tr(item.subEn, item.subTh)}
                          </p>
                        </button>
                      );
                    })}
                    <button
                      key="custom"
                      type="button"
                      onClick={() => applyPreset('custom')}
                      aria-pressed={selectedPreset === 'custom'}
                      className={cn(
                        'rounded-xl border px-3 py-2.5 text-left transition-colors',
                        selectedPreset === 'custom'
                          ? 'border-sky-500/60 bg-sky-500/10 text-sky-600 dark:text-sky-300'
                          : 'border-zinc-200 bg-white hover:bg-zinc-100/70 dark:border-zinc-800 dark:bg-zinc-900/70 dark:hover:bg-zinc-800'
                      )}
                    >
                      <p className="text-[13px] font-semibold">{tr('Custom', 'กำหนดเอง')}</p>
                      <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
                        {tr('Custom Endpoint & Protocol', 'ตั้งค่า Endpoint / โปรโตคอลเอง')}
                      </p>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input
                    value={provKey}
                    onChange={(e) => {
                      if (selectedPreset !== 'custom') {
                        setSelectedPreset(null);
                      }
                      setProvKey(e.target.value);
                    }}
                    placeholder={tr(
                      'Name (e.g. gemini-api, my-openai)',
                      'ตั้งชื่อเรียก (เช่น gemini-api)'
                    )}
                    className="h-9 w-full min-w-0 rounded-lg border border-zinc-200 bg-white px-3 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                  <div ref={modelComboRef} className="relative min-w-0">
                    <div className="relative">
                      <input
                        data-testid="provider-model-select"
                        role={hasFetchedModels ? 'combobox' : undefined}
                        aria-expanded={hasFetchedModels ? modelDropdownOpen : undefined}
                        aria-autocomplete={hasFetchedModels ? 'list' : undefined}
                        value={provModel}
                        onFocus={() => {
                          if (hasFetchedModels) {
                            setModelDropdownOpen(true);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape' && modelDropdownOpen) {
                            e.stopPropagation();
                            setModelDropdownOpen(false);
                          }
                        }}
                        onChange={(e) => {
                          setProvModel(e.target.value);
                          setModelFilterActive(true);
                          if (hasFetchedModels) {
                            setModelDropdownOpen(true);
                          }
                        }}
                        placeholder={tr(
                          'Click Test Connection to fetch models',
                          'กด ทดสอบการเชื่อมต่อ เพื่อดึงรายชื่อโมเดล'
                        )}
                        className={cn(
                          'h-9 w-full min-w-0 rounded-lg border border-zinc-200 bg-white px-3 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100',
                          hasFetchedModels && 'pr-8'
                        )}
                      />
                      {hasFetchedModels && (
                        <button
                          type="button"
                          data-testid="provider-model-dropdown-toggle"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setModelFilterActive(false);
                            setModelDropdownOpen((v) => !v);
                          }}
                          aria-label={tr('Toggle model list', 'เปิด/ปิดรายการโมเดล')}
                          className="absolute inset-y-0 right-0 flex items-center px-2.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                        >
                          <ChevronDown className="size-3.5" />
                        </button>
                      )}
                    </div>
                    {hasFetchedModels && modelDropdownOpen && (
                      <div
                        role="listbox"
                        data-testid="provider-model-options"
                        className="absolute z-30 mt-1 max-h-52 w-full overflow-y-auto rounded-lg border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
                      >
                        {filteredModels.length === 0 ? (
                          <p className="px-2.5 py-2 text-[11.5px] text-zinc-500">
                            {tr('No matching model — keeping custom name', 'ไม่พบชื่อที่ตรง — จะใช้ชื่อที่พิมพ์เอง')}
                          </p>
                        ) : (
                          filteredModels.map((modelId) => (
                            <button
                              key={modelId}
                              type="button"
                              role="option"
                              aria-selected={provModel === modelId}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                setProvModel(modelId);
                                setModelFilterActive(false);
                                setModelDropdownOpen(false);
                              }}
                              className={cn(
                                'block w-full truncate rounded-md px-2.5 py-1.5 text-left font-mono text-xs transition-colors',
                                provModel === modelId
                                  ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                  : 'text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                              )}
                            >
                              {modelId}
                            </button>
                          ))
                        )}
                      </div>
                    )}
                    {showModelNotFoundWarning && (
                      <p
                        data-testid="provider-model-warning"
                        className="mt-1 text-[11.5px] text-amber-600 dark:text-amber-400"
                      >
                        {tr('Model not found in provider list', 'ไม่พบโมเดลนี้ในรายการของผู้ให้บริการ')}
                      </p>
                    )}
                  </div>
                  {provType !== 'local' && (
                    <input
                      type="password"
                      value={provApiKey}
                      onChange={(e) => setProvApiKey(e.target.value)}
                      placeholder={tr('Paste your API Key here', 'วาง API Key ที่นี่')}
                      className="h-9 w-full min-w-0 rounded-lg border border-zinc-200 bg-white px-3 text-xs text-zinc-900 sm:col-span-2 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  )}
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => setShowAdvancedProviderFields((v) => !v)}
                    className="text-xs font-medium text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                  >
                    {showAdvancedProviderFields
                      ? tr('▾ Hide Endpoint & Protocol', '▾ ซ่อนการตั้งค่า Endpoint / โปรโตคอล')
                      : tr(
                          '▸ Custom Endpoint / Protocol (Optional)',
                          '▸ ตั้งค่า Endpoint / โปรโตคอลเอง (ขั้นสูง)'
                        )}
                  </button>
                  {showAdvancedProviderFields && (
                    <div className="mt-2.5 grid grid-cols-1 gap-3 md:grid-cols-2">
                      <select
                        value={provType}
                        onChange={(e) => {
                          setProvType(e.target.value as 'api' | 'openai' | 'local');
                          setProviderTestResult(null);
                          setTestedModels([]);
                          setModelDropdownOpen(false);
                        }}
                        className="h-9 w-full min-w-0 rounded-lg border border-zinc-200 bg-white px-3 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      >
                        <option value="openai">OpenAI-Compatible API (Gemini / OpenAI / Groq)</option>
                        <option value="api">Anthropic Messages API (Claude)</option>
                        <option value="local">Local Ollama / vLLM</option>
                      </select>
                      <input
                        value={provEndpoint}
                        onChange={(e) => {
                          setProvEndpoint(e.target.value);
                          setProviderTestResult(null);
                          setTestedModels([]);
                          setModelDropdownOpen(false);
                        }}
                        placeholder="Endpoint URL (optional)"
                        className="h-9 w-full min-w-0 rounded-lg border border-zinc-200 bg-white px-3 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      />
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="min-w-0 flex-1 space-y-1">
                    {providerTestResult && (() => {
                      const outcome = formatProviderTestOutcome(providerTestResult);
                      return (
                        <p
                          data-testid="provider-test-result"
                          className={cn(
                            'text-xs font-medium',
                            outcome.ok
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          )}
                        >
                          {outcome.text}
                        </p>
                      );
                    })()}
                    {providerMsg && (
                      <p className="text-xs text-zinc-600 dark:text-zinc-300">{providerMsg}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      data-testid="provider-test-btn"
                      disabled={testingProvider}
                      onClick={() => void handleTestFormProvider()}
                    >
                      {testingProvider ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <PlugZap className="size-3.5" />
                      )}
                      <span>
                        {testingProvider
                          ? tr('Testing...', 'กำลังทดสอบ...')
                          : tr('Test Connection', 'ทดสอบการเชื่อมต่อ')}
                      </span>
                    </Button>
                    <Button type="submit" variant="accent" size="sm">
                      <Plus className="size-3.5" />
                      <span>{tr('Save & Use', 'บันทึกและใช้งาน')}</span>
                    </Button>
                  </div>
                </div>
              </form>
            </div>
          )}

          {tab === 'team' && (
            <div data-testid="settings-section-team" className="space-y-5">
              <header className="space-y-1">
                <h2 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                  {tr('CEO & team', 'CEO & ทีม')}
                </h2>
                <p className="text-[14px] text-zinc-500 dark:text-zinc-400">
                  {tr(
                    'A single Lead/CEO agent plans tasks, consults teammates, auto-hires specialists on demand, and loops verification until green.',
                    'ใช้ Agent หัวหน้าทีม (CEO) วางแผน คุยปรึกษาสมาชิก จ้าง Agent เฉพาะงานชั่วคราวเพิ่ม และรัน Verify/แก้ซ้ำอัตโนมัติจนงานผ่าน'
                  )}
                </p>
              </header>

              {/* Lead / CEO Orchestrator overview */}
              <section className={cardClass}>
                <div className={rowClass}>
                  <div className="min-w-0 flex-1">
                    <p className={rowTitleClass}>
                      {tr('Lead / CEO Orchestrator', 'โหมดหัวหน้าทีม CEO (แทนที่ 2-Brain เดิม)')}
                    </p>
                    <p className={rowDescClass}>
                      {tr(
                        'Select your active team lead below or bootstrap a default CEO agent.',
                        'เลือก Agent หัวหน้าทีมด้านล่าง หรือสร้างโปรไฟล์ CEO เริ่มต้นได้ในคลิกเดียว'
                      )}
                    </p>
                  </div>
                  {agents.length === 0 && (
                    <Button variant="accent" size="sm" onClick={() => void onBootstrapCEO()}>
                      {tr('Create CEO', 'สร้าง CEO')}
                    </Button>
                  )}
                </div>

                {/* Pick Lead CEO from Agent Roster */}
                <div className="space-y-3 px-5 py-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className={rowTitleClass}>
                        {tr('Active CEO / Lead Agent', 'เลือก Agent ที่เป็นหัวหน้าทีม (CEO)')}
                      </p>
                      <p className={rowDescClass}>
                        {tr(
                          'Click a teammate card to promote as Lead CEO.',
                          'คลิกเลือก Agent เพื่อตั้งเป็นหัวหน้าทีมหลัก'
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="settings-manage-agents-link"
                      onClick={() => {
                        handleBack();
                        onManageAgents?.();
                      }}
                      className="shrink-0 text-xs font-medium text-sky-500 hover:text-sky-400 hover:underline"
                    >
                      {tr('Manage agents…', 'จัดการ Agent…')}
                    </button>
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <button
                      type="button"
                      data-testid="ceo-builtin-card"
                      aria-pressed={!effectiveLeadAgent}
                      onClick={() => void onUseBuiltinCEO?.()}
                      className={cn(
                        'flex items-center gap-3 rounded-xl border p-3 text-left transition-colors',
                        !effectiveLeadAgent
                          ? 'border-sky-500/40 bg-sky-500/10'
                          : 'border-zinc-200 hover:bg-zinc-100/60 dark:border-zinc-800 dark:hover:bg-zinc-900'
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
                          <span className="truncate text-[0.8125rem] font-semibold text-zinc-900 dark:text-white">
                            {tr('Built-in CEO Orchestrator', 'CEO ของระบบ (CEO Orchestrator)')}
                          </span>
                          {!effectiveLeadAgent && (
                            <Crown className="size-3.5 shrink-0 text-sky-500 dark:text-sky-400" />
                          )}
                        </div>
                        <p className="truncate text-[0.75rem] text-zinc-500 dark:text-zinc-400">
                          {tr('Uses the primary CEO model below', 'ใช้โมเดลหลักของ CEO ด้านล่าง')}
                        </p>
                      </div>
                    </button>
                    {agents.map(renderAgentCard)}
                  </div>
                </div>
              </section>

              {leadProviderMismatch && (
                <div
                  data-testid="ceo-provider-mismatch"
                  role="alert"
                  className="flex items-start gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-700 dark:text-amber-300"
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

              {/* Orchestrator Policy */}
              <section className={cardClass}>
                <div className={rowClass}>
                  <div className={rowTextClass}>
                    <label htmlFor="ceo-primary-model-select" className={rowTitleClass}>
                      {tr('Primary CEO Model', 'โมเดลหลักของ CEO')}
                    </label>
                    <p className={rowDescClass}>
                      {tr(
                        'Model powering task decomposition and verification.',
                        'โมเดลหลักที่ CEO ใช้แตกงาน วางแผน และตรวจรับงาน'
                      )}
                    </p>
                    {leadAgentProviderConfigured && effectiveLeadAgent && (
                      <p
                        data-testid="ceo-provider-from-agent"
                        className="mt-1 text-xs text-zinc-500 dark:text-zinc-400"
                      >
                        {tr(
                          `Set by lead agent "${effectiveLeadAgent.name}". Change that agent's model to switch.`,
                          `ตั้งตามโมเดลของ agent หัวหน้าทีม "${effectiveLeadAgent.name}" — เปลี่ยนที่ตัว agent ถ้าจะสลับ`
                        )}
                      </p>
                    )}
                  </div>
                  <div className={selectWrapClass}>
                    <select
                      id="ceo-primary-model-select"
                      value={leadProvider}
                      disabled={leadAgentProviderConfigured}
                      onChange={(e) => setLeadProvider(e.target.value)}
                      className={cn(
                        selectClass,
                        leadAgentProviderConfigured && 'cursor-not-allowed opacity-60'
                      )}
                    >
                      {(models?.providers || []).map((p) => (
                        <option key={p.key} value={p.key}>
                          {p.key} ({p.model || p.type})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className={rowClass}>
                  <div className={rowTextClass}>
                    <label htmlFor="ceo-approval-mode-select" className={rowTitleClass}>
                      {tr('Task Approval Mode', 'โหมดการอนุมัติและApply')}
                    </label>
                    <p className={rowDescClass}>
                      {tr(
                        'Choose how CEO handles code application after verification.',
                        'รูปแบบการนำโค้ดที่ผ่าน Verify แล้วไปใช้จริง'
                      )}
                    </p>
                  </div>
                  <div className={selectWrapClass}>
                    <select
                      id="ceo-approval-mode-select"
                      data-testid="ceo-approval-mode-select"
                      value={approval}
                      onChange={(e) => setApproval(e.target.value)}
                      className={selectClass}
                    >
                      <option value="ask">
                        {tr(
                          'Verify in worktree, ask before Apply',
                          'แก้และ Verify อัตโนมัติใน worktree แล้วรอคุณกด Apply'
                        )}
                      </option>
                      <option value="auto">
                        {tr(
                          'Full Auto (Verify & Apply when green)',
                          'Auto เต็มรูปแบบ (Apply ทันทีเมื่อ Verify ผ่าน)'
                        )}
                      </option>
                      <option value="plan">
                        {tr('Plan & Preview only', 'วางแผนและพรีวิวอย่างเดียว')}
                      </option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                  <span className="text-xs text-zinc-600 dark:text-zinc-300">{savingMsg}</span>
                  <Button variant="accent" size="sm" onClick={() => void handleSaveCeoRouting()}>
                    {tr('Save Orchestrator Policy', 'บันทึกนโยบาย CEO')}
                  </Button>
                </div>
              </section>
            </div>
          )}

          {tab === 'mcp' && (
            <div data-testid="settings-section-mcp" className="space-y-5">
              <header className="space-y-1">
                <h2 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                  MCP
                </h2>
                <p className="text-[14px] text-zinc-500 dark:text-zinc-400">
                  {tr(
                    'Connect APW agents to Gemini or external MCP clients over local HTTP or public tunnel.',
                    'เชื่อมต่อ Agent ของ APW ให้ Gemini บนเว็บหรือ MCP client เรียกใช้งานได้จากหน้าหลัก MCP'
                  )}
                </p>
              </header>

              <section data-testid="settings-mcp-status-card" className={cardClass}>
                <div className={rowClass}>
                  <div className={rowTextClass}>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className={rowTitleClass}>{tr('MCP Server', 'เซิร์ฟเวอร์ MCP')}</p>
                      <span
                        data-testid="settings-mcp-running-badge"
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium',
                          mcp?.running
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-zinc-300 bg-zinc-100 text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'size-1.5 rounded-full',
                            mcp?.running ? 'bg-emerald-500' : 'bg-zinc-400'
                          )}
                        />
                        {mcp?.running
                          ? tr('Running', 'กำลังทำงาน')
                          : tr('Stopped', 'หยุดอยู่')}
                      </span>
                      {mcp?.tunnel_running && mcpPublicURL && (
                        <span
                          data-testid="settings-mcp-online-link"
                          className="inline-flex items-center rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-[11.5px] font-medium text-sky-700 dark:text-sky-300"
                        >
                          {tr('Online link ready', 'ลิงก์ออนไลน์พร้อมใช้')}
                        </span>
                      )}
                    </div>
                    <p className={rowDescClass}>
                      {mcp?.running
                        ? `${tr('Listening on port', 'เปิดพอร์ต')} ${mcp.port || mcp.configured_port}${
                            mcp?.tunnel_running && mcpPublicURL ? ` · ${mcpPublicURL}` : ''
                          }`
                        : tr(
                            'Open the MCP page to start the server, manage public links, or inspect endpoints.',
                            'เปิดหน้า MCP เพื่อเริ่มเซิร์ฟเวอร์ จัดการลิงก์ออนไลน์ หรือดูปลายทางเชื่อมต่อ'
                          )}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    data-testid="settings-open-mcp-btn"
                    onClick={() => onOpenMCP?.()}
                  >
                    <PlugZap className="size-3.5" />
                    <span>{tr('Open MCP page', 'เปิดหน้า MCP')}</span>
                  </Button>
                </div>
              </section>
            </div>
          )}

          {tab === 'machine' && (
            <div data-testid="settings-section-machine" className="space-y-5">
              <header className="space-y-1">
                <h2 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                  {tr('This machine', 'เครื่องนี้')}
                </h2>
                <p className="text-[14px] text-zinc-500 dark:text-zinc-400">
                  {tr(
                    'App version, local apwd daemon connection, repository trust, and project rules.',
                    'เวอร์ชันแอป สถานะบริการ apwd ในเครื่อง สิทธิ์ของคลังงาน และไฟล์กฎ APW.md'
                  )}
                </p>
              </header>

              <section className={cardClass}>
                {/* Version Badge + apwd Daemon Status */}
                <div className={rowClass}>
                  <div className={rowTextClass}>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className={rowTitleClass}>{tr('APW Desktop', 'แอป APW Desktop')}</p>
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
                    <p className={rowDescClass}>
                      {tr(
                        'Connection status to the local apwd background service.',
                        'สถานะการเชื่อมต่อบริการเบื้องหลัง apwd บนเครื่องนี้'
                      )}
                    </p>
                  </div>
                  <div className="shrink-0">
                    <span
                      data-testid="settings-daemon-status"
                      className="inline-flex items-center gap-1.5 text-[13px] font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-2 rounded-full',
                          status?.daemon_running
                            ? 'bg-emerald-500 dark:bg-emerald-400'
                            : 'bg-amber-500 dark:bg-amber-400'
                        )}
                      />
                      <span>
                        {status?.daemon_running
                          ? tr('Connected · apwd online', 'เชื่อมต่อแล้ว · apwd ทำงานอยู่')
                          : tr('Disconnected · apwd offline', 'ไม่ได้เชื่อมต่อ · apwd หยุดอยู่')}
                      </span>
                    </span>
                  </div>
                </div>
              </section>

              {(() => {
                const updateSupported = Boolean(updateState?.supported);
                const updateChecking = Boolean(updateState?.checking);
                const autoCheckOn = Boolean(updateState?.auto_check);
                const updatePhase = updateState?.phase || 'idle';
                const dlDone = updateState?.downloaded_bytes || 0;
                const dlTotal = updateState?.total_bytes || updateState?.latest?.installer?.size || 0;
                const dlPercent =
                  updatePhase === 'verifying'
                    ? 100
                    : dlTotal > 0
                      ? Math.min(100, Math.max(0, Math.round((dlDone / dlTotal) * 100)))
                      : 0;
                const updateBusy =
                  updateChecking ||
                  updatePhase === 'downloading' ||
                  updatePhase === 'verifying' ||
                  updatePhase === 'installing';
                const handleUpdateAction = () => {
                  if (onDownloadUpdate) {
                    void onDownloadUpdate();
                  } else {
                    void onOpenReleasePage?.();
                  }
                };
                const rawUpdateVer = (updateState?.current_version || rawVersion || '').trim();
                const currentVerBadge = !rawUpdateVer
                  ? ''
                  : rawUpdateVer.toLowerCase() === 'dev'
                    ? tr('dev build', 'รุ่นพัฒนา')
                    : /^v/i.test(rawUpdateVer)
                      ? rawUpdateVer
                      : `v${rawUpdateVer}`;
                const lastCheckedLabel = formatUpdateCheckedAt(updateState?.last_checked_at, lang);
                const formattedUpdateError = formatUpdateError(
                  updateState?.error_code,
                  updateState?.error,
                  lang
                );

                return (
                  <section data-testid="settings-update-card" className={cardClass}>
                    <div className={rowClass}>
                      <div className={rowTextClass}>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className={rowTitleClass}>{tr('Updates', 'อัปเดต')}</p>
                          {currentVerBadge && (
                            <span className="rounded-full border border-zinc-200 bg-zinc-100 px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                              {currentVerBadge}
                            </span>
                          )}
                        </div>
                        <p className={rowDescClass} title={updateState?.last_checked_at || undefined}>
                          {tr('Last checked:', 'ตรวจล่าสุด:')} {lastCheckedLabel}
                        </p>
                        <div data-testid="settings-update-status" className="mt-1.5 text-[13px]">
                          {!updateSupported ? (
                            <p className="text-zinc-500 dark:text-zinc-400">
                              {tr(
                                'Updates are not supported in dev builds or on this OS.',
                                'ไม่รองรับการอัปเดตอัตโนมัติในรุ่นพัฒนา (dev build) หรือระบบปฏิบัติการนี้'
                              )}
                            </p>
                          ) : updateChecking ? (
                            <p className="text-zinc-600 dark:text-zinc-300">
                              <span className="apw-shimmer-text">{tr('Checking for updates...', 'กำลังตรวจหาอัปเดต...')}</span>
                            </p>
                          ) : updatePhase === 'failed' ? (
                            <div className="space-y-1.5">
                              <p className="text-rose-600 dark:text-rose-400">
                                {formattedUpdateError || tr('Update failed.', 'อัปเดตไม่สำเร็จ')}
                              </p>
                              <div className="flex flex-wrap items-center gap-2.5">
                                <button
                                  type="button"
                                  data-testid="update-retry"
                                  onClick={handleUpdateAction}
                                  className="rounded-md bg-sky-600 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400"
                                >
                                  {tr('Try again', 'ลองอีกครั้ง')}
                                </button>
                                {onOpenWhatsNew && updateState?.latest && (
                                  <button
                                    type="button"
                                    onClick={onOpenWhatsNew}
                                    className="text-xs font-medium text-zinc-600 underline underline-offset-2 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-zinc-100"
                                  >
                                    {tr("What's new", 'มีอะไรใหม่')}
                                  </button>
                                )}
                                {onOpenReleasePage && (
                                  <button
                                    type="button"
                                    data-testid="settings-update-release-page"
                                    onClick={() => void onOpenReleasePage()}
                                    className="text-xs font-medium text-zinc-600 underline underline-offset-2 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-zinc-100"
                                  >
                                    {tr('Open release page', 'เปิดหน้า Release')}
                                  </button>
                                )}
                              </div>
                            </div>
                          ) : formattedUpdateError && !(updateState?.available && updateState.latest) ? (
                            <div className="flex flex-wrap items-center gap-2 text-rose-600 dark:text-rose-400">
                              <span>{formattedUpdateError}</span>
                              <button
                                type="button"
                                onClick={() => void onCheckForUpdate?.()}
                                className="font-medium underline underline-offset-2 hover:text-rose-500 dark:hover:text-rose-300"
                              >
                                {tr('Retry', 'ลองใหม่')}
                              </button>
                            </div>
                          ) : updateState?.available && updateState.latest ? (
                            <div className="space-y-2">
                              <div className="flex flex-wrap items-center gap-2.5">
                                <span className="font-medium text-sky-600 dark:text-sky-400">
                                  {tr(
                                    `APW v${updateState.latest.version} is available`,
                                    `มี APW v${updateState.latest.version} พร้อมให้อัปเดต`
                                  )}
                                </span>
                                {updateState.skipped && (
                                  <span
                                    data-testid="settings-update-skipped"
                                    className="text-xs text-zinc-500 dark:text-zinc-400"
                                  >
                                    {tr('(skipped)', '(ข้ามไว้)')}
                                  </span>
                                )}
                                {onOpenWhatsNew && (
                                  <button
                                    type="button"
                                    onClick={onOpenWhatsNew}
                                    className="text-xs font-medium text-zinc-600 underline underline-offset-2 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-zinc-100"
                                  >
                                    {tr("What's new", 'มีอะไรใหม่')}
                                  </button>
                                )}
                                {updatePhase !== 'downloading' &&
                                  updatePhase !== 'verifying' &&
                                  updatePhase !== 'ready' &&
                                  updatePhase !== 'installing' &&
                                  (onDownloadUpdate || onOpenReleasePage) && (
                                    <button
                                      type="button"
                                      onClick={handleUpdateAction}
                                      className="rounded-md bg-sky-600 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400"
                                    >
                                      {tr('Update', 'อัปเดต')}
                                    </button>
                                  )}
                                {(updatePhase === 'ready' || updatePhase === 'installing') && (
                                  <button
                                    type="button"
                                    data-testid="update-install"
                                    disabled={updatePhase === 'installing'}
                                    onClick={() => void onInstallUpdate?.()}
                                    className="rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-60 dark:bg-emerald-500 dark:hover:bg-emerald-400"
                                  >
                                    {updatePhase === 'installing'
                                      ? tr('Installing…', 'กำลังติดตั้ง…')
                                      : tr('Install and restart', 'ติดตั้งและรีสตาร์ท')}
                                  </button>
                                )}
                                {onOpenReleasePage && (
                                  <button
                                    type="button"
                                    data-testid="settings-update-release-page"
                                    onClick={() => void onOpenReleasePage()}
                                    className="text-xs font-medium text-zinc-600 underline underline-offset-2 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-zinc-100"
                                  >
                                    {tr('Open release page', 'เปิดหน้า Release')}
                                  </button>
                                )}
                              </div>
                              {(updatePhase === 'downloading' || updatePhase === 'verifying') && (
                                <div className="flex flex-wrap items-center gap-2">
                                  <div
                                    role="progressbar"
                                    aria-valuenow={dlPercent}
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                    aria-label={tr('Update download progress', 'ความคืบหน้าการดาวน์โหลดอัปเดต')}
                                    data-testid="update-download-progress"
                                    className="flex items-center gap-2"
                                  >
                                    <div className="h-1.5 w-36 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-700">
                                      <div
                                        className="h-full bg-sky-600 transition-all dark:bg-sky-400"
                                        style={{ width: `${dlPercent}%` }}
                                      />
                                    </div>
                                    <span className="font-mono text-xs tabular-nums text-sky-700 dark:text-sky-300">
                                      {updatePhase === 'verifying' ? (
                                        <>
                                          <span className="apw-shimmer-text">{tr('Verifying', 'กำลังตรวจ')}</span>{' '}
                                          <span>{dlPercent}%</span>
                                        </>
                                      ) : (
                                        `${dlPercent}%`
                                      )}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    data-testid="update-download-cancel"
                                    onClick={() => void onCancelDownload?.()}
                                    className="text-xs font-medium text-zinc-600 underline underline-offset-2 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-zinc-100"
                                  >
                                    {tr('Cancel', 'ยกเลิก')}
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : (
                            <p className="text-emerald-600 dark:text-emerald-400">
                              {tr('You are up to date.', 'APW เป็นเวอร์ชันล่าสุดแล้ว')}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="shrink-0">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          data-testid="settings-update-check"
                          disabled={!updateSupported || updateBusy}
                          onClick={() => void onCheckForUpdate?.()}
                        >
                          {updateChecking ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="size-3.5" />
                          )}
                          <span>
                            {updateChecking
                              ? tr('Checking...', 'กำลังตรวจ...')
                              : tr('Check now', 'ตรวจหาอัปเดต')}
                          </span>
                        </Button>
                      </div>
                    </div>

                    <div className={rowClass}>
                      <div className={rowTextClass}>
                        <p className={rowTitleClass}>
                          {tr('Automatically check for updates', 'ตรวจหาอัปเดตอัตโนมัติ')}
                        </p>
                        <p className={rowDescClass}>
                          {tr(
                            'Check GitHub Releases in the background every 12 hours.',
                            'ตรวจหาเวอร์ชันใหม่จาก GitHub Releases เบื้องหลังทุก 12 ชั่วโมง'
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        data-testid="settings-update-autocheck"
                        aria-checked={autoCheckOn}
                        aria-label={tr(
                          'Automatically check for updates',
                          'ตรวจหาอัปเดตอัตโนมัติ'
                        )}
                        disabled={!updateSupported}
                        onClick={() => void onSetUpdateAutoCheck?.(!autoCheckOn)}
                        className={cn(
                          'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                          autoCheckOn
                            ? 'border-sky-600 bg-sky-600 dark:border-sky-500 dark:bg-sky-500'
                            : 'border-zinc-300 bg-zinc-200 dark:border-zinc-700 dark:bg-zinc-800'
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'inline-block size-4 rounded-full bg-white shadow-xs transition-transform',
                            autoCheckOn ? 'translate-x-5.5' : 'translate-x-1'
                          )}
                        />
                      </button>
                    </div>
                  </section>
                );
              })()}

              <section className={cardClass}>
                {/* Repository Trust Status */}
                <div className={rowClass}>
                  <div className={rowTextClass}>
                    <p className={rowTitleClass}>
                      {tr('Repository Trust Status', 'สถานะสิทธิ์รันคำสั่งในโฟลเดอร์งาน')}
                    </p>
                    <p className={cn(rowDescClass, 'break-all font-mono text-xs')}>
                      {status?.workspace || '.'}
                    </p>
                  </div>
                  <div className="shrink-0">
                    {status?.trusted ? (
                      <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-zinc-700 dark:text-zinc-300">
                        <ShieldCheck className="size-4 text-emerald-500 dark:text-emerald-400" />
                        <span>
                          {tr(
                            'Trusted · Build & Verify Enabled',
                            'เชื่อถือแล้ว · รัน Build & Verify ได้'
                          )}
                        </span>
                      </span>
                    ) : (
                      <Button variant="accent" size="sm" onClick={() => void onTrustWorkspace()}>
                        <ShieldCheck className="size-3.5" />
                        <span>
                          {tr(
                            'Trust Workspace for Verification',
                            'เชื่อถือโฟลเดอร์นี้เพื่อให้ CEO รันเทสต์'
                          )}
                        </span>
                      </Button>
                    )}
                  </div>
                </div>

                {/* Workspace Instructions (APW.md) */}
                <div className={rowClass}>
                  <div className={rowTextClass}>
                    <p className={rowTitleClass}>
                      {tr('Workspace Instructions (APW.md)', 'ไฟล์กฎประจำโปรเจกต์ (APW.md)')}
                    </p>
                    <p className={cn(rowDescClass, 'break-words')}>
                      {status?.instructions_loaded
                        ? `${status.instructions_path} (${status.instructions_lines} lines)`
                        : tr('No APW.md yet in this repository.', 'ยังไม่มีไฟล์ APW.md ในคลังโค้ดนี้')}
                    </p>
                  </div>
                  <div className="shrink-0">
                    {status?.instructions_loaded ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        data-testid="settings-open-instructions-btn"
                        onClick={() => void onOpenInstructions?.(status.instructions_path || 'APW.md')}
                      >
                        <ExternalLink className="size-3.5" />
                        <span>{tr('Open APW.md', 'เปิด APW.md')}</span>
                      </Button>
                    ) : (
                      <Button variant="secondary" size="sm" onClick={() => void onInitInstructions()}>
                        <Bot className="size-3.5" />
                        <span>{tr('Create APW.md', 'สร้าง APW.md')}</span>
                      </Button>
                    )}
                  </div>
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

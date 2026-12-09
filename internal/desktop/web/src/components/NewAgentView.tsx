import * as React from 'react';
import { Crown, PlugZap, Plus, Sparkles, UserPlus } from 'lucide-react';
import { Button, cn } from '../framework/primitives';
import type { AgentProfile, ProviderOption } from '../lib/api';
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
  providers,
  defaultProvider,
  hasCEO,
  onSave,
  onSaveAndOpenMCP,
  onBootstrapCEO,
  onCancel,
}: {
  lang: LangMode;
  editingAgent?: AgentProfile | null;
  providers: ProviderOption[];
  defaultProvider: string;
  hasCEO: boolean;
  onSave: (payload: SaveAgentPayload) => Promise<{ ok: boolean; message: string }>;
  onSaveAndOpenMCP?: (payload: SaveAgentPayload) => Promise<{ ok: boolean; message: string }>;
  onBootstrapCEO: () => Promise<{ ok: boolean; message: string }>;
  onCancel: () => void;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);

  const [name, setName] = React.useState(editingAgent?.name || '');
  const [role, setRole] = React.useState(editingAgent?.role || '');
  const [tier, setTier] = React.useState<'ceo' | 'lead' | 'specialist'>(
    (editingAgent?.tier as 'ceo' | 'lead' | 'specialist') || (editingAgent?.is_lead ? 'ceo' : !hasCEO ? 'ceo' : 'specialist')
  );
  const [canAutoHire, setCanAutoHire] = React.useState(
    editingAgent?.can_auto_hire ?? (!hasCEO || Boolean(editingAgent?.is_lead))
  );
  const [provider, setProvider] = React.useState(editingAgent?.provider || defaultProvider || '');
  const [systemPrompt, setSystemPrompt] = React.useState(editingAgent?.system_prompt || '');
  const [capabilitiesText, setCapabilitiesText] = React.useState(
    (editingAgent?.capabilities || (tier === 'ceo' ? ['plan', 'coordinate', 'hire', 'verify', 'review'] : ['code', 'test'])).join(', ')
  );
  const [avatarCfg, setAvatarCfg] = React.useState<AgentAvatarConfig>(() =>
    editingAgent
      ? profileToAvatarConfig(editingAgent)
      : {
          name: !hasCEO ? 'CEO Orchestrator' : 'Specialist Agent',
          shape: !hasCEO ? 'dolphin' : 'cube',
          expression: !hasCEO ? 'pill' : 'happy',
          color: !hasCEO ? '#5EB2F7' : '#38BDF8',
          style: 'frameless',
        }
  );
  const [saving, setSaving] = React.useState(false);
  const [errMsg, setErrMsg] = React.useState('');

  React.useEffect(() => {
    if (tier === 'ceo' || tier === 'lead') {
      setCanAutoHire(true);
    }
  }, [tier]);

  const applyPreset = (kind: 'ceo' | 'builder' | 'auditor') => {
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

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">
              {editingAgent
                ? tr(`Edit Agent · ${editingAgent.name}`, `แก้ไข Agent · ${editingAgent.name}`)
                : tr('New Agent Studio', 'สร้าง Agent ใหม่ในทีม')}
            </h1>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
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
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => applyPreset('ceo')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs font-medium text-blue-600 hover:bg-blue-500/15 dark:text-blue-300"
            >
              <Crown className="size-3.5" />
              <span>{tr('Preset: CEO Orchestrator', 'แม่แบบ: หัวหน้าทีม CEO')}</span>
            </button>
            <button
              type="button"
              onClick={() => applyPreset('builder')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
            >
              <Sparkles className="size-3.5 text-sky-500" />
              <span>{tr('Preset: Core Builder', 'แม่แบบ: นักพัฒนาโค้ด')}</span>
            </button>
            <button
              type="button"
              onClick={() => applyPreset('auditor')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
            >
              <UserPlus className="size-3.5 text-purple-500" />
              <span>{tr('Preset: Quality Auditor', 'แม่แบบ: ผู้ตรวจคุณภาพ & ความปลอดภัย')}</span>
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="grid gap-6 lg:grid-cols-12">
          {/* Left: Form fields */}
          <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 lg:col-span-7 dark:border-zinc-800 dark:bg-[#111115]">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  {tr('Agent Name', 'ชื่อ Agent')}
                </label>
                <input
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
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  {tr('Role Tier', 'บทบาทในทีม')}
                </label>
                <select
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
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  {tr('Specialty / Title', 'ความเชี่ยวชาญ')}
                </label>
                <input
                  type="text"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  placeholder={tr('e.g. Fullstack Lead, SQL Optimizer', 'เช่น วางแผน ตรวจสอบโค้ด หรือ Frontend')}
                  className="mt-1.5 h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  {tr('Model / Provider', 'โมเดลประจำตัวของ Agent')}
                </label>
                <select
                  value={provider}
                  onChange={(e) => setProvider(e.target.value)}
                  className="mt-1.5 h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                >
                  <option value="">{tr('Follow Lead / Workspace Default', 'ใช้โมเดลหลักของระบบอัตโนมัติ')}</option>
                  {providers.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.key} ({p.model || p.type})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                {tr('Capabilities (comma separated)', 'ความสามารถ (คั่นด้วยจุลภาค)')}
              </label>
              <input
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
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                {tr('System Prompt & Instructions', 'คำสั่งประจำตัว (System Prompt)')}
              </label>
              <textarea
                rows={4}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder={tr('Describe how this agent thinks, collaborates, and verifies work...', 'ระบุวิธีคิด กติกาการทำงาน การตรวจโค้ด หรือรูปแบบการตอบ...')}
                className="mt-1.5 w-full rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-sm text-zinc-900 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>

            {errMsg && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-500">
                {errMsg}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={onCancel}>
                {tr('Cancel', 'ยกเลิก')}
              </Button>
              {onSaveAndOpenMCP && (
                <Button type="button" variant="secondary" disabled={saving} onClick={() => void handleSubmitAndOpenMCP()}>
                  <PlugZap className="size-4 text-sky-400" />
                  <span>{tr('Save & Copy MCP URL', 'บันทึก & เปิดหน้า Copy MCP URL')}</span>
                </Button>
              )}
              <Button type="submit" variant="primary" disabled={saving}>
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

          {/* Right: 3D Clay Avatar Studio */}
          <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 lg:col-span-5 dark:border-zinc-800 dark:bg-[#111115]">
            <div className="flex items-center gap-4 rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-[#0b0b0e]">
              <AgentAvatar avatar={{ ...avatarCfg, name: name || 'Agent' }} size="xl" />
              <div className="min-w-0">
                <span className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide',
                  tier === 'ceo' || tier === 'lead'
                    ? 'bg-amber-500/15 text-amber-500'
                    : 'bg-sky-500/15 text-sky-400'
                )}>
                  {tier === 'ceo' ? 'CEO Lead' : tier === 'lead' ? 'Team Lead' : 'Specialist'}
                </span>
                <p className="mt-1 truncate text-base font-semibold text-zinc-900 dark:text-white">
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

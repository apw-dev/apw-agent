import type { AgentProfile, MCPThread } from './api';
import type { LangMode } from '../types/workspace';

export interface ResolvedParticipant {
  id: string;
  profile: Partial<AgentProfile>;
  displayName: string;
  isLead: boolean;
}

/**
 * Resolves an agent's profile and human-readable display name from `agents` (case-insensitive)
 * and `leadAgent` (including mapping the canonical `"ceo"` id to the active lead profile).
 * Falls back to `explicitName` or the raw `agentId` only when no configured profile matches.
 */
export function resolveAgentProfileById({
  agentId,
  explicitName,
  agents = [],
  leadAgent,
}: {
  agentId?: string;
  explicitName?: string;
  agents?: AgentProfile[];
  leadAgent: AgentProfile;
}): { profile: Partial<AgentProfile>; displayName: string; isLead: boolean } {
  const trimmedId = (agentId || '').trim();
  const trimmedExplicit = (explicitName || '').trim();
  const lowerId = trimmedId.toLowerCase();
  const leadLower = (leadAgent.id || '').trim().toLowerCase();

  const matched = lowerId
    ? agents.find((a) => (a.id || '').trim().toLowerCase() === lowerId)
    : undefined;

  const isMatchedLead = Boolean(
    matched &&
      ((matched.id || '').trim().toLowerCase() === leadLower ||
        (matched.id || '').trim().toLowerCase() === 'ceo' ||
        matched.is_lead ||
        matched.tier === 'ceo' ||
        matched.tier === 'lead')
  );
  const isLeadById = !lowerId || lowerId === leadLower || lowerId === 'ceo' || isMatchedLead;

  if (matched) {
    const matchedName = (matched.name || '').trim();
    const usableExplicit =
      trimmedExplicit && trimmedExplicit.toLowerCase() !== lowerId ? trimmedExplicit : '';
    const displayName =
      matchedName || usableExplicit || (isMatchedLead ? (leadAgent.name || '').trim() : '') || trimmedId;
    return { profile: matched, displayName, isLead: isMatchedLead };
  }

  if (isLeadById) {
    const leadName = (leadAgent.name || '').trim();
    const usableExplicit =
      trimmedExplicit && trimmedExplicit.toLowerCase() !== 'ceo' && trimmedExplicit.toLowerCase() !== leadLower
        ? trimmedExplicit
        : '';
    return {
      profile: leadAgent,
      displayName: leadName || usableExplicit || trimmedExplicit || trimmedId || 'CEO Orchestrator',
      isLead: true,
    };
  }

  const lowerExplicit = trimmedExplicit.toLowerCase();
  const matchedByName = lowerExplicit
    ? agents.find((a) => (a.name || '').trim().toLowerCase() === lowerExplicit)
    : undefined;
  if (matchedByName) {
    return {
      profile: matchedByName,
      displayName: matchedByName.name,
      isLead: false,
    };
  }

  const displayName = trimmedExplicit || trimmedId;
  return {
    profile: {
      id: trimmedId || trimmedExplicit,
      name: displayName,
    },
    displayName,
    isLead: false,
  };
}

/**
 * Resolves unique participant profiles for an MCP thread, keeping the lead agent first.
 * Falls back to the thread's primary agent when `participants` is missing or empty.
 */
export function resolveMcpThreadParticipants({
  thread,
  agents = [],
  leadAgent,
}: {
  thread: Pick<MCPThread, 'agent_id' | 'agent_name' | 'participants'>;
  agents?: AgentProfile[];
  leadAgent: AgentProfile;
}): ResolvedParticipant[] {
  const rawIds =
    thread.participants && thread.participants.length > 0
      ? thread.participants
      : [thread.agent_id];
  const seen = new Set<string>();
  const resolvedList: ResolvedParticipant[] = [];
  const primaryThreadAgentLower = (thread.agent_id || '').trim().toLowerCase();

  for (const rawId of rawIds) {
    const trimmed = (rawId || '').trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const res = resolveAgentProfileById({
      agentId: trimmed,
      explicitName: key === primaryThreadAgentLower ? thread.agent_name : undefined,
      agents,
      leadAgent,
    });
    const canonicalKey = (res.profile.id || trimmed).trim().toLowerCase();
    if (canonicalKey !== key && seen.has(canonicalKey)) continue;
    seen.add(canonicalKey);

    resolvedList.push({
      id: res.profile.id || trimmed,
      profile: res.profile,
      displayName: res.displayName,
      isLead: res.isLead,
    });
  }

  if (resolvedList.length === 0) {
    const fallback = resolveAgentProfileById({
      agentId: thread.agent_id,
      explicitName: thread.agent_name,
      agents,
      leadAgent,
    });
    return [
      {
        id: fallback.profile.id || thread.agent_id || 'ceo',
        profile: fallback.profile,
        displayName: fallback.displayName,
        isLead: fallback.isLead,
      },
    ];
  }

  const leadIdx = resolvedList.findIndex((p) => p.isLead);
  if (leadIdx > 0) {
    const [lead] = resolvedList.splice(leadIdx, 1);
    resolvedList.unshift(lead);
  }
  return resolvedList;
}

/**
 * Formats the display title for an MCP thread row based on resolved participants.
 * Single participant -> name only; 2 -> "Lead + Teammate"; 3+ -> "Lead + N คน" / "Lead + N others".
 */
export function formatMcpThreadParticipantsTitle(
  participants: ResolvedParticipant[],
  lang: LangMode = 'th'
): string {
  if (participants.length === 0) return '';
  if (participants.length === 1) return participants[0].displayName;
  if (participants.length === 2) {
    return `${participants[0].displayName} + ${participants[1].displayName}`;
  }
  const othersCount = participants.length - 1;
  return lang === 'th'
    ? `${participants[0].displayName} + ${othersCount} คน`
    : `${participants[0].displayName} + ${othersCount} others`;
}

/**
 * Format the compact team indicator chip shown next to the lead participant name
 * in narrow sidebars so team context never gets truncated out.
 */
export function formatMcpThreadTeamChip(participants: ResolvedParticipant[]): string {
  if (participants.length < 2) return '';
  if (participants.length === 2) {
    return `+ ${participants[1].displayName}`;
  }
  return `+${participants.length - 1}`;
}

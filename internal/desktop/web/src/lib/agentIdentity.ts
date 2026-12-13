import type { AgentProfile } from './api';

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

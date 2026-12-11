import * as React from 'react';
import { Palette } from 'lucide-react';
import { cn } from '../framework/primitives';
import { formatAgentActivityLabel, type AgentActivity } from '../lib/agentActivity';
import type { AgentAvatarConfig, AvatarExpression, AvatarShape } from '../types/workspace';
import type { AgentProfile } from '../lib/api';

export interface DolphinPreset {
  id: string;
  label: string;
  color: string;
  expression: AvatarExpression;
}

export const DOLPHIN_PRESETS: DolphinPreset[] = [
  { id: 'sky', label: 'Sky', color: '#5EB2F7', expression: 'pill' },
  { id: 'violet', label: 'Violet', color: '#A855F7', expression: 'happy' },
  { id: 'aqua', label: 'Aqua', color: '#38D4E6', expression: 'bubbles' },
  { id: 'lime', label: 'Lime', color: '#9BE539', expression: 'happy' },
  { id: 'tangerine', label: 'Tangerine', color: '#F59342', expression: 'pill' },
  { id: 'coral', label: 'Coral', color: '#EF5847', expression: 'excited' },
  { id: 'pink', label: 'Pink', color: '#F48FB6', expression: 'sleepy' },
  { id: 'sunny', label: 'Sunny', color: '#F2DA44', expression: 'wink' },
  { id: 'mint', label: 'Mint', color: '#3DC7B0', expression: 'sparkle' },
];

export const EXPRESSION_OPTIONS: Array<{ id: AvatarExpression; label: string; thLabel: string }> = [
  { id: 'pill', label: 'Calm', thLabel: 'ตาขีดตั้ง' },
  { id: 'happy', label: 'Happy', thLabel: 'ยิ้มตาหยี' },
  { id: 'bubbles', label: 'Bubbles', thLabel: 'ฟองน้ำใส' },
  { id: 'excited', label: 'Excited', thLabel: 'ตื่นเต้น > <' },
  { id: 'sleepy', label: 'Chill', thLabel: 'ง่วงสบาย' },
  { id: 'wink', label: 'Wink', thLabel: 'ขยิบตา' },
  { id: 'sparkle', label: 'Glossy', thLabel: 'ตากลมแวว' },
];

export const AVATAR_COLOR_PRESETS = DOLPHIN_PRESETS.map((p) => ({ name: p.label, hex: p.color }));

export const STUDIO_COLOR_PALETTE: Array<{ name: string; hex: string }> = [
  { name: 'Crimson', hex: '#E64B3B' },
  { name: 'Coral', hex: '#EF6840' },
  { name: 'Amber', hex: '#F39C2E' },
  { name: 'Sunny', hex: '#EAB32B' },
  { name: 'Lime', hex: '#7CC644' },
  { name: 'Emerald', hex: '#38B889' },
  { name: 'Teal', hex: '#28A99E' },
  { name: 'Sky', hex: '#4AA8E8' },
  { name: 'Blue', hex: '#2F80ED' },
  { name: 'Indigo', hex: '#3B5BDB' },
  { name: 'Violet', hex: '#7C5CFA' },
  { name: 'Lavender', hex: '#A875F5' },
  { name: 'Magenta', hex: '#D956B5' },
  { name: 'Blush', hex: '#EE7CA9' },
  { name: 'Rosewood', hex: '#A54858' },
  { name: 'Cocoa', hex: '#7A5643' },
  { name: 'Sand', hex: '#CEB696' },
  { name: 'Slate', hex: '#8E929B' },
];

export const AVATAR_SHAPE_OPTIONS: Array<{ id: AvatarShape; label: string }> = [
  { id: 'dolphin', label: 'Dolphin' },
  { id: 'diamond', label: 'Gem' },
  { id: 'cone', label: 'Drop' },
  { id: 'cube', label: 'Cube' },
  { id: 'blob', label: 'Orb' },
  { id: 'cloud', label: 'Cloud' },
];

const VALID_SHAPES = new Set<AvatarShape>(['dolphin', 'diamond', 'cone', 'cube', 'blob', 'cloud']);
const VALID_EXPRESSIONS = new Set<AvatarExpression>(['pill', 'happy', 'bubbles', 'excited', 'sleepy', 'wink', 'sparkle']);

export function profileToAvatarConfig(ag?: Partial<AgentProfile> | null): AgentAvatarConfig {
  const shapeRaw = (ag?.avatar || '').toLowerCase() as AvatarShape;
  const expRaw = (ag?.expression || '').toLowerCase() as AvatarExpression;
  const isCEO = Boolean(ag?.is_lead || ag?.tier === 'ceo' || ag?.id === 'ceo');
  return {
    name: ag?.name || 'CEO Orchestrator',
    shape: VALID_SHAPES.has(shapeRaw) ? shapeRaw : isCEO ? 'dolphin' : 'cube',
    expression: VALID_EXPRESSIONS.has(expRaw) ? expRaw : isCEO ? 'pill' : 'happy',
    color: ag?.color || (isCEO ? '#5EB2F7' : '#38BDF8'),
    style: 'frameless',
  };
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean.split('').map((c) => c + c).join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return [94, 178, 247];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return '#' + [clamp(r), clamp(g), clamp(b)].map((n) => n.toString(16).padStart(2, '0')).join('');
}

function mixHex(hexA: string, hexB: string, weightB: number): string {
  const [r1, g1, b1] = parseHex(hexA);
  const [r2, g2, b2] = parseHex(hexB);
  const w = Math.max(0, Math.min(1, weightB));
  return toHex(r1 + (r2 - r1) * w, g1 + (g2 - g1) * w, b1 + (b2 - b1) * w);
}

function ClayDolphinSvg({
  color,
  expression,
  className,
}: {
  color: string;
  expression: AvatarExpression;
  className?: string;
}) {
  const rawId = React.useId();
  const uid = React.useMemo(() => rawId.replace(/[^a-zA-Z0-9_-]/g, ''), [rawId]);
  const highlight = mixHex(color, '#FFFFFF', 0.44);
  const softLight = mixHex(color, '#FFFFFF', 0.16);
  const shade = mixHex(color, '#120E24', 0.24);
  const deepShade = mixHex(color, '#090714', 0.42);
  const eyeDark = '#1C1B22';
  const eyeGloss = '#3D3B47';

  return (
    <svg viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" className={cn('overflow-visible select-none', className)} aria-hidden="true">
      <defs>
        <radialGradient id={`${uid}-body`} cx="44%" cy="32%" r="64%" fx="38%" fy="25%">
          <stop offset="0%" stopColor={highlight} />
          <stop offset="34%" stopColor={softLight} />
          <stop offset="68%" stopColor={color} />
          <stop offset="92%" stopColor={shade} />
          <stop offset="100%" stopColor={deepShade} />
        </radialGradient>
        <linearGradient id={`${uid}-dorsal`} x1="25%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stopColor={highlight} />
          <stop offset="55%" stopColor={color} />
          <stop offset="100%" stopColor={shade} />
        </linearGradient>
        <radialGradient id={`${uid}-fin-front`} cx="35%" cy="22%" r="75%">
          <stop offset="0%" stopColor={highlight} />
          <stop offset="52%" stopColor={color} />
          <stop offset="100%" stopColor={shade} />
        </radialGradient>
        <radialGradient id={`${uid}-fin-far`} cx="30%" cy="20%" r="80%">
          <stop offset="0%" stopColor={color} />
          <stop offset="65%" stopColor={shade} />
          <stop offset="100%" stopColor={deepShade} />
        </radialGradient>
        <radialGradient id={`${uid}-bubble`} cx="32%" cy="28%" r="68%">
          <stop offset="0%" stopColor={highlight} />
          <stop offset="55%" stopColor={color} />
          <stop offset="100%" stopColor={shade} />
        </radialGradient>
        <radialGradient id={`${uid}-sheen`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.46" />
          <stop offset="65%" stopColor="#FFFFFF" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
        <filter id={`${uid}-shadow`} x="-15%" y="-15%" width="130%" height="135%">
          <feDropShadow dx="0" dy="3" stdDeviation="2.5" floodColor="#000000" floodOpacity="0.22" />
        </filter>
        <filter id={`${uid}-eye-shadow`} x="-35%" y="-35%" width="170%" height="170%">
          <feDropShadow dx="0" dy="1.4" stdDeviation="1" floodColor="#000000" floodOpacity="0.28" />
        </filter>
      </defs>

      {expression === 'bubbles' && (
        <g filter={`url(#${uid}-shadow)`}>
          <circle cx="21" cy="34" r="4.6" fill={`url(#${uid}-bubble)`} />
          <circle cx="80" cy="17" r="3.6" fill={`url(#${uid}-bubble)`} />
          <circle cx="93" cy="21" r="5.6" fill={`url(#${uid}-bubble)`} />
          <circle cx="97" cy="34" r="3.4" fill={`url(#${uid}-bubble)`} />
        </g>
      )}

      <g filter={`url(#${uid}-shadow)`}>
        <path d="M78 72 C85 72, 92 77, 92 84 C92 89, 86 91, 80 87 C75 84, 73 78, 78 72 Z" fill={`url(#${uid}-fin-far)`} />
        <path d="M27 79 C31 85, 37 91, 44 89 C49 87, 50 81, 46 76 C40 73, 31 74, 27 79 Z" fill={`url(#${uid}-fin-far)`} />
        <path d="M36 37 C34 26, 33 16, 40 14 C46 13, 52 19, 57 29 C50 32, 42 35, 36 37 Z" fill={`url(#${uid}-dorsal)`} />
        <path d="M40 31 C53 23, 73 24, 86 36 C94 44, 98 54, 100 62 C104 66, 106 72, 102 78 C97 84, 86 85, 73 84 C61 84, 49 83, 39 82 C32 84, 22 93, 14 94 C8 94, 5 89, 8 83 C11 78, 17 75, 21 69 C24 59, 28 40, 40 31 Z" fill={`url(#${uid}-body)`} />
        <path d="M23 78 C36 81, 68 82, 97 77 C93 83, 81 85, 67 84 C52 84, 34 83, 23 78 Z" fill={deepShade} opacity="0.32" />
        <ellipse cx="58" cy="39" rx="18" ry="10" transform="rotate(-14 58 39)" fill={`url(#${uid}-sheen)`} />
        <ellipse cx="91" cy="68" rx="7" ry="4.2" transform="rotate(-8 91 68)" fill="#FFFFFF" opacity="0.18" />
        <path d="M44 69 C49 67, 56 71, 56 77 C56 83, 49 91, 42 91 C37 91, 35 85, 38 78 C40 73, 41 70, 44 69 Z" fill={`url(#${uid}-fin-front)`} />
        <path d="M45 69 C50 68, 55 72, 55 77" stroke={highlight} strokeWidth="1.2" strokeLinecap="round" opacity="0.45" />
      </g>

      <g filter={`url(#${uid}-eye-shadow)`}>
        {expression === 'pill' && (
          <>
            <rect x="64.5" y="47.5" width="7.2" height="15" rx="3.6" transform="rotate(-4 68 55)" fill={eyeDark} />
            <rect x="66.2" y="49.5" width="1.8" height="5" rx="0.9" transform="rotate(-4 68 55)" fill={eyeGloss} opacity="0.7" />
            <rect x="81.5" y="45.8" width="6.4" height="14.2" rx="3.2" transform="rotate(-5 84.5 53)" fill={eyeDark} />
            <rect x="83" y="47.6" width="1.6" height="4.6" rx="0.8" transform="rotate(-5 84.5 53)" fill={eyeGloss} opacity="0.7" />
          </>
        )}
        {expression === 'happy' && (
          <>
            <path d="M61.5 59.5 C63.5 50.5, 72.5 50.5, 74.8 58.8" stroke={eyeDark} strokeWidth="4.6" strokeLinecap="round" />
            <path d="M80.5 57.5 C82.3 49.2, 90.2 49.2, 92.2 57" stroke={eyeDark} strokeWidth="4.4" strokeLinecap="round" />
          </>
        )}
        {(expression === 'bubbles' || expression === 'sparkle') && (
          <>
            <circle cx="69" cy="56.5" r="7.2" fill={eyeDark} />
            <circle cx="66.6" cy="53.6" r="2.3" fill="#FFFFFF" />
            <circle cx="71.6" cy="59.4" r="1" fill="#FFFFFF" opacity="0.55" />
            <circle cx="87" cy="54.2" r="6.4" fill={eyeDark} />
            <circle cx="84.9" cy="51.6" r="2" fill="#FFFFFF" />
            <circle cx="89.4" cy="56.8" r="0.9" fill="#FFFFFF" opacity="0.55" />
          </>
        )}
        {expression === 'excited' && (
          <>
            <path d="M64 49.5 L74.5 55.2 L64.5 61.5" stroke={eyeDark} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M91.5 47.5 L82.5 53.6 L91.8 59.2" stroke={eyeDark} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
          </>
        )}
        {expression === 'sleepy' && (
          <>
            <path d="M61.5 57.8 L74 57" stroke={eyeDark} strokeWidth="4.4" strokeLinecap="round" />
            <path d="M82 56.2 L91.8 55.5" stroke={eyeDark} strokeWidth="4.2" strokeLinecap="round" />
          </>
        )}
        {expression === 'wink' && (
          <>
            <path d="M62.5 59.5 C64.5 50.8, 73.5 50.8, 75.5 59" stroke={eyeDark} strokeWidth="4.5" strokeLinecap="round" />
            <rect x="83.2" y="47.5" width="6.2" height="13.5" rx="3.1" transform="rotate(-4 86.3 54.2)" fill={eyeDark} />
            <rect x="84.7" y="49.2" width="1.5" height="4.2" rx="0.75" transform="rotate(-4 86.3 54.2)" fill={eyeGloss} opacity="0.7" />
          </>
        )}
        {expression === 'worried' && (
          <>
            <path d="M61.5 46.8 Q66.5 45 72 42" stroke={eyeDark} strokeWidth="3.6" strokeLinecap="round" />
            <path d="M81.5 41.8 Q86.5 43.5 91 45.2" stroke={eyeDark} strokeWidth="3.6" strokeLinecap="round" />
            <circle cx="68.5" cy="56" r="5.5" fill={eyeDark} />
            <circle cx="66.7" cy="53.9" r="1.8" fill="#FFFFFF" />
            <circle cx="86.5" cy="54.2" r="5" fill={eyeDark} />
            <circle cx="84.8" cy="52.3" r="1.6" fill="#FFFFFF" />
            <ellipse cx="78.5" cy="67.5" rx="3.6" ry="4.4" transform="rotate(-5 78.5 67.5)" fill={eyeDark} />
          </>
        )}
      </g>
    </svg>
  );
}

export function ClayShapeSvg({
  color,
  shape = 'dolphin',
  expression,
  className,
}: {
  color: string;
  shape?: AvatarShape;
  expression: AvatarExpression;
  className?: string;
}) {
  if (shape === 'dolphin') {
    return <ClayDolphinSvg color={color} expression={expression} className={className} />;
  }

  const rawId = React.useId();
  const uid = React.useMemo(() => rawId.replace(/[^a-zA-Z0-9_-]/g, ''), [rawId]);
  const highlight = mixHex(color, '#FFFFFF', 0.44);
  const softLight = mixHex(color, '#FFFFFF', 0.16);
  const shade = mixHex(color, '#120E24', 0.25);
  const deepShade = mixHex(color, '#090714', 0.44);
  const eyeDark = '#1C1B22';
  const eyeGloss = '#3D3B47';
  const worriedEyeY = shape === 'cone' ? 64 : 58;
  const worriedBrowOuterY = worriedEyeY - 11;
  const worriedBrowInnerY = worriedEyeY - 15;

  return (
    <svg viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" className={cn('overflow-visible select-none', className)} aria-hidden="true">
      <defs>
        <radialGradient id={`${uid}-body`} cx="40%" cy="28%" r="68%" fx="34%" fy="22%">
          <stop offset="0%" stopColor={highlight} />
          <stop offset="35%" stopColor={softLight} />
          <stop offset="70%" stopColor={color} />
          <stop offset="93%" stopColor={shade} />
          <stop offset="100%" stopColor={deepShade} />
        </radialGradient>
        <radialGradient id={`${uid}-bubble`} cx="32%" cy="28%" r="68%">
          <stop offset="0%" stopColor={highlight} />
          <stop offset="55%" stopColor={color} />
          <stop offset="100%" stopColor={shade} />
        </radialGradient>
        <radialGradient id={`${uid}-sheen`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.48" />
          <stop offset="65%" stopColor="#FFFFFF" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
        <filter id={`${uid}-shadow`} x="-15%" y="-15%" width="130%" height="135%">
          <feDropShadow dx="0" dy="4" stdDeviation="3" floodColor="#000000" floodOpacity="0.28" />
        </filter>
        <filter id={`${uid}-eye-shadow`} x="-35%" y="-35%" width="170%" height="170%">
          <feDropShadow dx="0" dy="1.4" stdDeviation="1" floodColor="#000000" floodOpacity="0.28" />
        </filter>
      </defs>

      {expression === 'bubbles' && (
        <g filter={`url(#${uid}-shadow)`}>
          <circle cx="20" cy="30" r="4.5" fill={`url(#${uid}-bubble)`} />
          <circle cx="94" cy="20" r="5.5" fill={`url(#${uid}-bubble)`} />
          <circle cx="99" cy="34" r="3.4" fill={`url(#${uid}-bubble)`} />
        </g>
      )}

      <g filter={`url(#${uid}-shadow)`}>
        {shape === 'diamond' && <rect x="22" y="22" width="76" height="76" rx="22" transform="rotate(45 60 60)" fill={`url(#${uid}-body)`} />}
        {shape === 'cube' && <rect x="17" y="19" width="86" height="82" rx="26" fill={`url(#${uid}-body)`} />}
        {shape === 'cone' && <path d="M52 18 C57 12, 65 12, 70 18 L99 66 C106 78, 99 98, 82 100 L38 100 C21 98, 14 78, 21 66 Z" fill={`url(#${uid}-body)`} />}
        {shape === 'blob' && <circle cx="60" cy="60" r="42" fill={`url(#${uid}-body)`} />}
        {shape === 'cloud' && <path d="M37 89 C23 89, 14 79, 14 66 C14 55, 22 46, 33 44 C36 30, 48 21, 63 21 C78 21, 90 31, 92 46 C101 49, 107 57, 107 67 C107 79, 98 89, 85 89 Z" fill={`url(#${uid}-body)`} />}
        <ellipse cx="52" cy="36" rx="18" ry="9" transform="rotate(-14 52 36)" fill={`url(#${uid}-sheen)`} />
      </g>

      <g filter={`url(#${uid}-eye-shadow)`}>
        {expression === 'happy' ? (
          <>
            <path d="M42 63 C44.5 54, 53.5 54, 56 63" stroke={eyeDark} strokeWidth="4.8" strokeLinecap="round" />
            <path d="M65 63 C67.5 54, 76.5 54, 79 63" stroke={eyeDark} strokeWidth="4.8" strokeLinecap="round" />
          </>
        ) : (expression === 'bubbles' || expression === 'sparkle') ? (
          <>
            <circle cx="48" cy={shape === 'cone' ? 66 : 60} r="7.4" fill={eyeDark} />
            <circle cx="45.6" cy={shape === 'cone' ? 63.1 : 57.1} r="2.4" fill="#FFFFFF" />
            <circle cx="50.6" cy={shape === 'cone' ? 68.8 : 62.8} r="1.05" fill="#FFFFFF" opacity="0.6" />
            <circle cx="72" cy={shape === 'cone' ? 66 : 60} r="7.4" fill={eyeDark} />
            <circle cx="69.6" cy={shape === 'cone' ? 63.1 : 57.1} r="2.4" fill="#FFFFFF" />
            <circle cx="74.6" cy={shape === 'cone' ? 68.8 : 62.8} r="1.05" fill="#FFFFFF" opacity="0.6" />
          </>
        ) : expression === 'wink' ? (
          <>
            <path d="M42 63 C44.5 54, 53.5 54, 56 63" stroke={eyeDark} strokeWidth="4.8" strokeLinecap="round" />
            <rect x="67.5" y="53" width="7.2" height="15" rx="3.6" fill={eyeDark} />
            <rect x="69.2" y="55" width="1.8" height="4.8" rx="0.9" fill={eyeGloss} opacity="0.7" />
          </>
        ) : expression === 'excited' ? (
          <>
            <path d="M43 53 L54 60 L43 67" stroke={eyeDark} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M78 53 L67 60 L78 67" stroke={eyeDark} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
          </>
        ) : expression === 'sleepy' ? (
          <>
            <path d="M42 62 L55 62" stroke={eyeDark} strokeWidth="4.6" strokeLinecap="round" />
            <path d="M66 62 L79 62" stroke={eyeDark} strokeWidth="4.6" strokeLinecap="round" />
          </>
        ) : expression === 'worried' ? (
          <>
            <path d={`M41 ${worriedBrowOuterY} Q47.5 ${worriedBrowOuterY - 1.5} 53.5 ${worriedBrowInnerY}`} stroke={eyeDark} strokeWidth="4.2" strokeLinecap="round" />
            <path d={`M66.5 ${worriedBrowInnerY} Q72.5 ${worriedBrowOuterY - 1.5} 79 ${worriedBrowOuterY}`} stroke={eyeDark} strokeWidth="4.2" strokeLinecap="round" />
            <circle cx="48" cy={worriedEyeY} r="5.6" fill={eyeDark} />
            <circle cx="46.2" cy={worriedEyeY - 2} r="1.9" fill="#FFFFFF" />
            <circle cx="72" cy={worriedEyeY} r="5.6" fill={eyeDark} />
            <circle cx="70.2" cy={worriedEyeY - 2} r="1.9" fill="#FFFFFF" />
            <ellipse cx="60" cy={worriedEyeY + 14} rx="4" ry="4.8" fill={eyeDark} />
          </>
        ) : (
          <>
            <rect x={shape === 'diamond' ? 47 : 44.5} y={shape === 'cone' ? 58 : 53} width="7.2" height="15" rx="3.6" fill={eyeDark} />
            <rect x={(shape === 'diamond' ? 47 : 44.5) + 1.7} y={(shape === 'cone' ? 58 : 53) + 2} width="1.8" height="4.8" rx="0.9" fill={eyeGloss} opacity="0.7" />
            <rect x={shape === 'diamond' ? 66 : 68.5} y={shape === 'cone' ? 58 : 53} width="7.2" height="15" rx="3.6" fill={eyeDark} />
            <rect x={(shape === 'diamond' ? 66 : 68.5) + 1.7} y={(shape === 'cone' ? 58 : 53) + 2} width="1.8" height="4.8" rx="0.9" fill={eyeGloss} opacity="0.7" />
          </>
        )}
      </g>
    </svg>
  );
}

const ACTIVITY_EXPRESSION_OVERRIDE: Partial<Record<AgentActivity, AvatarExpression>> = {
  working: 'excited',
  awaiting: 'wink',
  error: 'worried',
};

export function AgentAvatar({
  avatar,
  size = 'md',
  className,
  activity,
  activityLabel,
}: {
  avatar: AgentAvatarConfig;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  activity?: AgentActivity;
  activityLabel?: string;
}) {
  const sizeStyles = {
    xs: { box: 'size-6 rounded-lg', glyph: 'size-5', dot: 'size-2' },
    sm: { box: 'size-8 rounded-xl', glyph: 'size-7', dot: 'size-2.5' },
    md: { box: 'size-10 rounded-xl', glyph: 'size-9', dot: 'size-2.5' },
    lg: { box: 'size-16 rounded-2xl', glyph: 'size-14', dot: 'size-3.5' },
    xl: { box: 'size-24 rounded-3xl', glyph: 'size-20', dot: 'size-4' },
  }[size];

  const resolvedExpression: AvatarExpression =
    (activity && ACTIVITY_EXPRESSION_OVERRIDE[activity]) ?? avatar.expression;
  const resolvedLabel = activity ? activityLabel || formatAgentActivityLabel(activity) : undefined;
  const ariaLabel = resolvedLabel ? `${avatar.name} (${resolvedLabel})` : `${avatar.name} (${avatar.expression})`;
  const glyphClassName = cn(
    sizeStyles.glyph,
    activity === 'working' && 'avatar-activity-working',
    activity === 'error' && 'avatar-activity-error'
  );
  const showDot = activity === 'working' || activity === 'awaiting' || activity === 'error';
  const dotElement = showDot ? (
    <span
      aria-hidden="true"
      data-testid="agent-activity-dot"
      data-activity-dot={activity}
      className={cn(
        'pointer-events-none absolute -right-0.5 -bottom-0.5 rounded-full ring-2 ring-white dark:ring-[#0c0c0f]',
        sizeStyles.dot,
        activity === 'working' && 'bg-emerald-400 motion-safe:animate-pulse',
        activity === 'awaiting' && 'bg-amber-400',
        activity === 'error' && 'bg-rose-500'
      )}
    />
  ) : null;

  if (avatar.style === 'frameless') {
    return (
      <span
        data-activity={activity}
        title={resolvedLabel}
        className={cn('inline-grid shrink-0 place-items-center transition-transform duration-150', activity && 'relative', sizeStyles.box, className)}
        aria-label={ariaLabel}
      >
        <ClayShapeSvg color={avatar.color} shape={avatar.shape ?? 'dolphin'} expression={resolvedExpression} className={glyphClassName} />
        {dotElement}
      </span>
    );
  }

  const inlineStyle: React.CSSProperties =
    avatar.style === 'dark'
      ? { backgroundColor: '#111114', borderColor: '#27272A' }
      : { backgroundColor: `${avatar.color}1C`, borderColor: `${avatar.color}4D` };

  return (
    <span
      style={inlineStyle}
      data-activity={activity}
      title={resolvedLabel}
      className={cn('inline-grid shrink-0 place-items-center border transition-colors duration-150', activity && 'relative', sizeStyles.box, className)}
      aria-label={ariaLabel}
    >
      <ClayShapeSvg color={avatar.color} shape={avatar.shape ?? 'dolphin'} expression={resolvedExpression} className={glyphClassName} />
      {dotElement}
    </span>
  );
}

export function AvatarCustomizer({
  avatar,
  onChange,
}: {
  avatar: AgentAvatarConfig;
  onChange: (next: AgentAvatarConfig) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">รูปทรงตัวละคร (3D Clay Shape)</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {AVATAR_SHAPE_OPTIONS.map((sh) => {
            const active = (avatar.shape ?? 'dolphin') === sh.id;
            return (
              <button
                key={sh.id}
                type="button"
                onClick={() => onChange({ ...avatar, shape: sh.id })}
                className={cn(
                  'flex flex-col items-center gap-1 rounded-xl border p-2 transition-colors',
                  active
                    ? 'border-blue-600 bg-blue-50/40 dark:border-blue-500 dark:bg-blue-950/30'
                    : 'border-zinc-200 bg-white hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:bg-zinc-900'
                )}
              >
                <ClayShapeSvg color={avatar.color} shape={sh.id} expression={avatar.expression} className="size-8" />
                <span className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300">{sh.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">สีหน้า (Expression)</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {EXPRESSION_OPTIONS.map((exp) => {
            const active = avatar.expression === exp.id;
            return (
              <button
                key={exp.id}
                type="button"
                onClick={() => onChange({ ...avatar, expression: exp.id })}
                className={cn(
                  'flex items-center gap-2 rounded-xl border p-2 text-left transition-colors',
                  active
                    ? 'border-blue-600 bg-blue-50/40 dark:border-blue-500 dark:bg-blue-950/30'
                    : 'border-zinc-200 bg-white hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:bg-zinc-900'
                )}
              >
                <ClayShapeSvg color={avatar.color} shape={avatar.shape ?? 'dolphin'} expression={exp.id} className="size-7 shrink-0" />
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">{exp.label}</p>
                  <p className="truncate text-[10px] text-zinc-500 dark:text-zinc-400">{exp.thLabel}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">สีตัวละคร</p>
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 cursor-pointer hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800">
            <Palette className="size-3.5 text-zinc-500" />
            <span>Custom</span>
            <input
              type="color"
              value={avatar.color}
              onChange={(e) => onChange({ ...avatar, color: e.target.value })}
              className="size-4 cursor-pointer border-0 bg-transparent p-0"
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          {STUDIO_COLOR_PALETTE.map((sw) => {
            const active = avatar.color.toLowerCase() === sw.hex.toLowerCase();
            return (
              <button
                key={sw.hex}
                type="button"
                onClick={() => onChange({ ...avatar, color: sw.hex })}
                title={sw.name}
                className={cn(
                  'size-7 rounded-full border transition-transform hover:scale-110',
                  active ? 'ring-2 ring-blue-500 ring-offset-2 ring-offset-white dark:ring-offset-zinc-950 scale-105' : 'border-black/15'
                )}
                style={{ backgroundColor: sw.hex }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

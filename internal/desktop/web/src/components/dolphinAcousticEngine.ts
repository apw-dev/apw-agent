export type AcousticEffectKind = 'whistle' | 'sonar' | 'harmony';
export type AcousticOverride = 'auto' | AcousticEffectKind;

export interface Point2D {
  x: number;
  y: number;
}

export interface AcousticLink {
  from: string;
  to: string;
}

export class DolphinAcousticSynth {
  private ctx: AudioContext | null = null;
  public enabled = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    } catch {
      this.enabled = false;
      return null;
    }
  }

  public toggle(): boolean {
    this.enabled = !this.enabled;
    if (this.enabled && !this.ensureContext()) {
      this.enabled = false;
    }
    return this.enabled;
  }

  public playSonar(pitchMult = 1.0): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      for (let i = 0; i < 3; i++) {
        const t = now + i * 0.11;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(2400 * pitchMult, t);
        osc.frequency.exponentialRampToValueAtTime(720 * pitchMult, t + 0.045);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(0.05, t + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.065);
      }
    } catch {
      // ignore
    }
  }

  public playWhistle(pitchMult = 1.0): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      osc.type = 'sine';
      const base = 1150 * pitchMult;
      osc.frequency.setValueAtTime(base * 0.85, now);
      osc.frequency.exponentialRampToValueAtTime(base * 1.48, now + 0.16);
      osc.frequency.exponentialRampToValueAtTime(base * 1.08, now + 0.34);
      osc.frequency.exponentialRampToValueAtTime(base * 1.32, now + 0.52);
      lfo.frequency.setValueAtTime(22, now);
      lfoGain.gain.setValueAtTime(34, now);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.055, now + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.58);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      lfo.start(now);
      osc.stop(now + 0.6);
      lfo.stop(now + 0.6);
    } catch {
      // ignore
    }
  }

  public playHarmony(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.04);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.04);
        gain.gain.linearRampToValueAtTime(0.028, now + idx * 0.04 + 0.08);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.04);
        osc.stop(now + 0.9);
      });
    } catch {
      // ignore
    }
  }

  public dispose(): void {
    this.enabled = false;
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}

export class AcousticSpark {
  private x: number;
  private y: number;
  private vx: number;
  private vy: number;
  private hue: number;
  private life = 1;
  private decay: number;
  private size: number;

  constructor(x: number, y: number, hue: number) {
    this.x = x;
    this.y = y;
    const angle = Math.random() * Math.PI * 2;
    const speed = 0.25 + Math.random() * 0.85;
    this.vx = Math.cos(angle) * speed;
    this.vy = Math.sin(angle) * speed - 0.12;
    this.hue = hue;
    this.decay = 0.024 + Math.random() * 0.024;
    this.size = 1.3 + Math.random() * 1.9;
  }

  public update(dtScale = 1): boolean {
    this.x += this.vx * dtScale;
    this.y += this.vy * dtScale;
    this.life -= this.decay * dtScale;
    return this.life > 0;
  }

  public draw(ctx: CanvasRenderingContext2D): void {
    const r = this.size * this.life;
    ctx.beginPath();
    ctx.arc(this.x, this.y, r * 2.4, 0, Math.PI * 2);
    ctx.fillStyle = `hsla(${this.hue}, 100%, 65%, ${this.life * 0.25})`;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(this.x, this.y, r, 0, Math.PI * 2);
    ctx.fillStyle = `hsla(${this.hue}, 100%, 88%, ${this.life})`;
    ctx.fill();
  }
}

export class ArrivalHalo {
  private x: number;
  private y: number;
  private hue: number;
  private radius = 26;
  private maxRadius = 82;
  private alpha = 0.85;

  constructor(x: number, y: number, hue: number) {
    this.x = x;
    this.y = y;
    this.hue = hue;
  }

  public update(dtScale = 1): boolean {
    this.radius += 2.2 * dtScale;
    this.alpha = Math.max(0, 1 - (this.radius - 26) / (this.maxRadius - 26));
    return this.radius < this.maxRadius;
  }

  public draw(ctx: CanvasRenderingContext2D): void {
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.radius, 0, Math.PI * 2);
    ctx.strokeStyle = `hsla(${this.hue}, 100%, 65%, ${this.alpha * 0.22})`;
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = `hsla(${this.hue}, 100%, 76%, ${this.alpha * 0.65})`;
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
}

export class AgentWhistleRibbon {
  private start: Point2D;
  private end: Point2D;
  private hue: number;
  private progress = 0;
  private speed = 0.022;
  private tailLength = 0.52;
  private phase = Math.random() * Math.PI * 2;
  private amplitude = 14 + Math.random() * 7;
  private curveSign: number;
  private arrived = false;

  constructor(start: Point2D, end: Point2D, hue = 198, curveSign = 1) {
    this.start = { ...start };
    this.end = { ...end };
    this.hue = hue;
    this.curveSign = curveSign;
  }

  public update(particles: AcousticSpark[], ripples: ArrivalHalo[], dtScale = 1): boolean {
    this.progress += this.speed * dtScale;
    this.phase += 0.24 * dtScale;
    if (this.progress < 1 && particles.length < 75 && Math.random() < 0.45 * dtScale) {
      const pt = this.getPoint(this.progress, 0);
      particles.push(new AcousticSpark(pt.x, pt.y, this.hue + (Math.random() * 30 - 15)));
    }
    if (!this.arrived && this.progress >= 0.98) {
      this.arrived = true;
      ripples.push(new ArrivalHalo(this.end.x, this.end.y, this.hue));
    }
    return this.progress - this.tailLength < 1.05;
  }

  private getPoint(t: number, phaseOff = 0, ampScale = 1): Point2D {
    const dx = this.end.x - this.start.x;
    const dy = this.end.y - this.start.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;
    const arch = Math.sin(t * Math.PI) * 18 * this.curveSign;
    const env = Math.sin(t * Math.PI);
    const wave = Math.sin(t * 15 - this.phase + phaseOff) * this.amplitude * ampScale * env;
    return {
      x: this.start.x + dx * t + nx * (arch + wave),
      y: this.start.y + dy * t + ny * (arch + wave),
    };
  }

  public draw(ctx: CanvasRenderingContext2D): void {
    const tStart = Math.max(0, this.progress - this.tailLength);
    const tEnd = Math.min(1, this.progress);
    if (tEnd <= tStart) return;
    const strands = [
      { phaseOff: 0, amp: 1.0, width: 2.2, glowW: 7.5, hueOff: 0, alpha: 0.92 },
      { phaseOff: 2.1, amp: 0.65, width: 1.3, glowW: 4.5, hueOff: -25, alpha: 0.62 },
      { phaseOff: 4.2, amp: 1.25, width: 0.95, glowW: 0, hueOff: 28, alpha: 0.4 },
    ];
    const segments = 22;
    const fadeOut = this.progress > 1 ? Math.max(0, 1 - (this.progress - 1) / this.tailLength) : 1;
    ctx.lineCap = 'round';
    for (const s of strands) {
      ctx.beginPath();
      for (let i = 0; i <= segments; i++) {
        const frac = i / segments;
        const t = tStart + (tEnd - tStart) * frac;
        const pt = this.getPoint(t, s.phaseOff, s.amp * Math.sin(frac * Math.PI));
        if (i === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      const alpha = s.alpha * fadeOut;
      if (s.glowW > 0) {
        ctx.strokeStyle = `hsla(${this.hue + s.hueOff}, 100%, 62%, ${alpha * 0.22})`;
        ctx.lineWidth = s.glowW;
        ctx.stroke();
      }
      ctx.strokeStyle = `hsla(${this.hue + s.hueOff}, 95%, 74%, ${alpha})`;
      ctx.lineWidth = s.width;
      ctx.stroke();
    }
    if (this.progress <= 1) {
      const head = this.getPoint(tEnd, 0, 1);
      ctx.beginPath();
      ctx.arc(head.x, head.y, 10, 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${this.hue}, 100%, 66%, 0.24)`;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(head.x, head.y, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }
  }
}

export class AgentSonarArc {
  private x: number;
  private y: number;
  private target: Point2D;
  private angle: number;
  private dist: number;
  private radius = 28;
  private maxRadius: number;
  private speed: number;
  private spread: number;
  private hue: number;
  private isEcho: boolean;
  private alpha: number;
  private bounced = false;

  constructor(start: Point2D, end: Point2D, hue = 195, isEcho = false) {
    this.x = start.x;
    this.y = start.y;
    this.target = { ...end };
    this.angle = Math.atan2(end.y - start.y, end.x - start.x);
    this.dist = Math.hypot(end.x - start.x, end.y - start.y);
    this.maxRadius = isEcho ? this.dist * 0.72 : this.dist + 20;
    this.speed = isEcho ? 5.2 : 6.6;
    this.spread = isEcho ? 0.75 : 0.92;
    this.hue = hue;
    this.isEcho = isEcho;
    this.alpha = isEcho ? 0.72 : 0.92;
  }

  public update(sonarList: AgentSonarArc[], ripples: ArrivalHalo[], dtScale = 1): boolean {
    this.radius += this.speed * dtScale;
    const prog = this.radius / Math.max(1, this.maxRadius);
    this.alpha = Math.max(0, (1 - prog) * (this.isEcho ? 0.72 : 0.95));
    if (!this.isEcho && !this.bounced && this.radius >= this.dist - 24) {
      this.bounced = true;
      ripples.push(new ArrivalHalo(this.target.x, this.target.y, this.hue));
      sonarList.push(new AgentSonarArc(this.target, { x: this.x, y: this.y }, 46, true));
    }
    return this.radius < this.maxRadius && this.alpha > 0.015;
  }

  public draw(ctx: CanvasRenderingContext2D): void {
    const a1 = this.angle - this.spread * 0.5;
    const a2 = this.angle + this.spread * 0.5;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.radius, a1, a2);
    ctx.strokeStyle = `hsla(${this.hue}, 100%, 62%, ${this.alpha * 0.24})`;
    ctx.lineWidth = this.isEcho ? 6 : 8;
    ctx.stroke();
    ctx.strokeStyle = `hsla(${this.hue}, 100%, 74%, ${this.alpha})`;
    ctx.lineWidth = this.isEcho ? 1.8 : 2.4;
    ctx.stroke();
    if (this.radius > 38) {
      ctx.beginPath();
      ctx.setLineDash([3, 7]);
      ctx.arc(this.x, this.y, this.radius - 9, a1 + 0.05, a2 - 0.05);
      ctx.strokeStyle = `hsla(${this.hue + 18}, 95%, 82%, ${this.alpha * 0.45})`;
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (!this.isEcho && this.alpha > 0.2) {
      ctx.fillStyle = `hsla(${this.hue - 10}, 100%, 92%, ${this.alpha})`;
      for (let i = 1; i <= 3; i++) {
        const a = a1 + (a2 - a1) * (i / 4);
        ctx.beginPath();
        ctx.arc(this.x + Math.cos(a) * this.radius, this.y + Math.sin(a) * this.radius, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

export class AgentHarmonyRing {
  private x: number;
  private y: number;
  private radius = 22;
  private maxRadius = 250;
  private hue: number;
  private alpha = 0.85;
  private phase = Math.random() * Math.PI * 2;

  constructor(x: number, y: number, hue = 165) {
    this.x = x;
    this.y = y;
    this.hue = hue;
  }

  public update(dtScale = 1): boolean {
    this.radius += 3.2 * dtScale;
    this.phase += 0.09 * dtScale;
    const prog = this.radius / this.maxRadius;
    this.alpha = Math.max(0, (1 - prog) * 0.85);
    return this.radius < this.maxRadius;
  }

  public draw(ctx: CanvasRenderingContext2D): void {
    ctx.beginPath();
    const steps = 48;
    for (let i = 0; i <= steps; i++) {
      const theta = (i / steps) * Math.PI * 2;
      const wobble = Math.sin(theta * 8 + this.phase) * 4.2 * this.alpha;
      const r = this.radius + wobble;
      const px = this.x + Math.cos(theta) * r;
      const py = this.y + Math.sin(theta) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.strokeStyle = `hsla(${this.hue}, 100%, 58%, ${this.alpha * 0.22})`;
    ctx.lineWidth = 6.5;
    ctx.stroke();
    ctx.strokeStyle = `hsla(${this.hue}, 95%, 70%, ${this.alpha})`;
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
}

export function drawPodMeshAndTracks(
  ctx: CanvasRenderingContext2D,
  centers: Record<string, Point2D>,
  links: AcousticLink[],
  isFullPod: boolean,
  agentHueMap: Record<string, number>,
  trackOrbProgress: number
): void {
  const ids = Object.keys(centers);
  if (ids.length < 2) return;
  ctx.save();
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 6]);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.13)';
  ctx.beginPath();
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = centers[ids[i]];
      const b = centers[ids[j]];
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
  }
  ctx.stroke();
  ctx.setLineDash([]);

  for (const link of links) {
    const start = centers[link.from];
    const end = centers[link.to];
    if (!start || !end) continue;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dist = Math.hypot(dx, dy) || 1;
    const pad = Math.min(54, dist * 0.22);
    const x1 = start.x + (dx / dist) * pad;
    const y1 = start.y + (dy / dist) * pad;
    const x2 = end.x - (dx / dist) * pad;
    const y2 = end.y - (dy / dist) * pad;
    const hue = isFullPod ? 162 : (agentHueMap[link.from] ?? 198);

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = `hsla(${hue}, 95%, 70%, 0.28)`;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    const orbX = x1 + (x2 - x1) * trackOrbProgress;
    const orbY = y1 + (y2 - y1) * trackOrbProgress;
    ctx.globalCompositeOperation = 'lighter';
    ctx.beginPath();
    ctx.arc(orbX, orbY, 9, 0, Math.PI * 2);
    ctx.fillStyle = `hsla(${hue}, 100%, 60%, 0.22)`;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(orbX, orbY, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = `hsla(${hue}, 100%, 86%, 0.95)`;
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.restore();
}

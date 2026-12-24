// Dry-witted, cocky Earth Defense radio chatter. Original lines, no borrowed IP.

export type QuipKind =
  | 'wave'
  | 'horde'
  | 'multikill'
  | 'lowhp'
  | 'boss'
  | 'boss_phase'
  | 'boss_kill'
  | 'revive'
  | 'downed'
  | 'pickup'
  | 'start'
  | 'victory';

const LINES: Record<QuipKind, string[]> = {
  start: [
    'Vanguard operative online. Try not to make the paperwork interesting.',
    'Boots on the ground. Somebody tell the hostiles the schedule changed.',
    'Radio check. I am armed, under-caffeinated, and wildly overqualified.',
  ],
  wave: [
    'Incoming. I hope they brought enough bodies to justify the commute.',
    'Fresh wave. Keep your crosshair calm and your mouth shut, rookie.',
    'They keep sending more. Someone clearly skipped the briefing.',
    'Hostiles inbound. Aim for the glowing bits; that is why we put them there.',
  ],
  horde: [
    'Director is cranking the tempo. Welcome to the discount buffet.',
    'Surge incoming! If you can duck, you can survive.',
    'That is a lot of teeth for one courtyard. Make it hurt.',
  ],
  multikill: [
    'Clean sweep. I would apologize to the furniture, but it started it.',
    'Chain kill! Somebody update the casualty spreadsheet.',
    'Multiple down. That is what passing fundamentals looks like.',
    'Double-tap rhythm. Very tidy, very loud.',
  ],
  lowhp: [
    'I am running on armor plating and sheer spite. Find me a medkit.',
    'Health bar is filing a complaint. Patch me up or duck behind cover.',
    'That last hit was rude. Return the favor from behind something solid.',
  ],
  boss: [
    'Big one just walked in. I am going to need a bigger ammo budget.',
    'Armored flagship detected. Aim for the pylons before it ruins my paint job.',
    'Boss on the field. Feel free to cheer; I will be busy dodging.',
  ],
  boss_phase: [
    'It is angry now. Good, angry things make mistakes.',
    'Phase shift. Shields up, sense of humor optional.',
    'It switched to rage mode. I switched to sarcasm.',
  ],
  boss_kill: [
    'Scrap heap achieved. Somebody get me a medal and a fresh magazine.',
    'Down it goes. I have had less satisfying paperwork.',
    'Target neutralized. Tell the Sun-Engine its appointment is cancelled.',
  ],
  revive: [
    'Back on your feet. Try to stay upright for at least one entire wave.',
    'Revive complete. I am billing you for the dramatic music.',
    'You are alive again. That is one favor; I keep receipts.',
  ],
  downed: [
    'Squadmate is down! Cover me, I am going in.',
    'One of ours is bleeding out. Nobody gets left in the sand.',
  ],
  pickup: [
    'Overcharge in the tank. Let us make this loud.',
    'Fresh toys. Try not to shoot your own boots with them.',
  ],
  victory: [
    'Sun-Engine silenced. I am calling it a successful Tuesday.',
    'Campaign cleared. Same time next apocalypse?',
  ],
};

const COOLDOWNS: Partial<Record<QuipKind, number>> = {
  wave: 6,
  horde: 10,
  multikill: 5,
  lowhp: 14,
  boss: 12,
  boss_phase: 7,
  boss_kill: 6,
  revive: 8,
  downed: 9,
  pickup: 12,
};

/** Deterministic call-sign flavor so a squad of identical handles still reads cleanly. */
export function squadCallsign(handle: string): string {
  const clean = (handle || 'RANGER').trim().toUpperCase().slice(0, 14) || 'RANGER';
  return clean;
}

export class QuipEngine {
  private cooldowns = new Map<QuipKind, number>();
  private timer = 0;
  private muted = false;
  private lastLine = '';
  callsign = 'VANGUARD-1';
  onQuip?: (line: string, callsign: string) => void;
  onRadioCue?: () => void;

  reset(): void {
    this.cooldowns.clear();
    this.lastLine = '';
    this.timer = 0;
  }

  get isMuted(): boolean { return this.muted; }

  toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  tick(dt: number): void {
    this.timer += dt;
    for (const [kind, until] of this.cooldowns) {
      if (until <= this.timer) this.cooldowns.delete(kind);
    }
  }

  say(kind: QuipKind, force = false): string | null {
    if (this.muted || !force) {
      const cd = this.cooldowns.get(kind) ?? 0;
      if (cd > this.timer) return null;
    }
    const pool = LINES[kind];
    let line = pool[Math.floor(Math.random() * pool.length)];
    if (line === this.lastLine && pool.length > 1) {
      line = pool[(pool.indexOf(line) + 1) % pool.length];
    }
    this.lastLine = line;
    this.cooldowns.set(kind, this.timer + (COOLDOWNS[kind] ?? 3));
    this.onRadioCue?.();
    this.onQuip?.(line, this.callsign);
    return line;
  }
}

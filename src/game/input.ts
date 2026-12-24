import { ARENA_HALF, WEAPON_ORDER, type WeaponId } from './types.ts';

export class Input {
  readonly keys = new Set<string>();
  mouseDown = false;
  altMouseDown = false;
  private mouseJustPressed = false;
  private wheelDelta = 0;
  pointerLocked = false;
  private pendingLookX = 0;
  private pendingLookY = 0;

  // Consumed per tick/frame
  lookX = 0;
  lookY = 0;
  justPressedMouse = false;
  justPressedKeys = new Set<string>();

  private canvas: HTMLCanvasElement;
  private onLockChange: (locked: boolean) => void;

  constructor(canvas: HTMLCanvasElement, onLockChange: (locked: boolean) => void) {
    this.canvas = canvas;
    this.onLockChange = onLockChange;
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => this.onKeyUp(e));
    window.addEventListener('mousedown', (e) => this.onMouseDown(e));
    window.addEventListener('mouseup', (e) => this.onMouseUp(e));
    window.addEventListener('mousemove', (e) => this.onMouseMove(e));
    window.addEventListener('wheel', (e) => this.onWheel(e), { passive: true });
    document.addEventListener('pointerlockchange', () => this.handlePointerLockChange());
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  requestLock(): void {
    if (this.pointerLocked) return;
    try {
      // Chrome returns a promise; automation/iframe contexts can reject it.
      const result = this.canvas.requestPointerLock() as unknown as Promise<void> | void;
      if (result && typeof (result as Promise<void>).catch === 'function') {
        void (result as Promise<void>).catch(() => {});
      }
    } catch {
      // Keyboard-only fallback keeps the game playable without pointer lock.
    }
  }

  /** Clear held keys / mouse buttons, e.g. on death or restart. */
  clearHeldInputs(): void {
    this.keys.clear();
    this.justPressedKeys.clear();
    this.mouseDown = false;
    this.altMouseDown = false;
    this.mouseJustPressed = false;
    this.pendingLookX = 0;
    this.pendingLookY = 0;
    this.wheelDelta = 0;
  }

  private handlePointerLockChange(): void {
    this.pointerLocked = document.pointerLockElement === this.canvas;
    if (!this.pointerLocked) {
      this.mouseDown = false;
      this.altMouseDown = false;
      this.mouseJustPressed = false;
    }
    this.onLockChange(this.pointerLocked);
  }

  private normalizeKey(e: KeyboardEvent): string {
    if (e.code && e.code !== 'Unidentified') return e.code;
    if (e.key === ' ') return 'Space';
    if (e.key.length === 1 && /\d/.test(e.key)) return `Digit${e.key}`;
    return e.key;
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (e.repeat) return;
    const key = this.normalizeKey(e);
    this.keys.add(key);
    this.justPressedKeys.add(key);
    // Prevent page scrolling for game keys
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key)) e.preventDefault();
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.keys.delete(this.normalizeKey(e));
  }

  private onMouseDown(e: MouseEvent): void {
    const target = e.target instanceof Element ? e.target : null;
    const inOverlay = !!target && (target.tagName === 'BUTTON' || !!target.closest('.overlay'));
    if (e.button === 2) {
      if (inOverlay) return;
      this.altMouseDown = true;
      return;
    }
    if (e.button !== 0) return;

    // Don't fire when clicking an overlay button.
    if (inOverlay) return;

    if (!this.pointerLocked) {
      this.requestLock();
      // If pointer lock can't be acquired (automation / restricted browser),
      // still allow the click to fire so keyboard-only play remains possible.
      // The menu overlay is excluded above, so this won't cause menu clicks to shoot.
      this.mouseDown = true;
      this.mouseJustPressed = true;
      return;
    }
    this.mouseDown = true;
    this.mouseJustPressed = true;
  }

  private onMouseUp(e: MouseEvent): void {
    if (e.button === 0) this.mouseDown = false;
    if (e.button === 2) this.altMouseDown = false;
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.pointerLocked) return;
    this.pendingLookX += e.movementX;
    this.pendingLookY += e.movementY;
  }

  private onWheel(e: WheelEvent): void {
    if (!this.pointerLocked) return;
    this.wheelDelta += e.deltaY;
  }

  /** Called once per fixed tick to snapshot accumulated input. */
  beginTick(): void {
    this.lookX = this.pendingLookX;
    this.lookY = this.pendingLookY;
    this.pendingLookX = 0;
    this.pendingLookY = 0;
    this.justPressedMouse = this.mouseJustPressed;
    this.mouseJustPressed = false;
  }

  wantsAltFire(): boolean {
    return this.altMouseDown || this.keys.has('KeyE');
  }

  consumeJustPressed(code: string): boolean {
    if (this.justPressedKeys.has(code)) {
      this.justPressedKeys.delete(code);
      return true;
    }
    return false;
  }

  consumeWeaponSwitch(current: WeaponId): WeaponId | null {
    if (this.consumeJustPressed('Digit1') || this.consumeJustPressed('Numpad1')) return 'rifle';
    if (this.consumeJustPressed('Digit2') || this.consumeJustPressed('Numpad2')) return 'shotgun';
    if (this.consumeJustPressed('Digit3') || this.consumeJustPressed('Numpad3')) return 'plasma';
    if (this.consumeJustPressed('Digit4') || this.consumeJustPressed('Numpad4')) return 'rail';
    if (this.consumeJustPressed('Digit5') || this.consumeJustPressed('Numpad5')) return 'cannon';

    let next: WeaponId | null = null;
    if (this.wheelDelta !== 0) {
      const dir = this.wheelDelta > 0 ? 1 : -1;
      const idx = WEAPON_ORDER.indexOf(current);
      next = WEAPON_ORDER[(idx + dir + WEAPON_ORDER.length) % WEAPON_ORDER.length];
      this.wheelDelta = 0;
    } else {
      this.wheelDelta = 0;
    }
    return next;
  }

  moveAxes(): { x: number; z: number } {
    let x = 0;
    let z = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) z -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) z += 1;
    const len = Math.hypot(x, z);
    if (len > 1) {
      x /= len;
      z /= len;
    }
    return { x, z };
  }

  wantsJump(): boolean {
    return this.keys.has('Space');
  }

  wantsSprint(): boolean {
    return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }
}

export function clampToArena(x: number, z: number, radius: number): { x: number; z: number } {
  const limit = ARENA_HALF - 0.8 - radius;
  return {
    x: Math.max(-limit, Math.min(limit, x)),
    z: Math.max(-limit, Math.min(limit, z)),
  };
}

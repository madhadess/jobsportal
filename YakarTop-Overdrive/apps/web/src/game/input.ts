import { Btn, type BtnName } from '@yt/shared';
import type { InputSample, InputSource } from '@yt/network';

/** Yeniden atanabilir eylemler */
export type BindAction = 'forward' | 'back' | 'left' | 'right' | BtnName | 'scoreboard' | 'menu' | 'emote' | 'chat';

export interface Bindings { keys: Record<BindAction, string[]>; }

/** Varsayılan klavye/fare atamaları (KeyboardEvent.code; fare: Mouse0/1/2/3/4) */
export const DEFAULT_BINDINGS: Bindings = {
  keys: {
    forward: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
    Jump: ['Space'], Sprint: ['ShiftLeft'], Dash: ['ShiftLeft'], Slide: ['ControlLeft', 'KeyC'], Dodge: ['AltLeft', 'KeyV'],
    Throw: ['Mouse0'], Catch: ['Mouse2'], Ab1: ['KeyQ'], Ab2: ['KeyE'], Ab3: ['KeyF'], Ult: ['KeyR'], Pass: ['KeyG'],
    scoreboard: ['Tab'], menu: ['Escape'], emote: ['KeyT'], chat: ['Enter'],
  },
};

export interface InputSettings {
  sensitivity: number;       // fare (rad / piksel ×1000)
  invertY: boolean;
  gamepadSensitivity: number;
  deadzone: number;
  aimAssist: boolean;        // yalnızca gamepad: hedefe hafif yavaşlama (rakip konumu ekranda görünür olanlardan)
}

export const DEFAULT_INPUT_SETTINGS: InputSettings = { sensitivity: 2.2, invertY: false, gamepadSensitivity: 3.2, deadzone: 0.15, aimAssist: false };

const BTN_ACTIONS: BtnName[] = ['Jump', 'Sprint', 'Slide', 'Dodge', 'Throw', 'Catch', 'Ab1', 'Ab2', 'Ab3', 'Ult', 'Pass', 'Dash'];

/** Standart gamepad eşlemesi */
const PAD: Partial<Record<BtnName, number[]>> = {
  Jump: [0], Dodge: [1], Slide: [2], Pass: [3], Catch: [6], Throw: [7], Ab1: [4], Ab2: [5], Ab3: [12], Ult: [13], Dash: [10], Sprint: [10],
};

/**
 * Klavye + fare (işaretçi kilidi) + gamepad girdisi. Hareket kamera yaw'ına göre dünya uzayına çevrilir.
 * Simülasyonun beklediği InputSource arayüzünü uygular.
 */
export class PlayerInput implements InputSource {
  bindings: Bindings;
  settings: InputSettings;
  yaw = 0;
  pitch = -0.08;
  enabled = true;
  target = -1;
  private down = new Set<string>();
  private pressedOnce = new Set<string>();
  private el: HTMLElement;
  private padIndex = -1;
  private lastPadButtons: boolean[] = [];
  onUiAction: ((a: 'scoreboard' | 'menu' | 'emote' | 'chat', down: boolean) => void) | null = null;
  usingGamepad = false;
  private disposers: (() => void)[] = [];

  constructor(el: HTMLElement, bindings: Bindings = DEFAULT_BINDINGS, settings: InputSettings = DEFAULT_INPUT_SETTINGS) {
    this.el = el;
    this.bindings = structuredClone(bindings);
    this.settings = { ...settings };
    const on = <K extends keyof WindowEventMap>(t: K, fn: (e: WindowEventMap[K]) => void, target: EventTarget = window) => {
      target.addEventListener(t, fn as EventListener, { passive: false });
      this.disposers.push(() => target.removeEventListener(t, fn as EventListener));
    };
    on('keydown', (e) => {
      if (!this.enabled || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      const code = e.code;
      if (['Tab', 'Space', 'AltLeft', 'AltRight', 'ControlLeft'].includes(code) || this.isGameKey(code)) e.preventDefault();
      if (!this.down.has(code)) this.pressedOnce.add(code);
      this.down.add(code);
      this.uiKey(code, true);
    });
    on('keyup', (e) => { this.down.delete(e.code); this.uiKey(e.code, false); });
    on('blur', () => this.down.clear());
    on('mousedown', (e) => {
      if (!this.enabled) return;
      if (document.pointerLockElement !== this.el) return;
      const code = `Mouse${e.button}`;
      this.down.add(code); this.pressedOnce.add(code);
      e.preventDefault();
    });
    on('mouseup', (e) => this.down.delete(`Mouse${e.button}`));
    on('contextmenu', (e) => { if (document.pointerLockElement === this.el) e.preventDefault(); });
    on('mousemove', (e) => {
      if (!this.enabled || document.pointerLockElement !== this.el) return;
      const s = this.settings.sensitivity / 1000;
      this.yaw -= e.movementX * s;
      this.pitch += (this.settings.invertY ? 1 : -1) * e.movementY * s;
      this.pitch = Math.max(-1.35, Math.min(1.35, this.pitch));
      this.usingGamepad = false;
    });
    on('gamepadconnected', (e) => { this.padIndex = (e as GamepadEvent).gamepad.index; });
    on('gamepaddisconnected', () => { this.padIndex = -1; });
  }

  private isGameKey(code: string): boolean { return Object.values(this.bindings.keys).some((arr) => arr.includes(code)); }

  private uiKey(code: string, down: boolean): void {
    for (const a of ['scoreboard', 'menu', 'emote', 'chat'] as const) if (this.bindings.keys[a].includes(code)) this.onUiAction?.(a, down);
  }

  requestLock(): void { if (document.pointerLockElement !== this.el) void this.el.requestPointerLock?.()?.catch?.(() => undefined); }
  releaseLock(): void { if (document.pointerLockElement === this.el) document.exitPointerLock(); }
  get locked(): boolean { return document.pointerLockElement === this.el; }

  private held(a: BindAction): boolean { return this.bindings.keys[a].some((k) => this.down.has(k) || this.pressedOnce.has(k)); }

  private pollPad(dt: number): { mx: number; mz: number; buttons: number } {
    const pads = navigator.getGamepads?.() ?? [];
    const pad = this.padIndex >= 0 ? pads[this.padIndex] : pads.find((p) => p);
    if (!pad) return { mx: 0, mz: 0, buttons: 0 };
    const dz = this.settings.deadzone;
    const ax = (v: number) => (Math.abs(v) < dz ? 0 : (v - Math.sign(v) * dz) / (1 - dz));
    const lx = ax(pad.axes[0] ?? 0), ly = ax(pad.axes[1] ?? 0), rx = ax(pad.axes[2] ?? 0), ry = ax(pad.axes[3] ?? 0);
    if (Math.abs(rx) + Math.abs(ry) + Math.abs(lx) + Math.abs(ly) > 0.05) this.usingGamepad = true;
    const gs = this.settings.gamepadSensitivity;
    this.yaw -= rx * Math.abs(rx) * gs * dt;
    this.pitch += (this.settings.invertY ? 1 : -1) * ry * Math.abs(ry) * gs * 0.7 * dt;
    this.pitch = Math.max(-1.35, Math.min(1.35, this.pitch));
    let buttons = 0;
    const pb = pad.buttons.map((b) => b.pressed || b.value > 0.5);
    for (const [name, idxs] of Object.entries(PAD) as [BtnName, number[]][]) if (idxs.some((i) => pb[i])) buttons |= Btn[name];
    if (pb[9] && !this.lastPadButtons[9]) this.onUiAction?.('menu', true);
    if (pb[8] !== this.lastPadButtons[8]) this.onUiAction?.('scoreboard', !!pb[8]);
    this.lastPadButtons = pb;
    return { mx: lx, mz: -ly, buttons };
  }

  private lastSample = performance.now();
  sample(): InputSample {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastSample) / 1000);
    this.lastSample = now;
    const pad = this.pollPad(dt);
    if (!this.enabled) { this.pressedOnce.clear(); return { mx: 0, mz: 0, yaw: this.yaw, pitch: this.pitch, buttons: 0, target: -1 }; }
    let f = (this.held('forward') ? 1 : 0) - (this.held('back') ? 1 : 0) + pad.mz;
    let r = (this.held('right') ? 1 : 0) - (this.held('left') ? 1 : 0) + pad.mx;
    const l = Math.hypot(f, r);
    if (l > 1) { f /= l; r /= l; }
    // kamera yaw'ına göre dünya uzayı (yaw 0 = +Z; sağ = -X)
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const mx = sy * f - cy * r;
    const mz = cy * f + sy * r;
    let buttons = pad.buttons;
    for (const a of BTN_ACTIONS) if (this.held(a)) buttons |= Btn[a];
    this.pressedOnce.clear();
    return { mx, mz, yaw: this.yaw, pitch: this.pitch, buttons, target: this.target };
  }

  /** Bir eylem için yeni tuş ataması (çakışan atama kaldırılır, aynı tuşun iki eylemi olabilen Dash/Sprint hariç) */
  rebind(action: BindAction, code: string, slot = 0): void {
    const pairOk = (a: BindAction, b: BindAction) => (a === 'Dash' && b === 'Sprint') || (a === 'Sprint' && b === 'Dash');
    for (const [a, arr] of Object.entries(this.bindings.keys) as [BindAction, string[]][]) {
      if (a !== action && !pairOk(a, action)) this.bindings.keys[a] = arr.filter((k) => k !== code);
    }
    const arr = [...this.bindings.keys[action]];
    arr[slot] = code;
    this.bindings.keys[action] = arr.filter(Boolean);
  }

  setFacing(yaw: number): void { this.yaw = yaw; }

  dispose(): void { this.releaseLock(); for (const d of this.disposers) d(); }
}

export function keyLabel(code: string): string {
  if (code.startsWith('Mouse')) return ['Sol Tık', 'Orta Tık', 'Sağ Tık', 'Fare 4', 'Fare 5'][Number(code.slice(5))] ?? code;
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const map: Record<string, string> = { Space: 'Boşluk', ShiftLeft: 'Sol Shift', ShiftRight: 'Sağ Shift', ControlLeft: 'Sol Ctrl', ControlRight: 'Sağ Ctrl', AltLeft: 'Sol Alt', AltRight: 'Sağ Alt', Escape: 'Esc', Enter: 'Enter', Tab: 'Tab', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
  return map[code] ?? code;
}

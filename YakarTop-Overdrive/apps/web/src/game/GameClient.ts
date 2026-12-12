import { GameSession, LocalMatchTransport, type GameTransport, type InputSource, type NetStats, type RenderView } from '@yt/network';
import { GameRenderer, type HudFx, type QualityLevel, type RendererStats } from '@yt/game-engine/render';
import { Emitter, type LocalMatchOptions } from '@yt/network';
import type { LobbyStateMsg, ResultMsg, SimEvent, WelcomeMsg } from '@yt/shared';
import { PlayerInput } from './input';

export type ClientEvents = {
  welcome: (w: WelcomeMsg) => void;
  ready: () => void;
  progress: (k: number, label: string) => void;
  event: (e: SimEvent) => void;
  hud: (h: HudFx) => void;
  lobby: (l: LobbyStateMsg) => void;
  result: (r: ResultMsg) => void;
  chat: (c: { from: string; team: number; teamOnly: boolean; text: string; at: number }) => void;
  notice: (n: { level: string; text: string }) => void;
  emote: (e: { idx: number; id: string }) => void;
  closed: (code: number) => void;
  kicked: (k: { reason: string }) => void;
  frame: (v: RenderView) => void;
};

export interface GameClientOptions {
  quality: QualityLevel;
  cinematic?: number;
  input?: InputSource;            // verilmezse klavye/fare/gamepad
  preserveDrawingBuffer?: boolean;
  /** Fragman/test: RAF yerine dışarıdan step() */
  manual?: boolean;
  fov?: number;
  shake?: number;
  /** Oturum saati (replay: sanal saat) */
  now?: () => number;
  /** Görsel zaman ölçeği (replay hızı; 0 = duraklatılmış) */
  timeScale?: () => number;
}

/**
 * Bir maç oturumunu (ağ veya yerel) görselleştirici ve girdiyle birleştirir; RAF döngüsünü yönetir.
 */
export class GameClient {
  readonly events = new Emitter<ClientEvents>();
  readonly renderer: GameRenderer;
  readonly session: GameSession;
  readonly input: PlayerInput | null;
  private raf = 0;
  private last = 0;
  private ready = false;
  private disposed = false;
  view: RenderView | null = null;
  welcome: WelcomeMsg | null = null;

  constructor(readonly canvas: HTMLCanvasElement, overlay: HTMLCanvasElement | null, readonly transport: GameTransport, private opts: GameClientOptions) {
    this.input = opts.input ? null : new PlayerInput(canvas);
    const src: InputSource = opts.input ?? this.input!;
    this.renderer = new GameRenderer(canvas, { quality: opts.quality, cinematic: opts.cinematic, overlay, preserveDrawingBuffer: opts.preserveDrawingBuffer, camera: { fov: opts.fov ?? 78, shake: opts.shake ?? 1 } });
    this.renderer.onHud = (h) => this.events.emit('hud', h);
    this.session = new GameSession(transport, src, opts.now);
    const ev = this.session.events;
    ev.on('welcome', (w) => void this.onWelcome(w));
    ev.on('event', (e) => { if (this.ready) this.renderer.event(e); this.events.emit('event', e); });
    ev.on('localMove', (m) => {
      // tahminle üretilen yerel hareket olayları (zıplama, atılma…): görsel + ses hemen, sunucu onayını beklemeden
      if (!this.ready || !this.welcome) return;
      const e = { t: 'move', p: this.session.you, m } as SimEvent;
      this.renderer.event(e);
      this.events.emit('event', e);
    });
    ev.on('lobby', (l) => this.events.emit('lobby', l));
    ev.on('result', (r) => this.events.emit('result', r as ResultMsg));
    ev.on('chat', (c) => this.events.emit('chat', c));
    ev.on('notice', (n) => this.events.emit('notice', n));
    ev.on('emote', (e) => { this.events.emit('emote', e); this.renderer.character(e.idx)?.playOverride('emote'); });
    ev.on('closed', (c) => this.events.emit('closed', c));
    ev.on('kicked', (k) => this.events.emit('kicked', k));
    this.resize();
    if (!opts.manual) this.loop();
  }

  private async onWelcome(w: WelcomeMsg): Promise<void> {
    const first = !this.welcome || this.welcome.matchId !== w.matchId;
    this.welcome = w;
    this.events.emit('welcome', w);
    if (!first && this.ready) { this.renderer.updateRoster(w.players); return; }
    this.ready = false;
    await this.renderer.setup({ arenaId: w.arenaId, teamSize: w.teamSize, kind: w.kind, rules: w.rules, players: w.players, you: w.spectator ? -1 : w.you, spectator: w.spectator }, (k, l) => this.events.emit('progress', k, l));
    if (this.disposed) return;
    const me = w.players[w.you];
    // başlangıç yönü: takım 0 +Z'ye, takım 1 -Z'ye bakar
    if (this.input && me) this.input.setFacing(me.team === 1 ? Math.PI : 0);
    this.ready = true;
    this.events.emit('ready');
  }

  get isReady(): boolean { return this.ready; }

  resize(): void {
    const r = this.canvas.getBoundingClientRect();
    this.renderer.resize(Math.max(1, r.width), Math.max(1, r.height), window.devicePixelRatio || 1);
  }

  /** Tek kare (manuel modda dışarıdan çağrılır). */
  step(dtSec: number): void {
    this.session.update();
    if (!this.ready) return;
    const v = this.session.view();
    if (!v) return;
    this.view = v;
    if (this.input) this.renderer.aim = { yaw: this.input.yaw, pitch: this.input.pitch };
    this.renderer.frame(v, dtSec);
    this.events.emit('frame', v);
  }

  private loop = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = this.last ? (now - this.last) / 1000 : 1 / 60;
    this.last = now;
    this.step(dt * (this.opts.timeScale?.() ?? 1));
  };

  setQuality(q: QualityLevel): void { this.renderer.setQuality(q); }
  netStats(): NetStats { return this.session.stats(); }
  renderStats(): RendererStats { return this.renderer.stats(); }

  async dispose(): Promise<void> {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.input?.dispose();
    await this.session.close().catch(() => undefined);
    this.renderer.dispose();
  }
}

/** Çevrimdışı (bot/antrenman/parkur) maç başlatma kısayolu */
export function localTransport(o: LocalMatchOptions): LocalMatchTransport {
  return new LocalMatchTransport(o);
}

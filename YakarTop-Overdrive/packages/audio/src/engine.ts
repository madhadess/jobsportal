/**
 * Web Audio motoru: veri yolları (master/müzik/efekt/ses/arayüz/ortam), uzamsal efektler,
 * çapraz geçişli döngülü müzik, ortam döngüleri, seslendirme kuyruğu ve tampon önbelleği.
 * Tarayıcı ve Electron'da aynı kodla çalışır. Three.js'e bağımlı değildir.
 */

export interface V3 { x: number; y: number; z: number }

export interface SfxManifest { sounds: Record<string, { category: string; variants: string[]; loop: boolean; durationSec: number }> }
export interface MusicManifest {
  tracks: Record<string, { title: string; bpm: number; durationSec: number; loopStartSec: number; loopEndSec: number; files: string }>;
  stingers: Record<string, { durationSec: number; files: string }>;
}
export interface VoiceManifest { packs: Record<string, Record<string, { speaker: number; lines: Record<string, { file: string; text: string; durationSec: number }[]> }>> }

export interface AudioSettings {
  master: number; music: number; sfx: number; voice: number; ui: number; ambience: number;
  muted: boolean; voiceLang: 'tr' | 'en'; subtitles: boolean; spatial: 'hrtf' | 'stereo';
}

export const DEFAULT_AUDIO: AudioSettings = { master: 0.8, music: 0.55, sfx: 0.85, voice: 0.9, ui: 0.7, ambience: 0.6, muted: false, voiceLang: 'en', subtitles: true, spatial: 'hrtf' };

type Bus = 'music' | 'sfx' | 'voice' | 'ui' | 'ambience';

export interface PlayOptions {
  pos?: V3 | null;
  volume?: number;
  rate?: number;
  /** ± oransal rastgele perde sapması (varyasyon) */
  detune?: number;
  variant?: number;
  bus?: Bus;
  /** uzamsal ses için referans mesafe (m) */
  ref?: number;
  maxDist?: number;
  loop?: boolean;
  delay?: number;
}

export interface Handle { stop(fade?: number): void; setPos(p: V3): void; setVolume(v: number, t?: number): void; readonly ended: boolean }

const NOOP_HANDLE: Handle = { stop() { /* */ }, setPos() { /* */ }, setVolume() { /* */ }, ended: true };

export class AudioEngine {
  ctx: AudioContext | null = null;
  settings: AudioSettings;
  private buses = {} as Record<Bus, GainNode>;
  private master!: GainNode;
  private comp!: DynamicsCompressorNode;
  private duck!: GainNode;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private ext: 'ogg' | 'mp3' = 'mp3';
  sfx: SfxManifest | null = null;
  music: MusicManifest | null = null;
  voice: VoiceManifest | null = null;
  private musicNow: { id: string; src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private ambNow: { id: string; src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private voiceBusy = new Map<string, number>();
  private lastPlay = new Map<string, number>();
  private active = 0;
  /** Seslendirme altyazısı geri çağrısı (karakter, metin, süre) */
  onSubtitle?: (who: string, text: string, durationSec: number) => void;

  constructor(readonly base = '/', settings: Partial<AudioSettings> = {}) {
    this.settings = { ...DEFAULT_AUDIO, ...settings };
  }

  /** Kullanıcı etkileşimiyle çağrılmalı (tarayıcı otomatik oynatma politikası). */
  async init(): Promise<void> {
    if (this.ctx) { if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => undefined); return; }
    const AC = (globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
      ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC({ latencyHint: 'interactive' });
    this.ctx = ctx;
    const a = new Audio();
    this.ext = a.canPlayType('audio/ogg; codecs="vorbis"') ? 'ogg' : 'mp3';
    this.master = ctx.createGain();
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -10; this.comp.knee.value = 8; this.comp.ratio.value = 4; this.comp.attack.value = 0.004; this.comp.release.value = 0.2;
    this.duck = ctx.createGain();
    this.master.connect(this.comp).connect(ctx.destination);
    for (const b of ['music', 'sfx', 'voice', 'ui', 'ambience'] as Bus[]) {
      const g = ctx.createGain();
      if (b === 'music' || b === 'ambience') g.connect(this.duck); else g.connect(this.master);
      this.buses[b] = g;
    }
    this.duck.connect(this.master);
    this.applySettings();
    await Promise.all([
      this.json<SfxManifest>('audio/sfx-manifest.json').then((m) => { this.sfx = m; }),
      this.json<MusicManifest>('audio/music-manifest.json').then((m) => { this.music = m; }),
      this.json<VoiceManifest>('audio/voice-manifest.json').then((m) => { this.voice = m; }),
    ]);
    if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
  }

  get ready(): boolean { return !!this.ctx && !!this.sfx; }

  setSettings(s: Partial<AudioSettings>): void { Object.assign(this.settings, s); this.applySettings(); }

  private applySettings(): void {
    if (!this.ctx) return;
    const s = this.settings, t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(s.muted ? 0 : s.master, t, 0.05);
    this.buses.music.gain.setTargetAtTime(s.music, t, 0.05);
    this.buses.sfx.gain.setTargetAtTime(s.sfx, t, 0.05);
    this.buses.voice.gain.setTargetAtTime(s.voice, t, 0.05);
    this.buses.ui.gain.setTargetAtTime(s.ui, t, 0.05);
    this.buses.ambience.gain.setTargetAtTime(s.ambience, t, 0.05);
  }

  private async json<T>(path: string): Promise<T | null> {
    try { const r = await fetch(this.base + path); return r.ok ? (await r.json()) as T : null; } catch { return null; }
  }

  /** Dosya tabanından (uzantısız) tampon yükler; önbelleklidir. */
  load(file: string): Promise<AudioBuffer | null> {
    let p = this.buffers.get(file);
    if (!p) {
      const ctx = this.ctx;
      p = (async () => {
        if (!ctx) return null;
        try {
          const r = await fetch(`${this.base}${file.startsWith('music/') ? '' : 'audio/'}${file}.${this.ext}`);
          if (!r.ok) return null;
          return await ctx.decodeAudioData(await r.arrayBuffer());
        } catch { return null; }
      })();
      this.buffers.set(file, p);
    }
    return p;
  }

  /** İsimli efektlerin tüm varyantlarını önceden yükler. */
  async preload(names: string[]): Promise<void> {
    if (!this.sfx) return;
    await Promise.all(names.flatMap((n) => this.sfx!.sounds[n]?.variants.map((v) => this.load(v)) ?? []));
  }

  async preloadAll(cats: string[] = ['sfx', 'ui']): Promise<void> {
    if (!this.sfx) return;
    await this.preload(Object.entries(this.sfx.sounds).filter(([, s]) => cats.includes(s.category)).map(([n]) => n));
  }

  /** Dinleyici konumu/yönü (kamera). */
  setListener(pos: V3, fwd: V3, up: V3 = { x: 0, y: 1, z: 0 }): void {
    const l = this.ctx?.listener;
    if (!l || !this.ctx) return;
    const t = this.ctx.currentTime;
    if (l.positionX) {
      l.positionX.setTargetAtTime(pos.x, t, 0.02); l.positionY.setTargetAtTime(pos.y, t, 0.02); l.positionZ.setTargetAtTime(pos.z, t, 0.02);
      l.forwardX.setTargetAtTime(fwd.x, t, 0.02); l.forwardY.setTargetAtTime(fwd.y, t, 0.02); l.forwardZ.setTargetAtTime(fwd.z, t, 0.02);
      l.upX.setTargetAtTime(up.x, t, 0.02); l.upY.setTargetAtTime(up.y, t, 0.02); l.upZ.setTargetAtTime(up.z, t, 0.02);
    } else {
      (l as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(pos.x, pos.y, pos.z);
      (l as unknown as { setOrientation(a: number, b: number, c: number, d: number, e: number, f: number): void }).setOrientation(fwd.x, fwd.y, fwd.z, up.x, up.y, up.z);
    }
  }

  /** İsimli efekti çalar (varyant rastgele). Yüklenmemişse yükler ve gecikmesiz çalmaya çalışır. */
  play(name: string, o: PlayOptions = {}): Handle {
    const ctx = this.ctx, def = this.sfx?.sounds[name];
    if (!ctx || !def || this.settings.muted) return NOOP_HANDLE;
    // aynı sesin aynı karede yığılmasını önle
    const now = ctx.currentTime;
    const key = name + (o.pos ? `${Math.round(o.pos.x)}:${Math.round(o.pos.z)}` : '');
    if ((this.lastPlay.get(key) ?? -1) > now - 0.03) return NOOP_HANDLE;
    this.lastPlay.set(key, now);
    if (this.active > 48 && def.category !== 'ui') return NOOP_HANDLE;
    const v = o.variant ?? Math.floor(Math.random() * def.variants.length);
    const file = def.variants[v % def.variants.length]!;
    const bus = o.bus ?? (def.category === 'ui' ? 'ui' : def.category === 'ambience' ? 'ambience' : 'sfx');
    return this.playFile(file, bus, { ...o, loop: o.loop ?? def.loop });
  }

  private playFile(file: string, bus: Bus, o: PlayOptions): Handle {
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    gain.gain.value = o.volume ?? 1;
    let panner: PannerNode | null = null;
    if (o.pos) {
      panner = ctx.createPanner();
      panner.panningModel = this.settings.spatial === 'hrtf' ? 'HRTF' : 'equalpower';
      panner.distanceModel = 'inverse';
      panner.refDistance = o.ref ?? 3;
      panner.maxDistance = o.maxDist ?? 80;
      panner.rolloffFactor = 1.1;
      panner.positionX.value = o.pos.x; panner.positionY.value = o.pos.y; panner.positionZ.value = o.pos.z;
      gain.connect(panner).connect(this.buses[bus]);
    } else gain.connect(this.buses[bus]);
    let src: AudioBufferSourceNode | null = null;
    let stopped = false, ended = false;
    this.active++;
    const startAt = ctx.currentTime + (o.delay ?? 0);
    void this.load(file).then((buf) => {
      if (!buf || stopped) { if (!ended) { ended = true; this.active--; } return; }
      src = ctx.createBufferSource();
      src.buffer = buf;
      const det = o.detune ?? 0.03;
      src.playbackRate.value = (o.rate ?? 1) * (1 + (Math.random() * 2 - 1) * det);
      src.loop = !!o.loop;
      src.connect(gain);
      src.onended = () => { if (!ended) { ended = true; this.active--; } gain.disconnect(); panner?.disconnect(); };
      src.start(Math.max(ctx.currentTime, startAt));
    });
    return {
      stop: (fade = 0.05) => {
        stopped = true;
        const t = ctx.currentTime;
        gain.gain.setTargetAtTime(0, t, Math.max(0.005, fade / 3));
        try { src?.stop(t + fade + 0.05); } catch { /* */ }
      },
      setPos: (p: V3) => { if (panner) { const t = ctx.currentTime; panner.positionX.setTargetAtTime(p.x, t, 0.02); panner.positionY.setTargetAtTime(p.y, t, 0.02); panner.positionZ.setTargetAtTime(p.z, t, 0.02); } },
      setVolume: (vv: number, tc = 0.05) => { gain.gain.setTargetAtTime(vv, ctx.currentTime, tc); },
      get ended() { return ended; },
    };
  }

  // ---------------------------------------------------------------- müzik

  /** Döngülü müzik parçasına çapraz geçiş. Giriş bir kez çalar, döngü loopStart'tan başlar. */
  async playMusic(id: string | null, fade = 1.5): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || !this.music) return;
    if (this.musicNow?.id === id) return;
    const old = this.musicNow;
    this.musicNow = null;
    if (old) { old.gain.gain.setTargetAtTime(0, ctx.currentTime, fade / 3); try { old.src.stop(ctx.currentTime + fade + 0.2); } catch { /* */ } }
    if (!id) return;
    const t = this.music.tracks[id];
    if (!t) return;
    const buf = await this.load(t.files);
    if (!buf || !this.ctx) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = t.loopStartSec;
    src.loopEnd = Math.min(buf.duration, t.loopEndSec);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(this.buses.music);
    src.start();
    gain.gain.setTargetAtTime(1, ctx.currentTime, fade / 3);
    this.musicNow = { id, src, gain };
  }

  /** Kısa müzikal vurgu: müziği geçici olarak kısar. */
  stinger(kind: string, duck = 0.25): void {
    const ctx = this.ctx, s = this.music?.stingers[kind];
    if (!ctx || !s) return;
    this.duckFor(s.durationSec, duck);
    this.playFile(s.files, 'music', { volume: 1, detune: 0 });
  }

  duckFor(sec: number, level = 0.35): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, g = this.duck.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(level, t, 0.08);
    g.setTargetAtTime(1, t + sec, 0.6);
  }

  async playAmbience(id: string | null, fade = 2): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || this.ambNow?.id === id) return;
    const old = this.ambNow;
    this.ambNow = null;
    if (old) { old.gain.gain.setTargetAtTime(0, ctx.currentTime, fade / 3); try { old.src.stop(ctx.currentTime + fade + 0.2); } catch { /* */ } }
    if (!id || !this.sfx?.sounds[id]) return;
    const buf = await this.load(this.sfx.sounds[id]!.variants[0]!);
    if (!buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    const gain = ctx.createGain(); gain.gain.value = 0;
    src.connect(gain).connect(this.buses.ambience);
    src.start();
    gain.gain.setTargetAtTime(1, ctx.currentTime, fade / 3);
    this.ambNow = { id, src, gain };
  }

  // ---------------------------------------------------------------- seslendirme

  /**
   * Karakter replikini çalar. Aynı karakter konuşurken yenisi gelirse (öncelik düşükse) atlanır.
   * Dönüş: çalınan metin (altyazı için) veya null.
   */
  speak(charId: string, line: string, o: { pos?: V3 | null; priority?: number; who?: string } = {}): string | null {
    const ctx = this.ctx;
    const pack = this.voice?.packs[this.settings.voiceLang] ?? this.voice?.packs.tr;
    const lines = pack?.[charId]?.lines[line];
    if (!ctx || !lines?.length) return null;
    const now = ctx.currentTime;
    const busyUntil = this.voiceBusy.get(charId) ?? 0;
    const pri = o.priority ?? 1;
    if (busyUntil > now && pri < 2) return null;
    const pick = lines[Math.floor(Math.random() * lines.length)]!;
    this.voiceBusy.set(charId, now + pick.durationSec + 0.4);
    this.playFile(pick.file, 'voice', { pos: o.pos ?? null, ref: 6, maxDist: 60, detune: 0, volume: 1 });
    if (pri >= 2) this.duckFor(pick.durationSec, 0.55);
    // altyazı her zaman Türkçe metindir (arayüz dili)
    const trText = this.voice?.packs.tr?.[charId]?.lines[line]?.find((l) => l.file.endsWith(pick.file.slice(pick.file.lastIndexOf('/'))))?.text ?? pick.text;
    if (this.settings.subtitles) this.onSubtitle?.(o.who ?? charId, trText, pick.durationSec);
    return trText;
  }

  async suspend(): Promise<void> { await this.ctx?.suspend().catch(() => undefined); }
  async resume(): Promise<void> { await this.ctx?.resume().catch(() => undefined); }

  dispose(): void {
    void this.playMusic(null, 0.2);
    void this.playAmbience(null, 0.2);
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.buffers.clear();
  }
}

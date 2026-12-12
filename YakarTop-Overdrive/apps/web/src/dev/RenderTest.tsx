import { useEffect, useRef, useState } from 'react';
import { AutoPilotInput, LocalMatchTransport } from '@yt/network';
import { CHARACTERS, type ArenaId, type PlayerInfo, type TeamSize } from '@yt/shared';
import type { QualityLevel } from '@yt/game-engine/render';
import { GameClient } from '../game/GameClient';

/**
 * Geliştirici görsel test sayfası: ?dev=render&arena=neon_tokyo&size=2&q=high&you=0
 * Tamamen yerel (tarayıcı içi) bir maç başlatır; yerel oyuncuyu otomatik pilot yönetir.
 * Playwright ile ekran görüntüsü / performans ölçümü için kullanılır (window.__yt).
 */
export function RenderTest() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState('yükleniyor');
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const arena = (q.get('arena') ?? 'neon_tokyo') as ArenaId;
    const size = Number(q.get('size') ?? 2) as TeamSize;
    const quality = (q.get('q') ?? 'high') as QualityLevel;
    const you = Number(q.get('you') ?? 0);
    const chars = (q.get('chars') ?? '').split(',').filter(Boolean);
    const seed = Number(q.get('seed') ?? 7);
    const players: PlayerInfo[] = [];
    for (let i = 0; i < size * 2; i++) {
      const team = i < size ? 0 : 1;
      const ch = chars[i] ?? CHARACTERS[(i * 5 + seed) % CHARACTERS.length]!.id;
      players.push({ idx: i, name: i === you ? 'SEN' : `BOT-${i}`, team, characterId: ch, isBot: i !== you, botLevel: 'hard', connected: true, platform: i === you ? 'web' : 'bot' });
    }
    const transport = new LocalMatchTransport({ arenaId: arena, teamSize: size, kind: 'bots', players, you, seed, rules: { introSec: Number(q.get('intro') ?? 0), countdownSec: 1 } });
    const auto = new AutoPilotInput(seed);
    const client = new GameClient(canvas.current!, overlay.current!, transport, { quality, input: you >= 0 ? auto : undefined, preserveDrawingBuffer: true });
    auto.session = client.session;
    client.events.on('progress', (k, l) => setStatus(`${Math.round(k * 100)}% ${l}`));
    client.events.on('ready', () => setStatus('hazır'));
    (window as unknown as Record<string, unknown>).__yt = { client, ready: () => client.isReady, stats: () => ({ render: client.renderStats(), net: client.netStats() }) };
    void transport.start();
    const onResize = () => client.resize();
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('resize', onResize); void client.dispose(); };
  }, []);
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000' }}>
      <canvas ref={canvas} style={{ width: '100%', height: '100%', display: 'block' }} />
      <canvas ref={overlay} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />
      <div id="yt-status" style={{ position: 'absolute', left: 8, top: 8, color: '#fff', font: '12px monospace', opacity: 0.7 }}>{status}</div>
    </div>
  );
}

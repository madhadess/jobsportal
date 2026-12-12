import { useEffect, useMemo, useState } from 'react';
import type { ReplayTransport } from '@yt/network';
import type { GameClient } from '../../game/GameClient';
import { Button, mmss } from '../components';

const SPEEDS = [0.25, 0.5, 1, 2, 4];

/** Replay oynatma çubuğu: oynat/duraklat, hız, zaman çizelgesi (tur işaretleri), ±5 sn, kamera hedefi. */
export function ReplayBar({ client, replay, onSeek, onExit }: { client: GameClient; replay: ReplayTransport; onSeek: (ms: number) => void; onExit: () => void }) {
  const [t, setT] = useState(replay.time);
  const [paused, setPaused] = useState(replay.paused);
  const [speed, setSpeed] = useState(replay.speed);
  const [target, setTarget] = useState<string>('');
  const marks = useMemo(() => {
    const out: { ms: number; label: string; kind: 'round' | 'elim' }[] = [];
    replay.frames.forEach((f, i) => {
      for (const e of f.events) {
        if (e.t === 'round_start') out.push({ ms: replay.timeOf(i), label: `Tur ${e.r}`, kind: 'round' });
        else if (e.t === 'elim') out.push({ ms: replay.timeOf(i), label: 'Eleme', kind: 'elim' });
      }
    });
    return out;
  }, [replay]);

  useEffect(() => {
    const id = setInterval(() => {
      setT(replay.time);
      const w = client.welcome;
      const v = client.view;
      if (w && v) {
        const idx = (client.renderer as unknown as { spectate: number }).spectate;
        const p = w.players[idx];
        setTarget(p ? p.name : '');
      }
    }, 150);
    return () => clearInterval(id);
  }, [client, replay]);

  const toggle = () => { replay.paused = !replay.paused; setPaused(replay.paused); };
  const setSp = (v: number) => { replay.speed = v; setSpeed(v); };
  const jump = (d: number) => onSeek(Math.max(0, Math.min(replay.durationMs, replay.time + d)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' && (e.target as HTMLInputElement).type !== 'range') return;
      if (e.code === 'Space' || e.code === 'KeyK') { e.preventDefault(); toggle(); }
      else if (e.code === 'KeyJ' || e.code === 'Comma') jump(-5000);
      else if (e.code === 'KeyL' || e.code === 'Period') jump(5000);
      else if (e.code === 'Minus') setSp(SPEEDS[Math.max(0, SPEEDS.indexOf(replay.speed) - 1)]!);
      else if (e.code === 'Equal') setSp(SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(replay.speed) + 1)]!);
      else if (e.code === 'Escape') onExit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const dur = replay.durationMs;
  return (
    <div className="replay-bar" onMouseDown={(e) => e.stopPropagation()}>
      <span className="tag" style={{ color: 'var(--accent2)', borderColor: 'rgba(255,61,138,0.4)', background: 'rgba(255,61,138,0.1)' }}>REPLAY</span>
      <Button variant="plain" icon={paused ? 'play' : 'replay'} aria-label={paused ? 'Oynat' : 'Duraklat'} onClick={toggle}>{paused ? 'Oynat' : 'Duraklat'}</Button>
      <Button variant="plain" onClick={() => jump(-5000)} aria-label="5 saniye geri">−5</Button>
      <div className="replay-track">
        <input type="range" min={0} max={Math.max(1, Math.round(dur))} step={100} value={Math.min(dur, Math.round(t))} onChange={(e) => onSeek(Number(e.target.value))} aria-label="Zaman çizelgesi" />
        {marks.map((m, i) => <i key={i} className={`rm ${m.kind}`} style={{ left: `${(m.ms / Math.max(1, dur)) * 100}%` }} title={`${m.label} · ${mmss(m.ms / 1000)}`} />)}
      </div>
      <Button variant="plain" onClick={() => jump(5000)} aria-label="5 saniye ileri">+5</Button>
      <span className="small" style={{ fontVariantNumeric: 'tabular-nums', minWidth: 92, textAlign: 'center' }}>{mmss(t / 1000)} / {mmss(dur / 1000)}</span>
      <select className="input" style={{ width: 82, padding: '6px 8px', fontSize: 13 }} value={speed} onChange={(e) => setSp(Number(e.target.value))} aria-label="Hız">
        {SPEEDS.map((v) => <option key={v} value={v}>{v}×</option>)}
      </select>
      <Button variant="plain" onClick={() => client.renderer.cycleSpectate(-1)} aria-label="Önceki oyuncu">◀</Button>
      <span className="small" style={{ minWidth: 90, textAlign: 'center' }}>{target || '—'}</span>
      <Button variant="plain" onClick={() => client.renderer.cycleSpectate(1)} aria-label="Sonraki oyuncu">▶</Button>
      <Button variant="plain" icon="close" aria-label="Replay'den çık" onClick={onExit} />
    </div>
  );
}

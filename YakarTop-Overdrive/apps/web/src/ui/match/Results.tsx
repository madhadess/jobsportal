import { useEffect, type CSSProperties } from 'react';
import { getCharacter, TICK_RATE, type ResultMsg, type WelcomeMsg } from '@yt/shared';
import { Button, Portrait, mmss, RankBadge } from '../components';
import { navigate, refreshUser, useApp } from '../store';
import { uiSound } from '../services';
import type { LiveStats } from './Hud';

const HL_NAME: Record<string, string> = { multi_elim: 'Çoklu eleme', perfect_counter: 'Mükemmel karşı atış', ultimate: 'Ulti', clutch: 'Son kalan', wall_bank: 'Duvar sektirmesi', long_shot: 'Uzak atış', air_catch: 'Havada yakalama' };

export function Results({ result, welcome, stats, colors, canRematch, onRematch, onAgain, onLeave, replayId, onWatch, watchLabel = 'Kaydı izle', leaveLabel = 'Ana menü' }: {
  result: ResultMsg; welcome: WelcomeMsg; stats: Map<number, LiveStats>; colors: [string, string];
  canRematch: boolean; onRematch: () => void; onAgain?: () => void; onLeave: () => void; replayId: string | null;
  /** yerel kayıt / replay baştan oynatma */
  onWatch?: () => void; watchLabel?: string; leaveLabel?: string;
}) {
  const user = useApp((s) => s.user);
  const r = result.result;
  const you = welcome.spectator ? -1 : welcome.you;
  const meP = r.players.find((p) => p.idx === you);
  const won = you >= 0 && (r.kind === 'ffa' ? r.winner === you : r.winner === meP?.team);
  const draw = r.winner < 0;
  const mvp = r.players.find((p) => p.mvp);
  const rw = you >= 0 ? result.rewards?.[you] : undefined;
  const special = r.kind === 'parkour' || r.kind === 'training';
  useEffect(() => { uiSound(won ? 'ui_levelup' : 'ui_notify'); if (rw) void refreshUser(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const title = special ? 'TAMAMLANDI' : you < 0 ? (draw ? 'BERABERE' : r.kind === 'ffa' ? `${r.players.find((p) => p.idx === r.winner)?.name ?? ''} KAZANDI` : r.winner === 0 ? 'MAVİ KAZANDI' : 'KIRMIZI KAZANDI') : draw ? 'BERABERE' : won ? 'ZAFER' : 'YENİLGİ';
  const col = special || draw ? '#45f0ff' : won || you < 0 ? colors[0] : colors[1];
  const groups = r.kind === 'ffa' ? [r.players] : [0, 1].map((t) => r.players.filter((p) => p.team === t));

  return (
    <div className="results" style={{ '--rc': `${col}44`, '--rcs': col } as CSSProperties}>
      <div className="res-h">
        <h1 style={{ color: '#fff' }}>{title}</h1>
        <p>{r.kind !== 'ffa' && !special ? `${r.score[0] ?? 0} — ${r.score[1] ?? 0} · ` : ''}{mmss(r.durationTicks / TICK_RATE)} · {r.rounds.length} tur</p>
      </div>
      {mvp && !special && (
        <div className="mvp">
          <Portrait id={mvp.characterId} />
          <div><div className="small dim" style={{ letterSpacing: 3 }}>MAÇIN OYUNCUSU</div><h2 style={{ fontSize: 34, fontStyle: 'italic' }}>{mvp.name}</h2><div className="dim">{getCharacter(mvp.characterId).name} · {mvp.stats.eliminations} eleme · {Math.round(mvp.stats.damage)} hasar · {mvp.stats.catches} yakalama</div></div>
        </div>
      )}
      {rw && (
        <div className="rewards">
          <div className="stat"><b>+{rw.xp}</b><span>XP</span></div>
          <div className="stat"><b style={{ color: '#ffe48a' }}>+{rw.coins}</b><span>Overdrive Coin</span></div>
          {rw.mmrDelta !== undefined && <div className="stat"><b className={rw.mmrDelta >= 0 ? 'win' : 'loss'}>{rw.mmrDelta >= 0 ? '+' : ''}{rw.mmrDelta}</b><span>MMR{rw.newMmr ? ` → ${rw.newMmr}` : ''}</span></div>}
          {rw.newMmr !== undefined && <div className="stat" style={{ display: 'grid', placeItems: 'center' }}><RankBadge mmr={rw.newMmr} size={30} /></div>}
        </div>
      )}
      {!rw && you >= 0 && !user && <p className="dim" style={{ textAlign: 'center', margin: 0 }}>Çevrimdışı maç — ödül ve MMR kaydedilmedi.</p>}
      {r.highlights.length > 0 && <div className="highlights">{r.highlights.slice(0, 8).map((h, i) => <span key={i}>{HL_NAME[h.kind] ?? h.kind}: <b>{r.players.find((p) => p.idx === h.player)?.name}</b> {h.label}</span>)}</div>}
      <div className="grid2" style={{ gridTemplateColumns: groups.length > 1 ? '1fr 1fr' : '1fr' }}>
        {groups.map((g, gi) => (
          <div key={gi} className="panel">
            {r.kind !== 'ffa' && <h3 style={{ color: colors[gi], marginBottom: 8 }}>{gi === 0 ? 'Mavi takım' : 'Kırmızı takım'}{r.winner === gi ? ' · Kazanan' : ''}</h3>}
            <table className="table">
              <thead><tr><th>Oyuncu</th><th>E</th><th>A</th><th>Ö</th><th>Hasar</th><th>Yakalama</th><th>Puan</th></tr></thead>
              <tbody>
                {[...g].sort((a, b) => b.score - a.score).map((p) => {
                  const ls = stats.get(p.idx);
                  return (
                    <tr key={p.idx} className={p.idx === you ? 'me' : ''}>
                      <td><span className="row" style={{ gap: 8 }}><Portrait id={p.characterId} size={30} /><span><b>{p.name}</b>{p.mvp && <span style={{ color: 'var(--gold)' }}> ★</span>}{p.isBot && <span className="dim small"> bot</span>}</span></span></td>
                      <td>{p.stats.eliminations}</td><td>{p.stats.assists}</td><td>{p.stats.deaths}</td><td>{Math.round(p.stats.damage)}</td>
                      <td>{p.stats.catches}{p.stats.perfectCatches ? ` (${p.stats.perfectCatches}★)` : ''}</td><td><b>{Math.round(p.score)}</b>{ls && ls.dodges ? <span className="dim small"> · {ls.dodges} kaçış</span> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <div className="actions">
        {onAgain && <Button variant="primary" big icon="replay" onClick={onAgain}>Tekrar oyna</Button>}
        {canRematch && <Button variant="primary" big icon="replay" onClick={onRematch}>Rövanş (lobiye dön)</Button>}
        {replayId && user && <Button icon="eye" onClick={() => { onLeave(); setTimeout(() => navigate({ id: 'replay', matchId: replayId }), 50); }}>Tekrar izle</Button>}
        {onWatch && <Button icon="eye" onClick={onWatch}>{watchLabel}</Button>}
        <Button big icon="home" onClick={onLeave}>{leaveLabel}</Button>
      </div>
    </div>
  );
}

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { BALL, ENERGY, ULT, PFlag, Phase, STATUS_NAME, StatusType, TICK_RATE, getCharacter, type SnapPlayer, type WelcomeMsg, type SimEvent, type PlayerInfo } from '@yt/shared';
import type { GameClient } from '../../game/GameClient';
import type { HudFx } from '@yt/game-engine/render';
import { Portrait, mmss } from '../components';
import { AbilityIcon } from '../icons';
import { slotKey } from '../CharacterSelect';
import { audio } from '../services';
import type { ClientSettings } from '../settings';

const GOOD = new Set<StatusType>([StatusType.Shield, StatusType.Armor, StatusType.Haste, StatusType.Stealth, StatusType.Focus, StatusType.CooldownHaste, StatusType.Rampage, StatusType.Float]);

export interface LiveStats { hits: number; dmg: number; catches: number; perfect: number; elims: number; deaths: number; assists: number; dodges: number }

/** Simülasyon olaylarından canlı skor tablosu istatistiklerini biriktirir (maç ve replay sarma sonrası yeniden hesaplama). */
export function accumulateLive(st: Map<number, LiveStats>, e: SimEvent): void {
  const S = (i: number) => { let x = st.get(i); if (!x) { x = emptyLive(); st.set(i, x); } return x; };
  switch (e.t) {
    case 'hit': { const a = S(e.by); a.hits++; a.dmg += e.dmg; break; }
    case 'catch': { const a = S(e.p); a.catches++; if (e.perfect) a.perfect++; break; }
    case 'dodge': S(e.p).dodges++; break;
    case 'elim': S(e.p).deaths++; if (e.by >= 0) S(e.by).elims++; if (e.assist >= 0) S(e.assist).assists++; break;
  }
}
export const emptyLive = (): LiveStats => ({ hits: 0, dmg: 0, catches: 0, perfect: 0, elims: 0, deaths: 0, assists: 0, dodges: 0 });

interface HudSnap { phase: number; phaseTicks: number; round: number; score: number[]; sd: boolean; zone: { halfX: number; minZ: number; maxZ: number; active: boolean }; players: SnapPlayer[]; me: SnapPlayer | null }
interface Fx extends HudFx { id: number; at: number }
interface Feed { id: number; text: React.ReactNode; at: number }
interface Banner { id: number; title: string; sub?: string; color?: string; until: number }

const reasonText: Record<string, string> = { elimination: 'Tüm rakipler elendi', time: 'Süre doldu — kalan can toplamı', sudden_death: 'Ani ölüm', forfeit: 'Hükmen' };

export function Hud({ client, welcome, settings, colors, stats, onScoreboard, scoreboard }: {
  client: GameClient; welcome: WelcomeMsg; settings: ClientSettings; colors: [string, string];
  stats: React.MutableRefObject<Map<number, LiveStats>>; onScoreboard: (v: boolean) => void; scoreboard: boolean;
}) {
  const [snap, setSnap] = useState<HudSnap | null>(null);
  const [fx, setFx] = useState<Fx[]>([]);
  const [feed, setFeed] = useState<Feed[]>([]);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [sub, setSub] = useState<{ who: string; text: string; until: number; color: string } | null>(null);
  const [flash, setFlash] = useState(0);
  const [net, setNet] = useState('');
  const [parkour, setParkour] = useState<{ cp: number; targets: number | null; done: number | null }>({ cp: 0, targets: null, done: null });
  const [lagHp, setLagHp] = useState(1);
  const idRef = useRef(0);
  const you = welcome.spectator ? -1 : welcome.you;
  const roster = welcome.players;
  const name = (i: number) => roster[i]?.name ?? `#${i}`;
  const teamOf = (i: number) => roster[i]?.team ?? 0;
  const tc = (team: number) => (welcome.kind === 'ffa' ? (team === teamOf(you) ? colors[0] : colors[1]) : colors[team] ?? colors[1]);

  // durum örnekleme (20 Hz)
  useEffect(() => {
    const t = setInterval(() => {
      const v = client.view;
      if (!v) return;
      const L = v.latest;
      const me = you >= 0 ? v.players.find((p) => p.idx === you) ?? null : null;
      setSnap({ phase: L.phase, phaseTicks: L.phaseTicks, round: L.round, score: L.score, sd: L.suddenDeath, zone: L.zone, players: v.players, me });
      if (me) setLagHp((h) => { const f = me.hp / welcome.rules.startHp; return f < h ? h - Math.min(h - f, 0.02) : f; });
    }, 50);
    const n = setInterval(() => {
      if (!settings.graphics.showFps && !settings.graphics.showNet) return;
      const r = client.renderStats(), s = client.netStats();
      const parts: string[] = [];
      if (settings.graphics.showFps) parts.push(`FPS ${r.fps} · CPU ${r.frameMs} ms · çizim ${r.drawCalls}`);
      if (settings.graphics.showNet && client.transport.kind === 'colyseus') parts.push(`Ping ${s.rtt} ms · titreşim ${s.jitter} · kuyruk ${s.serverQueue} · düzeltme ${s.corrections}`);
      setNet(parts.join('\n'));
    }, 500);
    return () => { clearInterval(t); clearInterval(n); };
  }, [client, you, welcome, settings.graphics.showFps, settings.graphics.showNet]);

  // olaylar → akış, banner, istatistik
  useEffect(() => {
    const st = stats.current;
    const push = (text: React.ReactNode) => setFeed((f) => [...f.slice(-5), { id: ++idRef.current, text, at: Date.now() }]);
    const show = (title: string, sub?: string, color?: string, sec = 2.2) => setBanner({ id: ++idRef.current, title, sub, color, until: Date.now() + sec * 1000 });
    const offE = client.events.on('event', (e: SimEvent) => {
      accumulateLive(st, e);
      switch (e.t) {
        case 'hit': { if (e.p === you) setFlash(Date.now()); break; }
        case 'catch': { if (e.perfect && (e.p === you || e.from === you)) push(<><b style={{ color: tc(teamOf(e.p)) }}>{name(e.p)}</b> <span className="x">MÜKEMMEL YAKALAMA</span></>); break; }
        case 'elim': {
          push(<>{e.by >= 0 ? <b style={{ color: tc(teamOf(e.by)) }}>{name(e.by)}</b> : <span className="x">ALAN</span>}<span className="x">⟶</span><b style={{ color: tc(teamOf(e.p)) }}>{name(e.p)}</b>{e.assist >= 0 && <span className="x">+ {name(e.assist)}</span>}</>);
          if (e.by === you && you >= 0) show('ELENDİ!', name(e.p), colors[0], 1.2);
          if (e.p === you) show('ELENDİN', e.by >= 0 ? `${name(e.by)} tarafından` : undefined, colors[1], 1.6);
          break;
        }
        case 'round_start': show(`TUR ${e.r}`, welcome.kind === 'training' ? 'Antrenman' : welcome.kind === 'parkour' ? 'Parkur' : undefined, '#45f0ff', 1.6); break;
        case 'round_end': {
          if (welcome.kind === 'parkour' || welcome.kind === 'training') break;
          const mine = you >= 0 && (welcome.kind === 'ffa' ? e.win === you : e.win === teamOf(you));
          show(you < 0 ? (e.win >= 0 ? `${welcome.kind === 'ffa' ? name(e.win) : e.win === 0 ? 'MAVİ' : 'KIRMIZI'} TURU ALDI` : 'BERABERE') : e.win < 0 ? 'BERABERE' : mine ? 'TUR KAZANILDI' : 'TUR KAYBEDİLDİ', reasonText[e.reason], e.win < 0 ? '#ffffff' : mine || you < 0 ? colors[0] : colors[1], 2.6);
          break;
        }
        case 'sudden_death': show('ANİ ÖLÜM', 'İlk isabet turu kazanır', '#ff3d8a', 2.4); break;
        case 'zone_shrink': show('ALAN DARALIYOR', 'Merkeze yaklaş', '#ffb347', 2); break;
        case 'checkpoint': if (e.p === you) { setParkour((p) => ({ ...p, cp: e.n })); show(`KONTROL NOKTASI ${e.n}`, undefined, '#5dff9a', 1.1); } break;
        case 'target': if (e.p === you) setParkour((p) => ({ ...p, targets: e.left })); break;
        case 'parkour_done': if (e.p === you) { setParkour((p) => ({ ...p, done: e.ticks })); show('PARKUR TAMAMLANDI', mmss(e.ticks / TICK_RATE) + `.${String(Math.floor(((e.ticks % TICK_RATE) / TICK_RATE) * 100)).padStart(2, '0')}`, '#ffd23f', 4); } break;
        case 'counter_ready': if (e.p === you) show('KARŞI ATIŞ HAZIR', undefined, '#ffd23f', 0.9); break;
      }
    });
    const offH = client.events.on('hud', (h: HudFx) => {
      if (!settings.gameplay.damageNumbers && h.kind === 'damage') return;
      const item: Fx = { ...h, id: ++idRef.current, at: Date.now() };
      setFx((f) => [...f.slice(-24), item]);
      setTimeout(() => setFx((f) => f.filter((x) => x.id !== item.id)), 950);
    });
    audio.onSubtitle = (who, text, dur) => {
      const def = roster.find((p) => p.name === who) ?? null;
      setSub({ who, text, until: Date.now() + Math.max(1.4, dur + 0.6) * 1000, color: def ? getCharacter(def.characterId).palette.emissive : '#45f0ff' });
    };
    return () => { offE(); offH(); audio.onSubtitle = undefined; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, welcome]);

  // zamanlayıcılı temizlik
  useEffect(() => {
    const t = setInterval(() => {
      const now = Date.now();
      setFeed((f) => (f.length && now - f[0]!.at > 6000 ? f.slice(1) : f));
      setBanner((b) => (b && now > b.until ? null : b));
      setSub((s) => (s && now > s.until ? null : s));
    }, 250);
    return () => clearInterval(t);
  }, []);

  if (!snap) return null;
  const me = snap.me;
  const myDef = me ? getCharacter(roster[you]?.characterId ?? 'rai') : null;
  const maxHp = welcome.rules.startHp;
  const timerSec = snap.phaseTicks / TICK_RATE;
  const countdown = snap.phase === Phase.Countdown ? Math.ceil(timerSec) : 0;
  const outside = !!me && snap.zone.active && (Math.abs(me.pos.x) > snap.zone.halfX || me.pos.z < snap.zone.minZ || me.pos.z > snap.zone.maxZ) && !!(me.flags & PFlag.Alive);
  const charging = !!me && !!(me.flags & PFlag.Charging);
  const chargeK = me ? Math.min(1, me.chargeT / BALL.chargeTicksFull) : 0;
  const teams = welcome.kind === 'ffa' ? null : [0, 1].map((t) => snap.players.filter((p) => teamOf(p.idx) === t));
  const showClock = snap.phase === Phase.Playing || snap.phase === Phase.RoundEnd || snap.phase === Phase.Countdown;

  return (
    <div className="hud" style={{ '--t0': colors[0], '--t1': colors[1] } as CSSProperties}>
      {net && <div className="netinfo" style={{ whiteSpace: 'pre' }}>{net}</div>}
      {outside && <div className="zone-warn" />}
      {Date.now() - flash < 400 && <div key={flash} className="hit-flash" style={settings.graphics.reduceFlashes ? { opacity: 0.35 } : undefined} />}

      {/* üst: takımlar + skor + süre */}
      {welcome.kind !== 'parkour' && (
        <div className="top">
          {teams && <Roster list={teams[0]!} roster={roster} color={colors[0]} maxHp={maxHp} />}
          <div className="score">
            {teams && <div className="s s0">{snap.score[0] ?? 0}</div>}
            <div className={`clock${snap.sd ? ' sd' : ''}`}>
              <b>{showClock ? mmss(timerSec) : '--:--'}</b>
              <small>{snap.sd ? 'Ani ölüm' : welcome.kind === 'training' ? 'Antrenman' : `Tur ${snap.round} · İlk ${welcome.rules.roundsToWin}`}</small>
            </div>
            {teams && <div className="s s1">{snap.score[1] ?? 0}</div>}
          </div>
          {teams && <Roster list={teams[1]!} roster={roster} color={colors[1]} maxHp={maxHp} />}
          {!teams && <Roster list={snap.players} roster={roster} color={colors[1]} maxHp={maxHp} ffaYou={you} ffaColor={colors[0]} />}
        </div>
      )}
      {welcome.kind === 'parkour' && (
        <div className="top"><div className="score"><div className="clock" style={{ minWidth: 200 }}><b>KN {parkour.cp}</b><small>{parkour.targets != null ? `${parkour.targets} hedef kaldı` : 'Kontrol noktaları'}{parkour.done != null ? ` · süre ${mmss(parkour.done / TICK_RATE)}` : ''}</small></div></div></div>
      )}

      <div className="feed">{feed.map((f) => <div key={f.id}>{f.text}</div>)}</div>

      {countdown > 0 && <div key={countdown} className="count">{countdown}</div>}
      {banner && countdown === 0 && <div key={banner.id} className="banner" style={{ '--bc': banner.color } as CSSProperties}><h1>{banner.title}</h1>{banner.sub && <p>{banner.sub}</p>}</div>}

      {fx.map((f) => (
        <div key={f.id} className={`fx${f.mine ? ' mine' : ''}${f.heavy ? ' heavy' : ''}${f.kind === 'perfect' ? ' perfect' : ''}`} style={{ left: f.x, top: f.y, color: f.kind === 'damage' && !f.mine ? tc(f.team) : undefined }}>
          {f.kind === 'damage' ? `-${Math.round(f.value ?? 0)}` : f.kind === 'perfect' ? 'MÜKEMMEL!' : f.kind === 'catch' ? 'YAKALADI' : f.kind === 'parry' ? 'SAVUŞTURMA' : f.kind === 'dodge' ? 'ISKA' : f.kind === 'counter' ? 'KARŞI!' : f.kind === 'blocked' ? 'ENGELLENDİ' : 'ELENDİ'}
        </div>
      ))}

      {sub && settings.audio.subtitles && <div className="subtitle" style={{ '--c1': sub.color } as CSSProperties}><b>{sub.who}:</b>{sub.text}</div>}

      {/* nişangâh + şarj */}
      {me && (me.flags & PFlag.Alive) !== 0 && client.input?.locked && (
        <>
          <Crosshair type={settings.gameplay.crosshair} color={settings.gameplay.crosshairColor} />
          {charging && <div className={`charge${chargeK >= 1 ? ' full' : ''}`}><i style={{ width: `${chargeK * 100}%` }} /></div>}
        </>
      )}
      {me && !client.input?.locked && snap.phase !== Phase.MatchEnd && !scoreboard && <div className="lockhint">Kontrol için ekrana tıkla</div>}

      {/* sol alt: portre + can + enerji + durumlar */}
      {me && myDef && (
        <div className="me" style={{ '--tc': tc(teamOf(you)) } as CSSProperties}>
          <Portrait id={myDef.id} />
          <div className="vitals">
            <div className="nm">{myDef.name}<small>{roster[you]?.name}</small></div>
            <div className="statuses">
              {me.statuses.map((s, i) => <span key={i} className={GOOD.has(s.type) ? 'good' : 'bad'}>{STATUS_NAME[s.type as StatusType]} {Math.ceil(s.ticks / TICK_RATE)}</span>)}
              {me.empower > 0 && <span className="good">Güçlendirme ×{me.empower}</span>}
            </div>
            <div className={`hp${me.hp / maxHp < 0.3 ? ' low' : ''}`}>
              <div className="lag" style={{ width: `${lagHp * 100}%` }} />
              <div className="fill" style={{ width: `${(me.hp / maxHp) * 100}%` }} />
              {me.shield > 0 && <div className="shield" style={{ width: `${Math.min(1, me.shield / maxHp) * 100}%` }} />}
              <b>{Math.ceil(me.hp)} / {maxHp}</b>
            </div>
            <div className="en"><i style={{ width: `${(me.energy / ENERGY.max) * 100}%` }} /></div>
          </div>
        </div>
      )}

      {/* sağ alt: yetenekler */}
      {me && myDef && (
        <>
          {me.heldBall >= 0 && <div className="ball-ind"><i />Top elinde</div>}
          <div className="abilities">
            {myDef.abilities.map((a) => {
              const cd = me.cds[a.slot] ?? 0;
              const ult = a.slot === 3;
              const ultK = me.ult / ULT.max;
              const noEnergy = !ult && a.energyCost > me.energy;
              const ready = ult ? ultK >= 1 && cd <= 0 : cd <= 0 && !noEnergy;
              return (
                <div key={a.id} className={`abil${ult ? ' ult' : ''}${ult && ready ? ' ready-ult' : ''}`}>
                  <AbilityIcon ability={a} size={ult ? 82 : 62} dim={!ready} />
                  {cd > 0 && <div className="cd">{Math.ceil(cd / TICK_RATE)}</div>}
                  {ult && cd <= 0 && ultK < 1 && <div className="ultpct">{Math.floor(ultK * 100)}%</div>}
                  {!ult && a.energyCost > 0 && <span className="cost">{a.energyCost}</span>}
                  <span className="key">{slotKey(a.slot)}</span>
                </div>
              );
            })}
          </div>
        </>
      )}

      {you < 0 && <div className="spec">İZLEYİCİ MODU · <b>←/→</b> oyuncu değiştir · <b>Tab</b> skor tablosu</div>}
      {scoreboard && <Scoreboard welcome={welcome} snap={snap} stats={stats.current} colors={colors} onClose={() => onScoreboard(false)} />}
    </div>
  );
}

function Roster({ list, roster, color, maxHp, ffaYou, ffaColor }: { list: SnapPlayer[]; roster: PlayerInfo[]; color: string; maxHp: number; ffaYou?: number; ffaColor?: string }) {
  return (
    <div className="roster">
      {list.map((p) => {
        const alive = (p.flags & PFlag.Alive) !== 0;
        const c = ffaYou !== undefined && p.idx === ffaYou ? ffaColor! : color;
        return (
          <div key={p.idx} className={`rp${alive ? '' : ' dead'}`} style={{ '--tc': c } as CSSProperties} title={roster[p.idx]?.name}>
            <Portrait id={roster[p.idx]?.characterId ?? 'rai'} />
            <div className="hpb"><i style={{ width: `${Math.max(0, p.hp / maxHp) * 100}%` }} /></div>
          </div>
        );
      })}
    </div>
  );
}

function Crosshair({ type, color }: { type: 'dot' | 'cross' | 'circle'; color: string }) {
  return (
    <svg className="crosshair" width="40" height="40" viewBox="0 0 40 40" style={{ filter: 'drop-shadow(0 0 2px #000)' }}>
      {type === 'dot' && <circle cx="20" cy="20" r="2.6" fill={color} />}
      {type === 'cross' && <g stroke={color} strokeWidth="2" strokeLinecap="round"><path d="M20 8v7M20 25v7M8 20h7M25 20h7" /><circle cx="20" cy="20" r="1.3" fill={color} stroke="none" /></g>}
      {type === 'circle' && <g fill="none" stroke={color} strokeWidth="1.8"><circle cx="20" cy="20" r="9" /><circle cx="20" cy="20" r="1.4" fill={color} stroke="none" /></g>}
    </svg>
  );
}

function Scoreboard({ welcome, snap, stats, colors, onClose }: { welcome: WelcomeMsg; snap: HudSnap; stats: Map<number, LiveStats>; colors: [string, string]; onClose: () => void }) {
  const groups = welcome.kind === 'ffa' ? [welcome.players] : [0, 1].map((t) => welcome.players.filter((p) => p.team === t));
  return (
    <div className="scoreboard" onClick={onClose}>
      {groups.map((g, gi) => (
        <div key={gi}>
          {welcome.kind !== 'ffa' && <><h3 style={{ color: colors[gi] }}>{gi === 0 ? 'Mavi takım' : 'Kırmızı takım'} · {snap.score[gi] ?? 0}</h3><div className="tbar" style={{ background: colors[gi] }} /></>}
          <table className="table">
            <thead><tr><th>Oyuncu</th><th>Karakter</th><th>Can</th><th>Eleme</th><th>Asist</th><th>Ölüm</th><th>İsabet</th><th>Hasar</th><th>Yakalama</th><th>Platform</th></tr></thead>
            <tbody>
              {g.map((p) => {
                const s = stats.get(p.idx) ?? emptyLive();
                const sp = snap.players.find((x) => x.idx === p.idx);
                return (
                  <tr key={p.idx} className={p.idx === welcome.you && !welcome.spectator ? 'me' : ''}>
                    <td><b>{p.name}</b>{p.isBot && <span className="dim small"> (bot)</span>}{!p.connected && <span className="loss small"> bağlantı koptu</span>}</td>
                    <td>{getCharacter(p.characterId).name}</td>
                    <td>{sp && sp.flags & PFlag.Alive ? Math.ceil(sp.hp) : <span className="loss">elendi</span>}</td>
                    <td>{s.elims}</td><td>{s.assists}</td><td>{s.deaths}</td><td>{s.hits}</td><td>{Math.round(s.dmg)}</td><td>{s.catches}{s.perfect ? ` (${s.perfect}★)` : ''}</td>
                    <td className="dim small">{p.platform === 'desktop' ? 'Masaüstü' : p.platform === 'bot' ? 'Bot' : 'Tarayıcı'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

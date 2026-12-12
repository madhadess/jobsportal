import { useEffect, useRef, useState, type CSSProperties } from 'react';
import * as THREE from 'three';
import { LocalMatchTransport, ReplayTransport, type GameTransport, type InputSource } from '@yt/network';
import { GameAudio } from '@yt/audio';
import { MsgC, Phase, getCharacter, ARENA_MAP, type LobbyStateMsg, type ResultMsg, type WelcomeMsg } from '@yt/shared';
import { GameClient } from '../../game/GameClient';
import { useApp, leaveMatch, toast, launchLocal, launchReplay, navigate, type MatchLaunch } from '../store';
import { audio, settings as settingsRef, uiSound } from '../services';
import { teamColors } from '../settings';
import { Button, Portrait, Spinner } from '../components';
import { Hud, accumulateLive, type LiveStats } from '../match/Hud';
import { ReplayBar } from '../match/ReplayBar';
import { OnlineLobby } from '../match/Lobby';
import { Results } from '../match/Results';
import { buildLocalPlayers } from './LocalSelect';

/** Replay izlerken girdi yok: oyun girdisi yerine sabit sıfır örnek */
const NO_INPUT: InputSource = { sample: () => ({ mx: 0, mz: 0, yaw: 0, pitch: 0, buttons: 0, target: -1 }) };

const TIPS = [
  'Top sana doğru gelirken tam isabet anında yakala tuşuna basmak MÜKEMMEL YAKALAMA yapar: enerji ve ulti kazandırır.',
  'Şarjlı atış daha hızlı ve güçlüdür ama hazırlanırken yavaşlarsın. Rakibin yakalama bekleme süresini kolla.',
  'Duvarlardan sektirilen toplar ek hasar verir ve beklenmedik açılardan gelir.',
  'Yuvarlanma ve atılma kısa süreli dokunulmazlık sağlar; zamanlaması iyi bir kaçış, yakalamaktan daha güvenlidir.',
  'Takım arkadaşına pas vermek ulti doldurur ve rakibin yakalama ritmini bozar.',
  'Alan daralmaya başladığında dışarıda kalmak her saniye hasar verir.',
  'Ani ölümde ilk isabet turu kazanır — acele etmeden doğru anı bekle.',
  'Bir karşı atış penceresi açıldığında (KARŞI ATIŞ HAZIR) hemen fırlatılan top çok daha güçlüdür.',
];

/** Maç ekranı: oyun tuvali + HUD + lobi/karakter seçimi + duraklatma + sonuçlar. Yerel ve sunucu maçlarını aynı şekilde yönetir. */
export function MatchScreen({ launch }: { launch: MatchLaunch }) {
  const s = useApp((x) => x.settings);
  const user = useApp((x) => x.user);
  const host = useRef<HTMLDivElement>(null);
  const [client, setClient] = useState<GameClient | null>(null);
  const [transport] = useState<GameTransport>(() => (launch.type === 'local' ? new LocalMatchTransport({ ...launch.opts, realtime: true }) : launch.transport));
  const replay = transport instanceof ReplayTransport ? transport : null;
  const [lobby, setLobby] = useState<LobbyStateMsg | null>(launch.type === 'room' ? launch.transport.lastLobby : null);
  const [welcome, setWelcome] = useState<WelcomeMsg | null>(null);
  const [ready, setReady] = useState(false);
  const [progress, setProgress] = useState<{ k: number; label: string }>({ k: 0, label: 'Bağlanıyor' });
  const [result, setResult] = useState<ResultMsg | null>(null);
  const [paused, setPaused] = useState(false);
  const [scoreboard, setScoreboard] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatText, setChatText] = useState('');
  const [chatTeam, setChatTeam] = useState(false);
  const [chat, setChat] = useState<{ id: number; from: string; team: number; teamOnly: boolean; text: string; at: number }[]>([]);
  const [closed, setClosed] = useState<string | null>(null);
  const stats = useRef(new Map<number, LiveStats>());
  const tip = useRef(TIPS[Math.floor(Math.random() * TIPS.length)]!);
  const colors = teamColors(s.graphics.colorblind);
  const chatId = useRef(0);
  const resultRef = useRef<ResultMsg | null>(null);
  const lockLostAt = useRef(0);
  resultRef.current = result;

  // ── istemci yaşam döngüsü ──
  useEffect(() => {
    const canvas = document.createElement('canvas');
    canvas.className = 'game';
    const overlay = document.createElement('canvas');
    overlay.className = 'overlay';
    host.current!.append(canvas, overlay);
    const cur = settingsRef.current;
    let c: GameClient;
    try {
      c = new GameClient(canvas, overlay, transport, {
        quality: cur.graphics.quality, fov: cur.graphics.fov, shake: cur.graphics.shake,
        ...(replay ? { input: NO_INPUT, now: replay.now, timeScale: () => (replay.paused ? 0 : replay.speed) } : {}),
      });
    } catch (e) {
      toast(`Grafik başlatılamadı (WebGL2 gerekli): ${(e as Error).message}`, 'error', undefined, 9000);
      leaveMatch();
      return;
    }
    if (c.input) { c.input.bindings = structuredClone(cur.input.bindings); c.input.settings = { ...cur.input }; }
    const ga = new GameAudio(audio);
    const fwd = new THREE.Vector3();
    const offs = [
      c.events.on('welcome', (w) => { setWelcome(w); setResult(null); stats.current.clear(); setReady(false); }),
      c.events.on('progress', (k, label) => setProgress({ k, label })),
      c.events.on('ready', () => {
        setReady(true);
        const w = c.welcome!;
        ga.setup(w.arenaId, w.players.map((p) => ({ idx: p.idx, characterId: p.characterId, name: p.name, team: p.team })), w.spectator ? -1 : w.you);
        if (settingsRef.current.gameplay.autoLockOnClick) c.input?.requestLock();
      }),
      c.events.on('event', (e) => ga.event(e)),
      c.events.on('frame', (v) => {
        const cam = c.renderer.cam.camera;
        cam.getWorldDirection(fwd);
        ga.frame({ players: v.players, balls: v.balls, you: v.you, listener: { pos: cam.position, fwd } }, 1 / 60);
      }),
      c.events.on('lobby', (l) => setLobby(l)),
      c.events.on('result', (r) => {
        setResult(r);
        c.input?.releaseLock();
        const w = c.welcome;
        const you = w && !w.spectator ? w.you : -1;
        const won = you >= 0 && (w!.kind === 'ffa' ? r.result.winner === you : r.result.winner === w!.players[you]?.team);
        audio.stinger(won ? 'victory' : 'defeat', 0.2);
        if (you >= 0) audio.speak(w!.players[you]!.characterId, won ? 'victory' : 'defeat', { priority: 3, who: getCharacter(w!.players[you]!.characterId).name });
        ga.stop();
      }),
      c.events.on('chat', (m) => setChat((x) => [...x.slice(-7), { ...m, id: ++chatId.current }])),
      c.events.on('notice', (n) => toast(n.text, n.level === 'error' ? 'error' : n.level === 'warn' ? 'warn' : 'info')),
      c.events.on('kicked', (k) => { setClosed(k.reason); }),
      c.events.on('closed', (code) => { if (code !== 1000 && code !== 4000) setClosed(code === 4002 ? 'Odadan çıkarıldın' : code === 4003 ? 'AFK nedeniyle maçtan çıkarıldın' : 'Sunucu bağlantısı kapandı'); }),
    ];
    if (c.input) {
      c.input.onUiAction = (a, down) => {
        if (a === 'scoreboard') setScoreboard(down);
        else if (a === 'menu' && down) { if (performance.now() - lockLostAt.current > 250) setPaused((p) => !p); }
        else if (a === 'chat' && down && transport.kind === 'colyseus') { setChatOpen(true); c.input!.enabled = false; c.input!.releaseLock(); }
        else if (a === 'emote' && down) transport.send(MsgC.Emote, { id: 'wave' });
      };
    }
    // izleyici: oyuncu değiştir
    const specKey = (e: KeyboardEvent) => { if (c.session.you >= 0) return; if (e.key === 'ArrowRight') c.renderer.cycleSpectate(1); else if (e.key === 'ArrowLeft') c.renderer.cycleSpectate(-1); else if (e.key === 'Tab') { e.preventDefault(); setScoreboard(e.type === 'keydown'); } };
    window.addEventListener('keydown', specKey);
    window.addEventListener('keyup', specKey);
    const onClick = () => { if (c.isReady && !document.pointerLockElement && c.input) c.input.requestLock(); };
    canvas.addEventListener('click', onClick);
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(canvas);
    // tampondaki lobi/hoş geldin mesajları (oda bağlantısı arayüzden önce kuruldu)
    if (launch.type === 'room' && launch.transport.lastWelcome) transport.events.emit('welcome', launch.transport.lastWelcome);
    if (transport instanceof LocalMatchTransport) void transport.start().catch((e: Error) => { toast(`Maç başlatılamadı: ${e.message}`, 'error'); leaveMatch(); });
    if (replay) replay.start();
    setClient(c);
    // kilit kaybı (tarayıcı Esc ile kilidi bırakır) = duraklatma menüsü (yalnızca oyun sırasında)
    const lockChange = () => {
      if (document.pointerLockElement || !c.isReady || !c.input?.enabled || resultRef.current) return;
      lockLostAt.current = performance.now();
      setPaused(true);
    };
    document.addEventListener('pointerlockchange', lockChange);
    return () => {
      for (const o of offs) o();
      window.removeEventListener('keydown', specKey);
      window.removeEventListener('keyup', specKey);
      document.removeEventListener('pointerlockchange', lockChange);
      ro.disconnect();
      ga.stop();
      void audio.playAmbience(null, 1);
      void c.dispose();
      c.renderer.renderer.forceContextLoss();
      canvas.remove(); overlay.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ayar değişiklikleri (kalite, giriş) canlı uygulanır
  useEffect(() => {
    if (!client) return;
    client.setQuality(s.graphics.quality);
    if (client.input) { client.input.bindings = structuredClone(s.input.bindings); client.input.settings = { ...s.input }; }
    client.renderer.cam.settings.fov = s.graphics.fov;
    client.renderer.cam.settings.shake = s.graphics.shake;
  }, [client, s]);

  // duraklatma: girdi kapanır (sunucu maçı devam eder)
  useEffect(() => {
    if (!client?.input) return;
    client.input.enabled = !paused && !chatOpen;
    if (paused) client.input.releaseLock();
  }, [paused, chatOpen, client]);

  const sendChat = () => {
    const t = chatText.trim();
    if (t) transport.send(MsgC.Chat, { text: t, team: chatTeam });
    setChatText(''); setChatOpen(false);
    if (client?.input) { client.input.enabled = true; client.input.requestLock(); }
  };

  const exit = () => { uiSound('ui_back'); leaveMatch(); };
  const inSelect = lobby?.stage === 'select' && !welcome;
  const showLoading = !inSelect && !ready && !result;
  const isLocal = launch.type === 'local';
  const localReplay = transport instanceof LocalMatchTransport ? transport.replay() : null;

  /** Replay sarma: tampon sıfırlanır, skor tablosu o ana kadarki olaylardan yeniden hesaplanır. */
  const seekReplay = (ms: number) => {
    if (!replay) return;
    replay.seek(ms);
    stats.current.clear();
    for (const e of replay.eventsUntil(ms)) accumulateLive(stats.current, e);
    if (result && ms < replay.durationMs) setResult(null);
  };

  const again = () => {
    if (launch.type !== 'local') return;
    const o = launch.opts;
    const seed = (Math.random() * 2 ** 31) | 0;
    const me = o.players[o.you]!;
    leaveMatch();
    setTimeout(() => launchLocal({ ...o, seed, players: buildLocalPlayers(o.kind, o.teamSize, { name: me.name, characterId: me.characterId }, o.players.find((p) => p.isBot)?.botLevel ?? 'normal', seed) }, launch.again), 30);
  };

  return (
    <div className="match" style={{ '--t0': colors[0], '--t1': colors[1] } as CSSProperties}>
      <div ref={host} style={{ position: 'absolute', inset: 0 }} />

      {client && welcome && ready && !result && (
        <Hud client={client} welcome={welcome} settings={s} colors={colors} stats={stats} scoreboard={scoreboard} onScoreboard={setScoreboard} />
      )}

      {client && replay && ready && !result && <ReplayBar client={client} replay={replay} onSeek={seekReplay} onExit={exit} />}

      {/* sohbet günlüğü + giriş */}
      {ready && !result && s.gameplay.chat !== 'off' && (
        <div className="hud" style={{ zIndex: 13 }}>
          <div className="chat-log">
            {chat.filter((m) => Date.now() - m.at < 10000 || chatOpen).filter((m) => s.gameplay.chat === 'all' || m.teamOnly).map((m) => (
              <div key={m.id}><b style={{ color: m.team === 0 ? colors[0] : m.team === 1 ? colors[1] : '#ccc' }}>{m.teamOnly ? '[Takım] ' : ''}{m.from}:</b>{m.text}</div>
            ))}
          </div>
        </div>
      )}
      {chatOpen && (
        <div className="chat-input">
          <input className="input" autoFocus maxLength={140} placeholder={chatTeam ? 'Takıma yaz… (Tab: herkese)' : 'Herkese yaz… (Tab: takıma)'} value={chatText}
            onChange={(e) => setChatText(e.target.value)}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') sendChat(); else if (e.key === 'Escape') { setChatOpen(false); setChatText(''); if (client?.input) client.input.enabled = true; } else if (e.key === 'Tab') { e.preventDefault(); setChatTeam((t) => !t); } }} />
        </div>
      )}

      {inSelect && lobby && launch.type === 'room' && <OnlineLobby lobby={lobby} transport={transport} onLeave={exit} user={user} />}

      {showLoading && (
        <LoadingScreen welcome={welcome} progress={progress} tip={tip.current} colors={colors} onLeave={exit} />
      )}

      {paused && !result && (
        <div className="pause" onClick={(e) => { if (e.target === e.currentTarget) setPaused(false); }}>
          <div className="box">
            <h2>{isLocal ? 'Duraklatıldı' : 'Menü'}</h2>
            {!isLocal && <p className="small dim" style={{ margin: 0, textAlign: 'center' }}>Çevrimiçi maç arka planda devam ediyor.</p>}
            <Button variant="primary" icon="play" onClick={() => { setPaused(false); client?.input?.requestLock(); }}>Devam et</Button>
            <Button icon="settings" onClick={() => { setPaused(false); navigate({ id: 'settings' }); }}>Ayarlar</Button>
            <Button icon="info" onClick={() => setScoreboard((x) => !x)}>Skor tablosu</Button>
            <Button variant="danger" icon="logout" onClick={exit}>{isLocal ? 'Maçtan çık' : launch.type === 'room' && launch.spectate ? 'İzlemeyi bırak' : 'Maçtan ayrıl (terk cezası olabilir)'}</Button>
          </div>
        </div>
      )}

      {result && welcome && (
        <Results result={result} welcome={welcome} stats={stats.current} colors={colors}
          canRematch={launch.type === 'room' && lobby?.kind === 'custom' && lobby.hostIdx === lobby.you}
          onRematch={() => { transport.send(MsgC.Rematch, {}); setResult(null); setWelcome(null); setReady(false); }}
          onAgain={isLocal ? again : undefined}
          onLeave={exit}
          replayId={launch.type === 'room' && welcome.kind !== 'training' ? result.result.matchId : null}
          onWatch={replay ? () => { seekReplay(0); replay.paused = false; } : localReplay && localReplay.frames.length > 30 ? () => { const d = structuredClone(localReplay); leaveMatch(); setTimeout(() => launchReplay(d), 30); } : undefined}
          watchLabel={replay ? 'Baştan izle' : 'Kaydı izle'}
          leaveLabel={replay ? 'Replay\'den çık' : 'Ana menü'} />
      )}

      {closed && !result && (
        <div className="pause"><div className="box"><h2>Bağlantı</h2><p style={{ textAlign: 'center' }}>{closed}</p><Button variant="primary" onClick={exit}>Ana menüye dön</Button></div></div>
      )}

      {/* oyun aşaması bilgi: maç sonu ama sonuç gelmediyse */}
      {client && ready && !result && client.view?.latest.phase === Phase.MatchEnd && <div className="hud"><div className="banner"><Spinner /></div></div>}
    </div>
  );
}

function LoadingScreen({ welcome, progress, tip, colors, onLeave }: { welcome: WelcomeMsg | null; progress: { k: number; label: string }; tip: string; colors: [string, string]; onLeave: () => void }) {
  const arena = welcome ? ARENA_MAP[welcome.arenaId] : null;
  const teams = welcome ? (welcome.kind === 'ffa' ? [welcome.players] : [0, 1].map((t) => welcome.players.filter((p) => p.team === t))) : [];
  return (
    <div className="loading-screen">
      <div className="vs">
        {teams.map((g, gi) => (
          <div key={gi} style={{ display: 'contents' }}>
            {gi > 0 && <div className="vs-x">VS</div>}
            <div className="team">
              {g.slice(0, 6).map((p, i) => (
                <div key={p.idx} className="lp" style={{ '--tc': welcome!.kind === 'ffa' ? colors[1] : colors[gi], animationDelay: `${i * 0.06 + gi * 0.2}s` } as CSSProperties}>
                  <Portrait id={p.characterId} kind="full" />
                  <b>{p.name}</b><small>{getCharacter(p.characterId).name}{p.isBot ? ' · bot' : ''}</small>
                </div>
              ))}
            </div>
          </div>
        ))}
        {!welcome && <Spinner size={44} />}
      </div>
      <div className="ld-foot">
        <h2>{arena ? arena.name : 'Maç hazırlanıyor'}</h2>
        {arena && <span className="dim">{arena.subtitle} · {arena.features.join(' · ')}</span>}
        <div className="bar"><div className="bar-fill" style={{ width: `${Math.round(progress.k * 100)}%` }} /><span className="bar-l">{progress.label} {Math.round(progress.k * 100)}%</span></div>
        <p className="tip"><b>İPUCU:</b> {tip}</p>
        <div><Button variant="plain" icon="close" onClick={onLeave}>Vazgeç</Button></div>
      </div>
    </div>
  );
}

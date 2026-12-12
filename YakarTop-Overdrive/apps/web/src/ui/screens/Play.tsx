import { useState, type CSSProperties } from 'react';
import { ARENAS, COMPETITIVE_ARENAS, TEAM_SIZE_LABEL, BOT_LEVEL_NAME, type ArenaId, type TeamSize, type BotLevel, type QueueMode } from '@yt/shared';
import { useApp, navigate, queueFor, toast, errText, enterRoom, joinRoom } from '../store';
import { api, hub, clientKind } from '../services';
import { Button, Panel, ScreenHeader, Segmented, useLoad, Empty, Spinner } from '../components';
import { Icon, type UiIconName } from '../icons';

type ModeId = 'ranked' | 'unranked' | 'ffa' | 'custom' | 'bots' | 'training' | 'parkour' | 'spectate';

const MODES: { id: ModeId; title: string; desc: string; icon: UiIconName; c1: string; c2: string; tag?: string; online?: boolean; registered?: boolean }[] = [
  { id: 'ranked', title: 'Dereceli', desc: 'MMR ve sezon rütbesi için yarış. Beceri tabanlı eşleştirme, terk cezası.', icon: 'trophy', c1: '#2a1440', c2: '#ffd23f', tag: 'Rekabetçi', online: true, registered: true },
  { id: 'unranked', title: 'Derecesiz', desc: 'Rütbe baskısı olmadan gerçek oyunculara karşı. Uzun beklemede botla tamamlanır.', icon: 'swords', c1: '#0f2448', c2: '#45f0ff', online: true },
  { id: 'ffa', title: 'Herkes Tek', desc: '6 oyuncu, takım yok, orta bariyer yok. Son ayakta kalan kazanır.', icon: 'star', c1: '#3a0f2a', c2: '#ff3d8a', online: true },
  { id: 'custom', title: 'Özel Oda', desc: 'Arkadaşlarınla oda kur: arena, takım boyutu, tur, can ve top sayısını sen belirle.', icon: 'link', c1: '#14304a', c2: '#5dff9a', online: true },
  { id: 'bots', title: 'Botlara Karşı', desc: '4 zorluk seviyesinde yapay zekâya karşı tam maç. Çevrimdışı da oynanabilir.', icon: 'bot', c1: '#1e1a48', c2: '#a48bff' },
  { id: 'training', title: 'Antrenman', desc: 'Hedef mankenleri, hızlı bekleme süreleri, sınırsız enerji. Yetenekleri dene.', icon: 'flag', c1: '#16302a', c2: '#7dffb0' },
  { id: 'parkour', title: 'Parkur Laboratuvarı', desc: 'Duvar koşusu, çift zıplama, hava atılması. Kontrol noktaları ve hedefler.', icon: 'play', c1: '#2a2410', c2: '#ffb347' },
  { id: 'spectate', title: 'İzle', desc: 'Canlı turnuva maçlarını veya oda koduyla bir maçı izleyici olarak takip et.', icon: 'eye', c1: '#1a1d33', c2: '#c9d6ff', online: true },
];

const ARENA_GRAD: Record<ArenaId, string> = {
  neon_tokyo: 'linear-gradient(135deg,#1a0b3a,#ff3d8a 140%)',
  sky_temple: 'linear-gradient(135deg,#6a5fa8,#ffd9a8 130%)',
  volcanic_core: 'linear-gradient(135deg,#2a0a06,#ff5a1f 130%)',
  frozen_kingdom: 'linear-gradient(135deg,#1c3a6a,#cfefff 130%)',
  overdrive_stadium: 'linear-gradient(135deg,#0b1a3a,#45f0ff 140%)',
  parkour_lab: 'linear-gradient(135deg,#1d2030,#ffb347 140%)',
};

export function ArenaPicker({ value, onChange, allowRandom = true, list = COMPETITIVE_ARENAS }: { value: ArenaId | 'random'; onChange: (a: ArenaId | 'random') => void; allowRandom?: boolean; list?: ArenaId[] }) {
  return (
    <div className="arena-pick">
      {allowRandom && <button className={value === 'random' ? 'on' : ''} style={{ background: 'linear-gradient(135deg,#222650,#555b9a)' }} onClick={() => onChange('random')}><b>Rastgele</b><small>Rekabetçi havuz</small></button>}
      {list.map((id) => { const a = ARENAS.find((x) => x.id === id)!; return (
        <button key={id} className={value === id ? 'on' : ''} style={{ background: ARENA_GRAD[id] }} onClick={() => onChange(id)} title={a.lore}><b>{a.name}</b><small>{a.subtitle}</small></button>
      ); })}
    </div>
  );
}

export function SizePicker({ value, onChange, sizes = [1, 2, 3, 4, 5] }: { value: TeamSize; onChange: (t: TeamSize) => void; sizes?: TeamSize[] }) {
  return (
    <div className="size-pick" style={{ gridTemplateColumns: `repeat(${sizes.length}, 1fr)` }}>
      {sizes.map((t) => <button key={t} className={value === t ? 'on' : ''} onClick={() => onChange(t)}><b>{t}v{t}</b><small>{TEAM_SIZE_LABEL[t].split(' ').slice(1).join(' ')}</small></button>)}
    </div>
  );
}

const pickArena = (a: ArenaId | 'random'): ArenaId => (a === 'random' ? COMPETITIVE_ARENAS[Math.floor(Math.random() * COMPETITIVE_ARENAS.length)]! : a);

export function PlayScreen() {
  const user = useApp((s) => s.user);
  const offline = useApp((s) => s.offline);
  const hubConnected = useApp((s) => s.hubConnected);
  const queue = useApp((s) => s.queue);
  const party = useApp((s) => s.party);
  const [mode, setMode] = useState<ModeId>(offline ? 'bots' : 'unranked');
  const [size, setSize] = useState<TeamSize>(3);
  const [arena, setArena] = useState<ArenaId | 'random'>('random');
  const [bot, setBot] = useState<BotLevel>('normal');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [botWhere, setBotWhere] = useState<'server' | 'local'>(offline ? 'local' : 'server');
  const online = !offline && !!user;
  const notLeader = !!party && party.leader !== user?.id;

  const disabledReason = (m: (typeof MODES)[number]): string | null => {
    if (m.online && !online) return 'Çevrimiçi hesap gerekli';
    if (m.registered && user?.guest) return 'Kalıcı hesap gerekli';
    return null;
  };

  const startQueue = (qm: QueueMode) => {
    if (notLeader) { toast('Sıraya yalnızca parti lideri girebilir', 'warn'); return; }
    if (party && qm === 'ffa') { toast('Herkes Tek modunda parti ile sıraya girilemez', 'warn'); return; }
    if (party && party.members.length > size) { toast(`Parti (${party.members.length} kişi) bu takım boyutuna sığmıyor`, 'warn'); return; }
    queueFor({ mode: qm, teamSize: qm === 'ffa' ? 1 : size });
  };

  const createRoom = async (kind: 'custom' | 'bots' | 'training' | 'parkour') => {
    setBusy(true);
    try {
      const r = await api.post<{ roomId: string; code: string; reservation: unknown }>('/rooms', { kind, teamSize: kind === 'training' || kind === 'parkour' ? 1 : size, botLevel: bot, arenaId: kind === 'parkour' ? 'parkour_lab' : pickArena(arena) });
      const room = await hub.consume(r.reservation);
      await enterRoom(room);
    } catch (e) { toast(`Oda oluşturulamadı: ${errText(e)}`, 'error'); } finally { setBusy(false); }
  };

  const joinCode = async (spectate: boolean) => {
    const c = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(c)) { toast('Oda kodu 6 karakter olmalı', 'warn'); return; }
    setBusy(true);
    try {
      const r = await api.get<{ roomId: string; locked: boolean }>(`/rooms/code/${c}`);
      await joinRoom(r.roomId, spectate);
    } catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
  };

  const local = (kind: 'bots' | 'training' | 'parkour') => {
    navigate({ id: 'local-select', opts: { kind, arenaId: kind === 'parkour' ? 'parkour_lab' : pickArena(arena), teamSize: kind === 'bots' ? size : 1, bots: kind === 'bots' ? size * 2 - 1 : kind === 'training' ? 3 : 0, botLevel: bot } });
  };

  const searching = queue.state !== 'idle';
  const m = MODES.find((x) => x.id === mode)!;

  return (
    <div className="screen">
      <ScreenHeader title="Oyna" sub={offline ? 'Çevrimdışı mod — yalnızca yerel modlar' : party ? `Parti: ${party.members.length} oyuncu${notLeader ? ' · lider sıraya girer' : ''}` : 'Bir mod seç'} />
      <div className="modes">
        {MODES.map((x) => {
          const why = disabledReason(x);
          return (
            <button key={x.id} className={`mode-card${mode === x.id ? ' sel' : ''}${why ? ' disabled' : ''}`} style={{ '--m1': x.c1, '--m2': x.c2 } as CSSProperties} onClick={() => { if (why) { toast(why, 'warn'); return; } setMode(x.id); }}>
              <span className="mode-ic"><Icon name={x.icon} size={30} /></span>
              {(x.tag || why) && <span className="tag">{why ?? x.tag}</span>}
              <h3>{x.title}</h3>
              <p>{x.desc}</p>
            </button>
          );
        })}
      </div>

      <div className="play-cfg">
        <Panel title={m.title}>
          {(mode === 'ranked' || mode === 'unranked') && (
            <div className="col">
              <SizePicker value={size} onChange={setSize} />
              <p className="small dim" style={{ margin: 0 }}>{mode === 'ranked' ? 'Dereceli maçlar BO5 (3 tur) oynanır; her takım boyutunun ayrı MMR\'ı vardır. İlk 10 maç yerleştirme maçıdır.' : 'Derecesiz maçlar MMR\'ı etkilemez; XP ve sezon bileti ilerlemesi kazandırır.'}</p>
            </div>
          )}
          {mode === 'ffa' && <p className="dim" style={{ margin: 0 }}>6 oyunculu serbest maç. Her oyuncu kendi takımıdır; arena merkezinde bariyer yoktur.</p>}
          {(mode === 'custom' || mode === 'bots') && (
            <div className="col">
              <SizePicker value={size} onChange={setSize} />
              <ArenaPicker value={arena} onChange={setArena} />
              {mode === 'bots' && <div className="row"><span className="dim small" style={{ width: 90 }}>Bot zorluğu</span><Segmented options={(['easy', 'normal', 'hard', 'pro'] as BotLevel[]).map((b) => ({ id: b, label: BOT_LEVEL_NAME[b] }))} value={bot} onChange={setBot} /></div>}
              {mode === 'bots' && online && <div className="row"><span className="dim small" style={{ width: 90 }}>Çalıştırma</span><Segmented options={[{ id: 'server', label: 'Sunucuda (XP kazandırır)' }, { id: 'local', label: 'Yerel (gecikmesiz)' }]} value={botWhere} onChange={setBotWhere} /></div>}
            </div>
          )}
          {mode === 'training' && <div className="col"><ArenaPicker value={arena} onChange={setArena} allowRandom={false} /><p className="small dim" style={{ margin: 0 }}>Antrenmanda bekleme süreleri 4 kat hızlı, enerji 3 kat hızlı dolar; mankenler ölünce yeniden doğar ve düşme hasarı yoktur.</p></div>}
          {mode === 'parkour' && <p className="dim" style={{ margin: 0 }}>Parkur Laboratuvarı: hareket mekaniklerini (duvar zıplaması, kayma, hava atılması, çift zıplama) öğren, kontrol noktalarından geç ve hedefleri vur. Süren kaydedilir.</p>}
          {mode === 'spectate' && <SpectateList />}
          {(mode === 'custom' || mode === 'spectate') && (
            <div className="row" style={{ marginTop: 14 }}>
              <input className="input code" placeholder="ODA KODU" value={code} maxLength={6} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} style={{ maxWidth: 220 }} />
              {mode === 'custom' && <Button disabled={busy || code.length !== 6} icon="link" onClick={() => void joinCode(false)}>Koda katıl</Button>}
              <Button disabled={busy || code.length !== 6} icon="eye" onClick={() => void joinCode(true)}>İzleyici olarak</Button>
            </div>
          )}
        </Panel>

        <Panel title="Başlat">
          <div className="col">
            {(mode === 'ranked' || mode === 'unranked' || mode === 'ffa') && (
              searching ? <Button big variant="danger" icon="close" onClick={() => hub.cancelQueue()}>Sırayı iptal et</Button>
                : <Button big variant={mode === 'ranked' ? 'accent' : 'primary'} icon="play" disabled={!hubConnected || notLeader} onClick={() => startQueue(mode as QueueMode)}>{notLeader ? 'Lider bekleniyor' : 'Sıraya gir'}</Button>
            )}
            {mode === 'custom' && <Button big variant="primary" icon="plus" disabled={busy} onClick={() => void createRoom('custom')}>{busy ? <Spinner size={18} /> : 'Oda kur'}</Button>}
            {mode === 'bots' && <Button big variant="primary" icon="play" disabled={busy} onClick={() => (botWhere === 'server' && online ? void createRoom('bots') : local('bots'))}>Maçı başlat</Button>}
            {mode === 'training' && <Button big variant="primary" icon="play" onClick={() => local('training')}>Antrenmana başla</Button>}
            {mode === 'parkour' && <Button big variant="primary" icon="play" onClick={() => local('parkour')}>Parkura başla</Button>}
            {!hubConnected && online && <p className="small dim" style={{ margin: 0 }}>Çevrimiçi servise bağlanılıyor…</p>}
            <p className="small dim" style={{ margin: 0 }}>Sunucu: {clientKind === 'desktop' ? 'masaüstü' : 'tarayıcı'} istemcisi · çapraz platform eşleştirme açık</p>
          </div>
        </Panel>
      </div>
    </div>
  );
}

function SpectateList() {
  const live = useLoad(() => api.get<{ roomId: string; metadata: { kind?: string; teamSize?: number; arenaId?: string; names?: string[] }; clients: number }[]>('/rooms/public'), []);
  if (live.loading) return <Spinner />;
  if (live.error) return <Empty>{live.error}</Empty>;
  if (!live.data?.length) return <Empty>Şu anda izlenebilir canlı turnuva maçı yok. Bir arkadaşının oda kodunu girerek izleyebilirsin.</Empty>;
  return (
    <div className="col">
      {live.data.map((r) => (
        <div key={r.roomId} className="row" style={{ justifyContent: 'space-between' }}>
          <span><b>{r.metadata.arenaId ?? 'Maç'}</b> <span className="dim small">{r.metadata.teamSize}v{r.metadata.teamSize} · {r.clients} bağlı</span></span>
          <Button icon="eye" onClick={() => void joinRoom(r.roomId, true)}>İzle</Button>
        </div>
      ))}
      <Button variant="plain" icon="replay" onClick={live.reload}>Yenile</Button>
    </div>
  );
}

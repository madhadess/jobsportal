import { useEffect, useState, type CSSProperties } from 'react';
import { MsgC, ARENAS, BOT_LEVEL_NAME, getCharacter, type LobbyStateMsg, type CustomConfig, type BotLevel, type ArenaId, type TeamSize } from '@yt/shared';
import type { GameTransport, PublicUserDto } from '@yt/network';
import { CharacterSelect } from '../CharacterSelect';
import { Button, Panel, Portrait, Modal, Segmented, Toggle, Field, Slider } from '../components';
import { Icon } from '../icons';
import { useApp, toast } from '../store';
import { hub } from '../services';

const KIND_NAME: Record<string, string> = { ranked: 'Dereceli', unranked: 'Derecesiz', custom: 'Özel Oda', bots: 'Botlara Karşı', training: 'Antrenman', ffa: 'Herkes Tek', tournament: 'Turnuva', parkour: 'Parkur' };

export function OnlineLobby({ lobby, transport, onLeave, user }: { lobby: LobbyStateMsg; transport: GameTransport; onLeave: () => void; user: PublicUserDto | null }) {
  const me = lobby.seats[lobby.you];
  const [picked, setPicked] = useState(me?.characterId || user?.favoriteChar || 'rai');
  const [now, setNow] = useState(Date.now());
  const [cfgOpen, setCfgOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [chatText, setChatText] = useState('');
  const [log, setLog] = useState<{ from: string; text: string; team: number }[]>([]);
  const isHost = lobby.hostIdx === lobby.you && lobby.you >= 0;
  const matchmade = ['ranked', 'unranked', 'ffa', 'tournament'].includes(lobby.kind);
  const locked = !!me?.locked;
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(t); }, []);
  useEffect(() => { if (me && me.characterId && me.characterId !== picked && me.locked) setPicked(me.characterId); }, [me, picked]);
  useEffect(() => transport.events.on('chat', (c) => setLog((l) => [...l.slice(-30), { from: c.from, text: c.text, team: c.team }])), [transport]);
  // ilk açılışta varsayılan seçimi bildir (takım arkadaşları görsün)
  useEffect(() => { if (me && !me.locked) transport.send(MsgC.PickCharacter, { characterId: picked }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (id: string) => { setPicked(id); transport.send(MsgC.PickCharacter, { characterId: id }); };
  const lockIn = () => transport.send(MsgC.PickCharacter, { characterId: picked, lock: true });
  const timer = lobby.selectEndsAt ? (lobby.selectEndsAt - now) / 1000 : null;

  const unavailable: Record<string, string> = {};
  if (lobby.uniquePerTeam && me) for (const s of lobby.seats) if (s.idx !== me.idx && s.team === me.team && s.characterId && (s.userId || s.isBot)) unavailable[s.characterId] = s.name;

  const teams = lobby.kind === 'ffa' ? [lobby.seats] : [0, 1].map((t) => lobby.seats.filter((s) => s.team === t));
  const humans = lobby.seats.filter((s) => s.userId && s.connected).length;

  return (
    <>
      <CharacterSelect
        picked={picked}
        onPick={pick}
        locked={locked}
        unavailable={unavailable}
        title={<>{KIND_NAME[lobby.kind]} · {lobby.teamSize}v{lobby.teamSize} · {ARENAS.find((a) => a.id === lobby.arenaId)?.name}</>}
        timer={timer}
        left={
          <>
            {lobby.kind === 'custom' && (
              <Panel title="Oda kodu" right={<Button variant="plain" icon="link" onClick={() => { void navigator.clipboard?.writeText(lobby.code); toast('Oda kodu kopyalandı', 'ok'); }}>Kopyala</Button>}>
                <div style={{ font: '900 italic 34px var(--display)', letterSpacing: 8, textAlign: 'center' }}>{lobby.code}</div>
                <div className="row" style={{ marginTop: 8 }}>
                  <Button style={{ flex: 1 }} icon="friends" onClick={() => setInviteOpen(true)}>Davet et</Button>
                  {isHost && <Button style={{ flex: 1 }} icon="settings" onClick={() => setCfgOpen(true)}>Ayarlar</Button>}
                </div>
                <p className="small dim" style={{ margin: '8px 0 0' }}>{lobby.spectators} izleyici · sunucu {lobby.region}</p>
              </Panel>
            )}
            {teams.map((g, gi) => (
              <Panel key={gi} title={lobby.kind === 'ffa' ? 'Oyuncular' : gi === 0 ? 'Mavi takım' : 'Kırmızı takım'}
                right={lobby.kind === 'custom' && me && me.team !== gi && gi < 2 ? <Button variant="plain" onClick={() => transport.send(MsgC.SwitchTeam, { team: gi })}>Geç</Button> : isHost && lobby.kind === 'custom' ? <Button variant="plain" icon="bot" onClick={() => transport.send(MsgC.AddBot, { team: gi })}>Bot</Button> : undefined}>
                <div className="col" style={{ gap: 6 }}>
                  {g.map((s) => {
                    const empty = !s.userId && !s.isBot;
                    return (
                      <div key={s.idx} className={`seat${s.idx === lobby.you ? ' me' : ''}${empty ? ' empty' : ''}`} style={{ '--tc': lobby.kind === 'ffa' ? '#ff3d8a' : gi === 0 ? 'var(--t0)' : 'var(--t1)' } as CSSProperties}>
                        {empty ? <div className="portrait" style={{ width: 46, height: 46 }} /> : <Portrait id={s.characterId || 'rai'} />}
                        <div>
                          <b>{empty ? 'Boş koltuk' : s.name}{s.idx === lobby.hostIdx && <Icon name="crown" size={13} color="var(--gold)" style={{ marginLeft: 5 }} />}</b>
                          <small>{empty ? (lobby.kind === 'custom' ? 'Davet bekleniyor' : 'Oyuncu bekleniyor') : `${getCharacter(s.characterId || 'rai').name}${s.isBot ? ` · ${BOT_LEVEL_NAME[s.botLevel ?? 'normal']} bot` : s.platform === 'desktop' ? ' · masaüstü' : ' · tarayıcı'}${s.level ? ` · Sv.${s.level}` : ''}${!s.connected && s.userId ? ' · bağlantı yok' : ''}`}</small>
                          {s.rank && lobby.kind === 'ranked' && <small style={{ display: 'block', color: 'var(--gold)' }}>{s.rank}</small>}
                        </div>
                        <div className="row" style={{ gap: 4 }}>
                          {!empty && <span className={`st${s.locked || s.ready ? ' ok' : ''}`}>{s.locked ? 'Kilitli' : s.ready ? 'Hazır' : s.isBot ? '' : 'Seçiyor'}</span>}
                          {isHost && s.isBot && <Button variant="plain" icon="close" onClick={() => transport.send(MsgC.RemoveBot, { idx: s.idx })} aria-label="Botu kaldır" />}
                          {isHost && !s.isBot && s.userId && s.idx !== lobby.you && <Button variant="plain" icon="logout" onClick={() => transport.send(MsgC.Kick, { idx: s.idx })} aria-label="Çıkar" />}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Panel>
            ))}
            <Panel title="Sohbet" className="lobby-chat">
              <div className="log">{log.map((m, i) => <div key={i}><b style={{ color: m.team === 0 ? 'var(--t0)' : m.team === 1 ? 'var(--t1)' : '#ccc' }}>{m.from}:</b> {m.text}</div>)}</div>
              <input className="input" placeholder="Mesaj yaz ve Enter'a bas" value={chatText} maxLength={140} onChange={(e) => setChatText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && chatText.trim()) { transport.send(MsgC.Chat, { text: chatText.trim() }); setChatText(''); } }} />
            </Panel>
          </>
        }
        actions={
          <>
            {lobby.you < 0 && <p className="dim" style={{ margin: 0 }}>İzleyici olarak bağlısın; maç başlayınca görüntü gelecek.</p>}
            {me && matchmade && <Button variant="primary" big icon="lock" disabled={locked} onClick={lockIn}>{locked ? 'Kilitlendi' : 'Kilitle'}</Button>}
            {me && !matchmade && <Button variant={me.ready ? 'ghost' : 'primary'} big icon="check" onClick={() => transport.send(MsgC.Ready, { ready: !me.ready })}>{me.ready ? 'Hazır değilim' : 'Hazırım'}</Button>}
            {isHost && !matchmade && <Button variant="accent" big icon="play" disabled={humans < 1} onClick={() => transport.send(MsgC.StartMatch, {})}>Maçı başlat</Button>}
            {isHost && lobby.kind === 'custom' && <p className="small dim" style={{ margin: 0 }}>Boş koltuklar maça katılmaz. Bot eklemek için takım başlığındaki “Bot” düğmesini kullan.</p>}
            <Button icon="logout" variant="danger" onClick={onLeave}>{matchmade ? 'Ayrıl (terk cezası olabilir)' : 'Odadan ayrıl'}</Button>
          </>
        }
      />
      {cfgOpen && lobby.config && <ConfigModal cfg={lobby.config} onClose={() => setCfgOpen(false)} onSave={(c) => { transport.send(MsgC.Configure, c); setCfgOpen(false); }} />}
      {inviteOpen && <InviteModal roomId={(transport as unknown as { room?: { roomId: string } }).room?.roomId ?? ''} code={lobby.code} onClose={() => setInviteOpen(false)} />}
    </>
  );
}

function ConfigModal({ cfg, onClose, onSave }: { cfg: CustomConfig; onClose: () => void; onSave: (c: Partial<CustomConfig>) => void }) {
  const [c, setC] = useState<CustomConfig>({ ...cfg });
  const set = <K extends keyof CustomConfig>(k: K, v: CustomConfig[K]) => setC((x) => ({ ...x, [k]: v }));
  return (
    <Modal title="Oda ayarları" wide onClose={onClose} actions={<><Button onClick={onClose}>Vazgeç</Button><Button variant="primary" onClick={() => onSave(c)}>Uygula</Button></>}>
      <Field label="Arena"><select className="input" value={c.arenaId} onChange={(e) => set('arenaId', e.target.value as ArenaId)}>{ARENAS.filter((a) => a.id !== 'parkour_lab').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      <Field label="Takım boyutu"><Segmented options={([1, 2, 3, 4, 5] as TeamSize[]).map((t) => ({ id: t, label: `${t}v${t}` }))} value={c.teamSize} onChange={(v) => set('teamSize', v)} /></Field>
      <Field label="Kazanmak için tur" hint="İlk bu sayıya ulaşan kazanır"><Slider value={c.roundsToWin} min={1} max={5} step={1} onChange={(v) => set('roundsToWin', v)} format={(v) => String(v)} /></Field>
      <Field label="Tur süresi"><Slider value={c.roundTimeSec} min={60} max={300} step={15} onChange={(v) => set('roundTimeSec', v)} format={(v) => `${v} sn`} /></Field>
      <Field label="Başlangıç canı"><Slider value={c.startHp} min={50} max={200} step={10} onChange={(v) => set('startHp', v)} format={(v) => String(v)} /></Field>
      <Field label="Top sayısı"><Slider value={c.ballCount} min={1} max={9} step={1} onChange={(v) => set('ballCount', v)} format={(v) => String(v)} /></Field>
      <Field label="Orta bariyer"><Toggle value={c.barrier} onChange={(v) => set('barrier', v)} /></Field>
      <Field label="Daralan alan"><Toggle value={c.shrink} onChange={(v) => set('shrink', v)} /></Field>
      <Field label="Aynı karakter tekrarı" hint="Bir takımda aynı karakter birden fazla seçilebilir"><Toggle value={c.allowDuplicates} onChange={(v) => set('allowDuplicates', v)} /></Field>
      <Field label="Bot zorluğu"><Segmented options={(['easy', 'normal', 'hard', 'pro'] as BotLevel[]).map((b) => ({ id: b, label: BOT_LEVEL_NAME[b] }))} value={c.botLevel} onChange={(v) => set('botLevel', v)} /></Field>
      <Field label="İzleyicilere açık"><Toggle value={c.spectators} onChange={(v) => set('spectators', v)} /></Field>
      <Field label="Herkes tek (takımsız)"><Toggle value={c.ffa} onChange={(v) => set('ffa', v)} /></Field>
    </Modal>
  );
}

function InviteModal({ roomId, code, onClose }: { roomId: string; code: string; onClose: () => void }) {
  const friends = useApp((s) => s.friends);
  const online = friends?.friends.filter((f) => f.presence.status !== 'offline') ?? [];
  return (
    <Modal title="Arkadaş davet et" onClose={onClose}>
      {online.length ? online.map((f) => (
        <div key={f.userId} className="row" style={{ justifyContent: 'space-between', padding: '6px 0' }}>
          <span><b>{f.username}</b> <span className="small dim">{f.presence.status === 'in_match' ? 'maçta' : 'çevrimiçi'}</span></span>
          <Button icon="plus" onClick={() => { hub.roomInvite(f.userId, roomId, code); toast(`${f.username} davet edildi`, 'ok'); }}>Davet</Button>
        </div>
      )) : <p className="dim">Çevrimiçi arkadaşın yok. Oda kodunu ({code}) paylaşarak da davet edebilirsin.</p>}
    </Modal>
  );
}

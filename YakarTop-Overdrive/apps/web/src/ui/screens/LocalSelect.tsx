import { useState } from 'react';
import { CHARACTERS, ARENAS, BOT_LEVEL_NAME, TEAM_SIZE_LABEL, type PlayerInfo, type BotLevel, type ArenaId, type TeamSize, type MatchKind } from '@yt/shared';
import { useApp, launchLocal, back, type Screen } from '../store';
import { Button, Panel, Segmented } from '../components';
import { CharacterSelect } from '../CharacterSelect';
import { clientKind } from '../services';

type Cfg = Extract<Screen, { id: 'local-select' }>['opts'];

/** Çevrimdışı maç kadrosu: insan oyuncu 0. indeks, takım başına benzersiz karakterli botlar. */
export function buildLocalPlayers(kind: MatchKind, teamSize: TeamSize, me: { name: string; characterId: string }, botLevel: BotLevel, seed: number): PlayerInfo[] {
  const rnd = (() => { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); })();
  const players: PlayerInfo[] = [{ idx: 0, name: me.name, team: 0, characterId: me.characterId, isBot: false, connected: true, platform: clientKind }];
  if (kind === 'parkour') return players;
  if (kind === 'training') {
    for (let i = 0; i < 3; i++) players.push({ idx: i + 1, name: `HEDEF-${i + 1}`, team: 1, characterId: CHARACTERS[(i * 4 + 5) % 12]!.id, isBot: true, botLevel: 'easy', connected: true, platform: 'bot' });
    return players;
  }
  const used: Set<string>[] = [new Set([me.characterId]), new Set()];
  const pick = (team: number) => {
    const pool = CHARACTERS.filter((c) => !used[team]!.has(c.id));
    const c = pool[Math.floor(rnd() * pool.length)]!;
    used[team]!.add(c.id);
    return c;
  };
  for (let i = 1; i < teamSize * 2; i++) {
    const team = i < teamSize ? 0 : 1;
    const c = pick(team);
    players.push({ idx: i, name: `${c.name} (Bot)`, team, characterId: c.id, isBot: true, botLevel, connected: true, platform: 'bot' });
  }
  return players;
}

export function LocalSelectScreen({ cfg }: { cfg: Cfg }) {
  const user = useApp((s) => s.user);
  const [picked, setPicked] = useState(user?.favoriteChar ?? 'rai');
  const [arena, setArena] = useState<ArenaId>(cfg.arenaId);
  const [bot, setBot] = useState<BotLevel>(cfg.botLevel);
  const [size, setSize] = useState<TeamSize>(cfg.teamSize);
  const title = cfg.kind === 'training' ? 'Antrenman' : cfg.kind === 'parkour' ? 'Parkur Laboratuvarı' : 'Botlara Karşı · Çevrimdışı';

  const start = () => {
    const seed = (Math.random() * 2 ** 31) | 0;
    const players = buildLocalPlayers(cfg.kind, size, { name: user?.username ?? 'Oyuncu', characterId: picked }, bot, seed);
    launchLocal({ arenaId: cfg.kind === 'parkour' ? 'parkour_lab' : arena, teamSize: size, kind: cfg.kind, players, you: 0, seed, record: true }, { id: 'local-select', opts: { ...cfg, arenaId: arena, botLevel: bot, teamSize: size } });
  };

  return (
    <CharacterSelect
      picked={picked}
      onPick={setPicked}
      locked={false}
      title={title}
      left={
        <>
          <Panel title="Maç ayarları">
            <div className="col">
              {cfg.kind === 'bots' && (
                <>
                  <span className="small dim">Takım boyutu</span>
                  <Segmented options={([1, 2, 3, 4, 5] as TeamSize[]).map((t) => ({ id: t, label: `${t}v${t}` }))} value={size} onChange={setSize} />
                  <span className="small dim">{TEAM_SIZE_LABEL[size]}</span>
                  <span className="small dim">Bot zorluğu</span>
                  <Segmented options={(['easy', 'normal', 'hard', 'pro'] as BotLevel[]).map((b) => ({ id: b, label: BOT_LEVEL_NAME[b] }))} value={bot} onChange={setBot} />
                </>
              )}
              {cfg.kind !== 'parkour' && (
                <>
                  <span className="small dim">Arena</span>
                  <select className="input" value={arena} onChange={(e) => setArena(e.target.value as ArenaId)}>
                    {ARENAS.filter((a) => a.id !== 'parkour_lab').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                  <p className="small dim" style={{ margin: 0 }}>{ARENAS.find((a) => a.id === arena)?.lore}</p>
                </>
              )}
              {cfg.kind === 'parkour' && <p className="small dim" style={{ margin: 0 }}>Kontrol noktaları sırayla aktifleşir; düşersen son kontrol noktasından devam edersin. Tüm hedefleri vurup bitişe ulaş.</p>}
            </div>
          </Panel>
          <Panel title="Çevrimdışı">
            <p className="small dim" style={{ margin: 0 }}>Bu maç tarayıcında/uygulamanda yerel olarak çalışır (sunucuyla aynı simülasyon kodu). İlerleme ve MMR kaydedilmez; maç kaydı yerel tekrar izleme için tutulur.</p>
          </Panel>
        </>
      }
      actions={
        <>
          <Button variant="primary" big icon="play" onClick={start}>Kilitle ve başla</Button>
          <Button icon="back" onClick={back}>Geri</Button>
        </>
      }
    />
  );
}

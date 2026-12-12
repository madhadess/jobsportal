import { lazy, Suspense, useEffect } from 'react';
import { TEAM_SIZE_LABEL } from '@yt/shared';
import '../styles/ui.css';
import { useApp, boot, navigate, cancelQueue, setState, getState, joinRoom, toast, errText, type Screen } from './store';
import { hub, ensureAudio, audio, uiSound } from './services';
import { Button, Toasts, Coins, Portrait, Spinner, mmss, useNow } from './components';
import { Icon, LogoMark, type UiIconName } from './icons';
import { LoginScreen } from './screens/Login';
import { HomeScreen } from './screens/Home';
import { PlayScreen } from './screens/Play';

const MatchScreen = lazy(() => import('./screens/Match').then((m) => ({ default: m.MatchScreen })));
const LocalSelectScreen = lazy(() => import('./screens/LocalSelect').then((m) => ({ default: m.LocalSelectScreen })));
const CollectionScreen = lazy(() => import('./screens/Collection').then((m) => ({ default: m.CollectionScreen })));
const ShopScreen = lazy(() => import('./screens/Shop').then((m) => ({ default: m.ShopScreen })));
const PassScreen = lazy(() => import('./screens/Pass').then((m) => ({ default: m.PassScreen })));
const ProfileScreen = lazy(() => import('./screens/Profile').then((m) => ({ default: m.ProfileScreen })));
const LeaderboardScreen = lazy(() => import('./screens/Leaderboard').then((m) => ({ default: m.LeaderboardScreen })));
const SettingsScreen = lazy(() => import('./screens/Settings').then((m) => ({ default: m.SettingsScreen })));
const SocialScreen = lazy(() => import('./screens/Social').then((m) => ({ default: m.SocialScreen })));
const TournamentsScreen = lazy(() => import('./screens/Tournaments').then((m) => ({ default: m.TournamentsScreen })));
const ReplayScreen = lazy(() => import('./screens/Replay').then((m) => ({ default: m.ReplayScreen })));

const NAV: { id: Screen['id']; label: string; icon: UiIconName; online?: boolean }[] = [
  { id: 'home', label: 'Ana Sayfa', icon: 'home' },
  { id: 'play', label: 'Oyna', icon: 'play' },
  { id: 'collection', label: 'Karakterler', icon: 'swords' },
  { id: 'shop', label: 'Mağaza', icon: 'shop', online: true },
  { id: 'pass', label: 'Sezon Bileti', icon: 'pass', online: true },
  { id: 'leaderboard', label: 'Sıralama', icon: 'trophy', online: true },
  { id: 'tournaments', label: 'Turnuvalar', icon: 'flag', online: true },
];

function TopBar() {
  const screen = useApp((s) => s.screen);
  const user = useApp((s) => s.user);
  const offline = useApp((s) => s.offline);
  const online = useApp((s) => s.online);
  const hubConnected = useApp((s) => s.hubConnected);
  const friends = useApp((s) => s.friends);
  const pending = friends?.incoming.length ?? 0;
  return (
    <header className="topbar">
      <LogoMark size={44} />
      <nav className="nav">
        {NAV.filter((n) => !(n.online && offline)).map((n) => (
          <button key={n.id} className={screen.id === n.id ? 'on' : ''} onMouseEnter={() => uiSound('ui_hover')} onClick={() => { uiSound('ui_click'); navigate({ id: n.id } as Screen); }}>
            <Icon name={n.icon} size={16} /><span>{n.label}</span>
          </button>
        ))}
      </nav>
      <div className="spacer" />
      {offline ? <span className="online-dot off">Çevrimdışı mod</span> : <span className={`online-dot${hubConnected ? '' : ' off'}`}>{hubConnected ? `${online.toLocaleString('tr-TR')} çevrimiçi` : 'Bağlanıyor…'}</span>}
      {user && !user.guest && <Coins value={user.coins} />}
      {user && <Button variant="plain" icon="friends" onClick={() => navigate({ id: 'social' })} aria-label="Arkadaşlar">{pending ? String(pending) : undefined}</Button>}
      <Button variant="plain" icon="settings" onClick={() => navigate({ id: 'settings' })} aria-label="Ayarlar" />
      {user ? (
        <div className="userchip" onClick={() => { uiSound('ui_click'); navigate({ id: 'profile' }); }}>
          <Portrait id={user.favoriteChar ?? 'rai'} />
          <div><b>{user.username}</b><small>{user.guest ? 'Misafir' : `Seviye ${user.level}`}{user.title ? ` · ${user.title}` : ''}</small></div>
        </div>
      ) : (
        <Button variant="ghost" icon="profile" onClick={() => navigate({ id: 'login' })}>Giriş yap</Button>
      )}
    </header>
  );
}

function QueueBar() {
  const q = useApp((s) => s.queue);
  const found = useApp((s) => s.matchFound);
  const now = useNow(500);
  if (q.state === 'idle' && !found) return null;
  if (found || q.state === 'found') {
    return <div className="queue-bar found"><Icon name="check" color="var(--ok)" /><b>Maç bulundu!</b><span className="t">{found ? found.arenaId.replace('_', ' ').toUpperCase() : ''}</span><Spinner size={20} /></div>;
  }
  const el = q.since ? (now - q.since) / 1000 : 0;
  const modeName = q.mode === 'ranked' ? 'Dereceli' : q.mode === 'ffa' ? 'Herkes Tek' : 'Derecesiz';
  return (
    <div className="queue-bar">
      <Spinner size={20} />
      <div><b>{modeName} · {q.teamSize ? TEAM_SIZE_LABEL[q.teamSize].split(' ')[0] : ''}</b><div className="small dim">{q.playersInQueue ? `${q.playersInQueue} oyuncu sırada` : 'Rakip aranıyor'}{q.estimateSec ? ` · tahmini ${mmss(q.estimateSec)}` : ''}</div></div>
      <span className="t">{mmss(el)}</span>
      <Button variant="danger" icon="close" onClick={cancelQueue} sound="ui_back">İptal</Button>
    </div>
  );
}

function Invites() {
  const invites = useApp((s) => s.invites);
  if (!invites.length) return null;
  const drop = (i: (typeof invites)[number]) => setState((s) => ({ invites: s.invites.filter((x) => x !== i) }));
  return (
    <div className="invite-stack">
      {invites.map((i) => (
        <div key={`${i.kind}${i.from.userId}${i.expiresAt}`} className="invite">
          <Icon name={i.kind === 'party' ? 'friends' : 'swords'} color="var(--accent2)" />
          <div><b>{i.from.name}</b><div className="small dim">{i.kind === 'party' ? 'seni partisine davet ediyor' : `seni odasına davet ediyor${i.code ? ` (${i.code})` : ''}`}</div></div>
          <Button variant="primary" onClick={async () => {
            drop(i);
            if (i.kind === 'party' && i.partyId) hub.partyAccept(i.partyId);
            else if (i.roomId) { try { await joinRoom(i.roomId); } catch (e) { toast(errText(e), 'error'); } }
          }}>Kabul</Button>
          <Button variant="plain" icon="close" onClick={() => { drop(i); if (i.kind === 'party' && i.partyId) hub.partyDecline(i.partyId); }} aria-label="Reddet" />
        </div>
      ))}
    </div>
  );
}

function ScreenRouter({ screen }: { screen: Screen }) {
  switch (screen.id) {
    case 'login': return <LoginScreen />;
    case 'home': return <HomeScreen />;
    case 'play': return <PlayScreen />;
    case 'local-select': return <LocalSelectScreen cfg={screen.opts} />;
    case 'collection': return <CollectionScreen initial={screen.char} />;
    case 'shop': return <ShopScreen />;
    case 'pass': return <PassScreen />;
    case 'profile': return <ProfileScreen userId={screen.userId} />;
    case 'leaderboard': return <LeaderboardScreen />;
    case 'settings': return <SettingsScreen />;
    case 'social': return <SocialScreen />;
    case 'tournaments': return <TournamentsScreen />;
    case 'replay': return <ReplayScreen matchId={screen.matchId} />;
    case 'match': return null;
  }
}

/** Menü müziği: maç dışında menü/lobi parçası çalar. */
function useMenuMusic(screenId: string, inMatch: boolean) {
  useEffect(() => {
    if (inMatch || !audio.ctx) return;
    void audio.playMusic(screenId === 'login' ? 'menu' : screenId === 'play' || screenId === 'local-select' ? 'lobby' : 'menu', 1.8);
  }, [screenId, inMatch]);
}

export function App() {
  const bootState = useApp((s) => s.boot);
  const screen = useApp((s) => s.screen);
  const match = useApp((s) => s.match);
  useEffect(() => { void boot(); }, []);
  useEffect(() => {
    const first = () => { ensureAudio(); setTimeout(() => void audio.playMusic(getStateScreen() === 'play' ? 'lobby' : 'menu', 2), 300); };
    window.addEventListener('pointerdown', first, { once: true });
    window.addEventListener('keydown', first, { once: true });
    return () => { window.removeEventListener('pointerdown', first); window.removeEventListener('keydown', first); };
  }, []);
  useMenuMusic(screen.id, !!match);

  if (bootState === 'loading') return <div className="boot"><div style={{ display: 'grid', placeItems: 'center', gap: 18 }}><LogoMark size={110} /><Spinner /></div></div>;
  const showShell = screen.id !== 'login' && screen.id !== 'match' && screen.id !== 'local-select';
  return (
    <div className="app">
      <div className="app-bg" />
      {showShell && <TopBar />}
      <main className="app-main">
        <Suspense fallback={<div className="loadstate"><Spinner /></div>}>
          <ScreenRouter key={screen.id + ('userId' in screen ? String(screen.userId) : '')} screen={screen} />
          {match && <MatchScreen key={match.type === 'room' ? match.room.roomId : match.type === 'replay' ? `replay${match.nonce}` : `local${match.opts.seed ?? ''}${match.opts.arenaId}`} launch={match} />}
        </Suspense>
      </main>
      {screen.id !== 'match' && <QueueBar />}
      {screen.id !== 'match' && <Invites />}
      <Toasts />
    </div>
  );
}

function getStateScreen(): string { return getState().screen.id; }

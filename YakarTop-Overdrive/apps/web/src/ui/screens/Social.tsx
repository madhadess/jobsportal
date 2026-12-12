import { useEffect, useState } from 'react';
import { useApp, navigate, toast, errText, refreshFriends, joinRoom, type FriendEntry } from '../store';
import { api, hub } from '../services';
import { Button, Panel, Portrait, ScreenHeader, Tabs, Empty, Modal } from '../components';
import { ReportModal } from './Profile';

const PRESENCE: Record<string, [string, string]> = {
  online: ['Çevrimiçi', 'var(--ok)'], queue: ['Sırada', 'var(--accent)'], in_lobby: ['Lobide', 'var(--accent)'],
  in_match: ['Maçta', 'var(--gold)'], offline: ['Çevrimdışı', 'var(--dim)'],
};

export function SocialScreen() {
  const me = useApp((s) => s.user);
  const fr = useApp((s) => s.friends);
  const party = useApp((s) => s.party);
  const [tab, setTab] = useState<'friends' | 'requests' | 'add' | 'blocked'>('friends');
  useEffect(() => { void refreshFriends(); const t = setInterval(() => void refreshFriends(), 15000); return () => clearInterval(t); }, []);
  const guest = !me || me.guest;
  const sorted = [...(fr?.friends ?? [])].sort((a, b) => Number(b.presence.status !== 'offline') - Number(a.presence.status !== 'offline') || a.username.localeCompare(b.username, 'tr'));

  return (
    <div className="screen">
      <ScreenHeader title="Arkadaşlar" sub={party ? `Grup: ${party.members.length}/5 oyuncu` : undefined} />
      {guest ? <Panel><Empty>Arkadaş eklemek için kayıtlı bir hesap gerekir. Ana sayfadan misafir hesabını kalıcı hesaba dönüştürebilirsin.</Empty></Panel> : (
        <>
          <Tabs value={tab} onChange={setTab} tabs={[
            { id: 'friends', label: 'Arkadaşlar', icon: 'friends' },
            { id: 'requests', label: 'İstekler', badge: fr?.incoming.length },
            { id: 'add', label: 'Oyuncu ara', icon: 'plus' },
            { id: 'blocked', label: 'Engellenenler' },
          ]} />
          <div style={{ marginTop: 14 }}>
            {tab === 'friends' && (
              <Panel>{sorted.length ? sorted.map((f) => <FriendRow key={f.userId} f={f} inParty={!!party?.members.some((m) => m.userId === f.userId)} canInvite={!party || party.leader === me!.id} />) : <Empty>Henüz arkadaşın yok. "Oyuncu ara" sekmesinden ekleyebilirsin.</Empty>}</Panel>
            )}
            {tab === 'requests' && (
              <div className="grid2">
                <Panel title="Gelen istekler">
                  {fr?.incoming.length ? fr.incoming.map((f) => (
                    <div className="friend" key={f.userId}>
                      <Portrait id={f.favoriteChar ?? 'rai'} size={40} />
                      <div className="grow"><b>{f.username}</b><div className="small dim">Sv.{f.level}</div></div>
                      <Button variant="primary" icon="check" onClick={() => respond(f.userId, true)}>Kabul</Button>
                      <Button icon="close" onClick={() => respond(f.userId, false)}>Reddet</Button>
                    </div>
                  )) : <Empty>Bekleyen istek yok.</Empty>}
                </Panel>
                <Panel title="Gönderilen istekler">
                  {fr?.outgoing.length ? fr.outgoing.map((f) => (
                    <div className="friend" key={f.userId}>
                      <Portrait id={f.favoriteChar ?? 'rai'} size={40} />
                      <div className="grow"><b>{f.username}</b><div className="small dim">yanıt bekleniyor</div></div>
                      <Button onClick={() => remove(f.userId)}>Geri çek</Button>
                    </div>
                  )) : <Empty>Gönderilmiş istek yok.</Empty>}
                </Panel>
              </div>
            )}
            {tab === 'add' && <SearchPlayers />}
            {tab === 'blocked' && (
              <Panel>{fr?.blocked.length ? fr.blocked.map((f) => (
                <div className="friend" key={f.userId}>
                  <div className="grow"><b>{f.username}</b></div>
                  <Button onClick={async () => { try { await api.del(`/block/${f.userId}`); toast('Engel kaldırıldı', 'ok'); void refreshFriends(); } catch (e) { toast(errText(e), 'error'); } }}>Engeli kaldır</Button>
                </div>
              )) : <Empty>Engellenen oyuncu yok.</Empty>}</Panel>
            )}
          </div>
        </>
      )}
    </div>
  );
}

async function respond(userId: number, accept: boolean) {
  try { await api.post('/friends/respond', { userId, accept }); toast(accept ? 'Arkadaş eklendi' : 'İstek reddedildi', accept ? 'ok' : 'info'); void refreshFriends(); } catch (e) { toast(errText(e), 'error'); }
}
async function remove(userId: number) {
  try { await api.del(`/friends/${userId}`); void refreshFriends(); } catch (e) { toast(errText(e), 'error'); }
}

function FriendRow({ f, inParty, canInvite }: { f: FriendEntry; inParty: boolean; canInvite: boolean }) {
  const [menu, setMenu] = useState<null | 'remove' | 'report'>(null);
  const [label, color] = PRESENCE[f.presence.status] ?? PRESENCE.offline!;
  const online = f.presence.status !== 'offline';
  const roomId = (f.presence as { roomId?: string }).roomId;
  return (
    <div className="friend">
      <Portrait id={f.favoriteChar ?? 'rai'} size={44} />
      <div className="grow">
        <b>{f.username}</b> <span className="small dim">Sv.{f.level}{f.title ? ` · ${f.title}` : ''}</span>
        <div className="small" style={{ color }}><span className="dot" style={{ background: color }} /> {label}</div>
      </div>
      {online && !inParty && canInvite && f.presence.status !== 'in_match' && <Button variant="primary" icon="plus" onClick={() => { hub.partyInvite(f.userId); toast(`${f.username} gruba davet edildi`, 'ok'); }}>Gruba davet</Button>}
      {inParty && <span className="tag">Grupta</span>}
      {f.presence.status === 'in_match' && roomId && <Button icon="eye" onClick={() => void joinRoom(roomId, true)}>İzle</Button>}
      <Button variant="plain" icon="profile" aria-label="Profil" onClick={() => navigate({ id: 'profile', userId: f.userId })} />
      <Button variant="plain" icon="close" aria-label="Arkadaşlıktan çıkar" onClick={() => setMenu('remove')} />
      {menu === 'remove' && (
        <Modal title={`${f.username}`} onClose={() => setMenu(null)} actions={<>
          <Button onClick={() => setMenu(null)}>Vazgeç</Button>
          <Button variant="danger" onClick={() => setMenu('report')}>Bildir</Button>
          <Button variant="danger" onClick={async () => { try { await api.post(`/block/${f.userId}`); toast('Oyuncu engellendi', 'ok'); setMenu(null); void refreshFriends(); } catch (e) { toast(errText(e), 'error'); } }}>Engelle</Button>
          <Button variant="primary" onClick={() => { void remove(f.userId); setMenu(null); }}>Arkadaşlıktan çıkar</Button>
        </>}>
          <p>Bu oyuncuyu arkadaş listenden çıkarabilir, engelleyebilir ya da kötü davranış için bildirebilirsin. Engellenen oyuncular sana mesaj ve davet gönderemez.</p>
        </Modal>
      )}
      {menu === 'report' && <ReportModal targetId={f.userId} name={f.username} onClose={() => setMenu(null)} />}
    </div>
  );
}

function SearchPlayers() {
  const me = useApp((s) => s.user);
  const fr = useApp((s) => s.friends);
  const [q, setQ] = useState('');
  const [res, setRes] = useState<{ id: number; username: string; level: number; title: string | null }[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return; }
    const t = setTimeout(async () => {
      setBusy(true);
      try { setRes(await api.get(`/search/players?q=${encodeURIComponent(q.trim())}`)); } catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const known = new Set([...(fr?.friends ?? []), ...(fr?.outgoing ?? [])].map((f) => f.userId));
  return (
    <Panel>
      <input className="input" autoFocus placeholder="Kullanıcı adı yaz (en az 2 harf)" maxLength={16} value={q} onChange={(e) => setQ(e.target.value)} />
      <div style={{ marginTop: 10 }}>
        {busy && <div className="dim small">Aranıyor…</div>}
        {res && !res.length && <Empty>Oyuncu bulunamadı.</Empty>}
        {res?.filter((r) => r.id !== me?.id).map((r) => (
          <div className="friend" key={r.id}>
            <div className="grow"><b>{r.username}</b> <span className="small dim">Sv.{r.level}{r.title ? ` · ${r.title}` : ''}</span></div>
            <Button variant="plain" icon="profile" aria-label="Profil" onClick={() => navigate({ id: 'profile', userId: r.id })} />
            {known.has(r.id) ? <span className="tag">Eklendi</span> : (
              <Button variant="primary" icon="plus" onClick={async () => {
                try { const o = await api.post<{ autoAccepted?: boolean }>('/friends/request', { username: r.username }); toast(o.autoAccepted ? 'Artık arkadaşsınız' : 'İstek gönderildi', 'ok'); void refreshFriends(); } catch (e) { toast(errText(e), 'error'); }
              }}>Ekle</Button>
            )}
          </div>
        ))}
      </div>
    </Panel>
  );
}

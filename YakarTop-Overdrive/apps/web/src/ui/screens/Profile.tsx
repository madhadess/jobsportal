import { useState } from 'react';
import { ARENA_MAP, getCharacter, type PlayerMatchStats } from '@yt/shared';
import type { PublicUserDto } from '@yt/network';
import { useApp, navigate, toast, errText, refreshUser } from '../store';
import { api } from '../services';
import { Button, Panel, Portrait, ScreenHeader, useLoad, LoadState, RankBadge, Empty, Modal, mmss, Bar } from '../components';

interface RankInfo { mmr: number; peak: number; games: number; wins: number; losses: number; placement: boolean }
interface MatchRow { id: string; kind: string; team_size: number; arena_id: string; ended_at: string; duration_sec: number; score: number[]; team: number; character_id: string; won: number; mvp: number; stats: Partial<PlayerMatchStats>; mmr_before: number | null; mmr_after: number | null; has_replay?: number }
interface ProfileDto {
  user: PublicUserDto; ranks: Record<string, RankInfo>;
  stats: Record<string, number> | null;
  characters: { character_id: string; games: number; wins: number; eliminations: number; damage_dealt: number }[];
  recent: MatchRow[];
}
const KIND: Record<string, string> = { ranked: 'Dereceli', unranked: 'Derecesiz', custom: 'Özel', bots: 'Bot', training: 'Antrenman', ffa: 'Herkes Tek', tournament: 'Turnuva', parkour: 'Parkur' };

export function ProfileScreen({ userId }: { userId?: number }) {
  const me = useApp((s) => s.user);
  const offline = useApp((s) => s.offline);
  const id = userId ?? me?.id;
  const prof = useLoad(() => (id ? api.get<ProfileDto>(`/profile/${id}`) : Promise.reject(new Error(offline ? 'Çevrimdışı modda profil yok' : 'Giriş yapmalısın'))), [id]);
  const [edit, setEdit] = useState(false);
  const p = prof.data;
  const mine = !!me && p?.user.id === me.id;
  const st = p?.stats;

  return (
    <div className="screen">
      <ScreenHeader title={mine ? 'Profilim' : 'Oyuncu profili'} right={mine && <Button icon="settings" onClick={() => setEdit(true)}>Profili düzenle</Button>} />
      <LoadState loading={prof.loading} error={prof.error} onRetry={prof.reload}>
        {p && (
          <div className="col" style={{ gap: 16 }}>
            <div className="panel profile-head">
              <Portrait id={p.user.favoriteChar ?? 'rai'} />
              <div style={{ flex: 1 }}>
                <h2>{p.user.username}</h2>
                <div className="dim">{p.user.title ?? (p.user.guest ? 'Misafir oyuncu' : 'Overdrive Ligi oyuncusu')} · katılım {new Date(p.user.createdAt).toLocaleDateString('tr-TR')}</div>
                <div className="row" style={{ marginTop: 10, maxWidth: 380 }}><b style={{ fontFamily: 'var(--display)' }}>Sv. {p.user.level}</b><div style={{ flex: 1 }}><Bar value={p.user.xp} max={Math.max(1, p.user.xpToNext)} thin /></div></div>
              </div>
              {!mine && me && !me.guest && !p.user.guest && <SocialActions targetId={p.user.id} name={p.user.username} />}
            </div>

            <Panel title="Dereceler (bu sezon)">
              <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(5, 1fr)' }}>
                {Object.entries(p.ranks).map(([mode, r]) => (
                  <div className="stat" key={mode}>
                    <span>{mode}</span>
                    <div style={{ margin: '6px 0' }}><RankBadge mmr={r.mmr} placement={r.placement} size={30} /></div>
                    <span>{r.placement ? `${r.games}/10 yerleştirme` : `${r.mmr} MMR · zirve ${r.peak}`}</span><br />
                    <span>{r.wins}G / {r.losses}M</span>
                  </div>
                ))}
              </div>
            </Panel>

            {st && (
              <Panel title="Kariyer">
                <div className="stats-grid">
                  {[['Maç', st.games], ['Galibiyet', st.wins], ['Kazanma oranı', st.games ? `%${Math.round((st.wins! / st.games) * 100)}` : '—'], ['MVP', st.mvps],
                    ['Eleme', st.eliminations], ['Asist', st.assists], ['Ölüm', st.deaths], ['E/Ö', st.deaths ? (st.eliminations! / st.deaths).toFixed(2) : st.eliminations],
                    ['Atış', st.throws], ['İsabet oranı', st.throws ? `%${Math.round((st.hits! / st.throws) * 100)}` : '—'], ['Yakalama', st.catches], ['Mükemmel yakalama', st.perfect_catches],
                    ['Verilen hasar', st.damage_dealt], ['Kaçış', st.dodges], ['Ulti', st.ults_used], ['Oyun süresi', `${Math.round((st.play_time_sec ?? 0) / 3600)} sa`],
                  ].map(([l, v]) => <div className="stat" key={String(l)}><b>{typeof v === 'number' ? v.toLocaleString('tr-TR') : v ?? 0}</b><span>{l}</span></div>)}
                </div>
                {st.parkour_best_ms ? <p className="small dim">En iyi parkur süresi: {mmss(st.parkour_best_ms / 1000)}.{String(st.parkour_best_ms % 1000).padStart(3, '0')}</p> : null}
              </Panel>
            )}

            <div className="grid2">
              <Panel title="Karakterler">
                {p.characters.length ? (
                  <table className="table"><thead><tr><th>Karakter</th><th>Maç</th><th>Galibiyet</th><th>Eleme</th></tr></thead>
                    <tbody>{p.characters.slice(0, 12).map((c) => <tr key={c.character_id}><td><span className="row" style={{ gap: 8 }}><Portrait id={c.character_id} size={28} />{getCharacter(c.character_id).name}</span></td><td>{c.games}</td><td>{c.games ? `%${Math.round((c.wins / c.games) * 100)}` : '—'}</td><td>{c.eliminations}</td></tr>)}</tbody>
                  </table>
                ) : <Empty>Henüz maç oynanmadı.</Empty>}
              </Panel>
              <Panel title="Son maçlar">
                {p.recent.length ? (
                  <table className="table"><thead><tr><th>Sonuç</th><th>Mod</th><th>Arena</th><th>Karakter</th><th>E/A/Ö</th><th /></tr></thead>
                    <tbody>{p.recent.map((m) => (
                      <tr key={m.id}>
                        <td className={m.won ? 'win' : 'loss'}>{m.won ? 'G' : 'M'}{m.mvp ? ' ★' : ''}{m.mmr_after != null && m.mmr_before != null ? <span className="small dim"> {m.mmr_after - m.mmr_before >= 0 ? '+' : ''}{m.mmr_after - m.mmr_before}</span> : null}</td>
                        <td>{KIND[m.kind] ?? m.kind} {m.team_size}v{m.team_size}</td>
                        <td className="small">{ARENA_MAP[m.arena_id]?.name ?? m.arena_id}</td>
                        <td><Portrait id={m.character_id} size={26} /></td>
                        <td className="small">{m.stats.eliminations ?? 0}/{m.stats.assists ?? 0}/{m.stats.deaths ?? 0}</td>
                        <td><Button variant="plain" icon="replay" onClick={() => navigate({ id: 'replay', matchId: m.id })} aria-label="Tekrar izle" /></td>
                      </tr>
                    ))}</tbody>
                  </table>
                ) : <Empty>Henüz maç yok.</Empty>}
              </Panel>
            </div>
          </div>
        )}
      </LoadState>
      {edit && me && <EditProfile user={me} onClose={() => { setEdit(false); prof.reload(); }} />}
    </div>
  );
}

function SocialActions({ targetId, name }: { targetId: number; name: string }) {
  const [report, setReport] = useState(false);
  return (
    <div className="col">
      <Button icon="plus" onClick={async () => { try { await api.post('/friends/request', { username: name }); toast('Arkadaşlık isteği gönderildi', 'ok'); } catch (e) { toast(errText(e), 'error'); } }}>Arkadaş ekle</Button>
      <Button variant="danger" icon="flag" onClick={() => setReport(true)}>Bildir</Button>
      {report && <ReportModal targetId={targetId} name={name} onClose={() => setReport(false)} />}
    </div>
  );
}

export function ReportModal({ targetId, name, matchId, onClose }: { targetId: number; name: string; matchId?: string; onClose: () => void }) {
  const [reason, setReason] = useState('cheating');
  const [details, setDetails] = useState('');
  const REASONS: [string, string][] = [['cheating', 'Hile'], ['toxicity', 'Kötü davranış / hakaret'], ['afk', 'AFK / maçı bırakma'], ['griefing', 'Kasıtlı kötü oyun'], ['name', 'Uygunsuz isim'], ['other', 'Diğer']];
  return (
    <Modal title={`${name} oyuncusunu bildir`} onClose={onClose} actions={<><Button onClick={onClose}>Vazgeç</Button><Button variant="danger" onClick={async () => { try { await api.post('/reports', { targetId, reason, details: details || undefined, matchId }); toast('Bildirimin moderatörlere iletildi', 'ok'); onClose(); } catch (e) { toast(errText(e), 'error'); } }}>Gönder</Button></>}>
      <div className="col">
        <select className="input" value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <textarea className="input" rows={4} maxLength={1000} placeholder="Açıklama (isteğe bağlı)" value={details} onChange={(e) => setDetails(e.target.value)} />
      </div>
    </Modal>
  );
}

function EditProfile({ user, onClose }: { user: PublicUserDto; onClose: () => void }) {
  const [title, setTitle] = useState(user.title ?? '');
  return (
    <Modal title="Profili düzenle" onClose={onClose} actions={<><Button onClick={onClose}>Kapat</Button><Button variant="primary" onClick={async () => { try { await api.put('/me/profile', { title: title || null }); await refreshUser(); toast('Kaydedildi', 'ok'); onClose(); } catch (e) { toast(errText(e), 'error'); } }}>Kaydet</Button></>}>
      <div className="col">
        <label className="small dim">Unvan (profilinde ve lobide görünür)</label>
        <input className="input" maxLength={48} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="ör. Neo-Kyoto'nun Yıldırımı" />
        <p className="small dim" style={{ margin: 0 }}>Favori karakteri Karakterler ekranından seçebilirsin; şifre değişikliği Ayarlar → Hesap bölümündedir.</p>
      </div>
    </Modal>
  );
}

import { useState } from 'react';
import { ARENA_MAP } from '@yt/shared';
import { useApp, toast, errText, joinRoom } from '../store';
import { api } from '../services';
import { Button, Panel, ScreenHeader, useLoad, LoadState, Empty, Modal } from '../components';

type TStatus = 'draft' | 'registration' | 'running' | 'finished' | 'cancelled';
interface BracketMatch { key: string; a: number | null; b: number | null; winner: number | null; roomId?: string; code?: string; score?: number[]; status: 'waiting' | 'ready' | 'live' | 'done' }
interface TTeam { id: number; name: string; captain_id: number; members: number[]; seed: number | null }
interface TSummary { id: number; name: string; team_size: number; max_teams: number; status: TStatus; starts_at: string | null; created_at: string; arena_pool: string[] }
interface TFull extends TSummary { teams: TTeam[]; bracket: { rounds: BracketMatch[][] } | null }

const STATUS: Record<TStatus, [string, string]> = {
  draft: ['Taslak', 'var(--dim)'], registration: ['Kayıtlar açık', 'var(--ok)'], running: ['Devam ediyor', 'var(--gold)'],
  finished: ['Tamamlandı', 'var(--dim)'], cancelled: ['İptal edildi', 'var(--bad)'],
};

export function TournamentsScreen() {
  const list = useLoad(() => api.get<TSummary[]>('/tournaments'), []);
  const [sel, setSel] = useState<number | null>(null);
  return (
    <div className="screen">
      <ScreenHeader title="Turnuvalar" sub="Tek eleme braketi · takımlar MMR ortalamasına göre tohumlanır" />
      <div className="grid-side">
        <Panel title="Turnuva listesi">
          <LoadState loading={list.loading} error={list.error} onRetry={list.reload}>
            {list.data?.length ? list.data.map((t) => {
              const [label, color] = STATUS[t.status];
              return (
                <button key={t.id} className={`list-item ${sel === t.id ? 'active' : ''}`} onClick={() => setSel(t.id)}>
                  <b>{t.name}</b>
                  <span className="small dim">{t.team_size}v{t.team_size} · en fazla {t.max_teams} takım{t.starts_at ? ` · ${new Date(t.starts_at).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}</span>
                  <span className="small" style={{ color }}>{label}</span>
                </button>
              );
            }) : <Empty>Şu anda duyurulmuş turnuva yok. Turnuvalar yönetim panelinden oluşturulur.</Empty>}
          </LoadState>
        </Panel>
        {sel ? <TournamentDetail id={sel} key={sel} onChanged={list.reload} /> : <Panel><Empty>Ayrıntıları görmek için bir turnuva seç.</Empty></Panel>}
      </div>
    </div>
  );
}

function TournamentDetail({ id, onChanged }: { id: number; onChanged: () => void }) {
  const me = useApp((s) => s.user);
  const fr = useApp((s) => s.friends);
  const t = useLoad(() => api.get<TFull>(`/tournaments/${id}`), [id]);
  const [reg, setReg] = useState(false);
  const d = t.data;
  const teamName = (tid: number | null) => (tid == null ? '—' : d?.teams.find((x) => x.id === tid)?.name ?? `#${tid}`);
  const myTeam = d?.teams.find((x) => me && x.members.includes(me.id));
  return (
    <LoadState loading={t.loading} error={t.error} onRetry={t.reload}>
      {d && (
        <div className="col" style={{ gap: 14 }}>
          <Panel title={d.name} right={<span style={{ color: STATUS[d.status][1] }}>{STATUS[d.status][0]}</span>}>
            <div className="row wrap" style={{ gap: 18 }}>
              <div><span className="dim small">Format</span><br /><b>{d.team_size}v{d.team_size}, tek eleme</b></div>
              <div><span className="dim small">Takımlar</span><br /><b>{d.teams.length}/{d.max_teams}</b></div>
              <div><span className="dim small">Arena havuzu</span><br /><b>{d.arena_pool.map((a) => ARENA_MAP[a as keyof typeof ARENA_MAP]?.name ?? a).join(', ')}</b></div>
              {d.starts_at && <div><span className="dim small">Başlangıç</span><br /><b>{new Date(d.starts_at).toLocaleString('tr-TR')}</b></div>}
            </div>
            {d.status === 'registration' && (
              <div className="row" style={{ marginTop: 14 }}>
                {myTeam ? <span className="tag">Takımın kayıtlı: {myTeam.name}</span>
                  : !me || me.guest ? <span className="dim small">Kayıt için kayıtlı hesapla giriş yapmalısın.</span>
                  : <Button variant="primary" icon="plus" onClick={() => setReg(true)}>Takım kaydet</Button>}
              </div>
            )}
          </Panel>
          {d.bracket ? (
            <Panel title="Braket">
              <div className="bracket">
                {d.bracket.rounds.map((round, ri) => (
                  <div className="bracket-round" key={ri}>
                    <div className="small dim" style={{ textAlign: 'center' }}>{ri === d.bracket!.rounds.length - 1 ? 'Final' : ri === d.bracket!.rounds.length - 2 ? 'Yarı final' : `Tur ${ri + 1}`}</div>
                    {round.map((m) => {
                      const mine = myTeam && (m.a === myTeam.id || m.b === myTeam.id);
                      return (
                        <div className={`bracket-match ${m.status} ${mine ? 'mine' : ''}`} key={m.key}>
                          {[m.a, m.b].map((tid, i) => (
                            <div key={i} className={`bm-team ${m.winner != null && m.winner === tid ? 'win' : ''}`}>
                              <span>{tid == null ? (m.status === 'done' ? 'BAY' : 'bekleniyor') : teamName(tid)}</span><b>{m.score?.[i] ?? ''}</b>
                            </div>
                          ))}
                          {m.status === 'live' && m.roomId && (
                            <Button variant="plain" icon={mine ? 'play' : 'eye'} onClick={() => void joinRoom(m.roomId!, !mine)}>{mine ? 'Maça katıl' : 'İzle'}</Button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </Panel>
          ) : (
            <Panel title="Kayıtlı takımlar">
              {d.teams.length ? d.teams.map((x) => <div className="friend" key={x.id}><b className="grow">{x.name}</b><span className="small dim">{x.members.length} oyuncu</span></div>) : <Empty>Henüz takım kaydolmadı.</Empty>}
            </Panel>
          )}
          {reg && me && (
            <RegisterModal size={d.team_size} friends={(fr?.friends ?? []).map((f) => ({ id: f.userId, name: f.username }))}
              onClose={() => setReg(false)}
              onSubmit={async (name, members) => {
                try { await api.post(`/tournaments/${id}/register`, { name, members }); toast('Takımın kaydedildi', 'ok'); setReg(false); t.reload(); onChanged(); } catch (e) { toast(errText(e), 'error'); }
              }} />
          )}
        </div>
      )}
    </LoadState>
  );
}

function RegisterModal({ size, friends, onClose, onSubmit }: { size: number; friends: { id: number; name: string }[]; onClose: () => void; onSubmit: (name: string, members: number[]) => void }) {
  const [name, setName] = useState('');
  const [members, setMembers] = useState<number[]>([]);
  const need = size - 1;
  const ok = name.trim().length >= 2 && members.length === need;
  return (
    <Modal title="Takım kaydı" onClose={onClose} actions={<><Button onClick={onClose}>Vazgeç</Button><Button variant="primary" disabled={!ok} onClick={() => onSubmit(name.trim(), members)}>Kaydet</Button></>}>
      <div className="col">
        <input className="input" placeholder="Takım adı" maxLength={32} value={name} onChange={(e) => setName(e.target.value)} />
        {need > 0 ? (
          <>
            <div className="small dim">Takım arkadaşlarını seç ({members.length}/{need}) — yalnızca arkadaş listendeki kayıtlı oyuncular eklenebilir.</div>
            <div className="col" style={{ maxHeight: 260, overflow: 'auto' }}>
              {friends.length ? friends.map((f) => {
                const on = members.includes(f.id);
                return (
                  <label key={f.id} className="row check-row">
                    <input type="checkbox" checked={on} disabled={!on && members.length >= need} onChange={() => setMembers((m) => (on ? m.filter((x) => x !== f.id) : [...m, f.id]))} />
                    {f.name}
                  </label>
                );
              }) : <Empty>Arkadaş listen boş.</Empty>}
            </div>
          </>
        ) : <div className="small dim">1v1 turnuvası: takım yalnızca senden oluşur.</div>}
      </div>
    </Modal>
  );
}

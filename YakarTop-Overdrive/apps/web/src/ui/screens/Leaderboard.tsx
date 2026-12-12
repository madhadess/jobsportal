import { useState } from 'react';
import { useApp, navigate } from '../store';
import { api } from '../services';
import { Button, Panel, ScreenHeader, Segmented, useLoad, LoadState, RankBadge, Empty } from '../components';

interface LbEntry { position: number; userId: number; username: string; level: number; title: string | null; mmr: number; games: number; wins: number; losses: number; rank: string }
interface LbDto { season: { id: number; name: string; ends_at?: string }; teamSize: number; entries: LbEntry[] }
const PAGE = 50;

export function LeaderboardScreen() {
  const me = useApp((s) => s.user);
  const [size, setSize] = useState(3);
  const [page, setPage] = useState(0);
  const lb = useLoad(() => api.get<LbDto>(`/leaderboard/${size}?limit=${PAGE}&offset=${page * PAGE}`), [size, page]);
  return (
    <div className="screen">
      <ScreenHeader title="Sıralama" sub={lb.data ? `${lb.data.season.name} · en az 10 dereceli maç oynamış oyuncular` : undefined} />
      <div className="row" style={{ marginBottom: 14 }}>
        <Segmented options={[1, 2, 3, 4, 5].map((n) => ({ id: n, label: `${n}v${n}` }))} value={size} onChange={(v) => { setSize(v); setPage(0); }} />
        <div style={{ flex: 1 }} />
        <Button disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Önceki</Button>
        <span className="dim small">Sayfa {page + 1}</span>
        <Button disabled={(lb.data?.entries.length ?? 0) < PAGE} onClick={() => setPage((p) => p + 1)}>Sonraki</Button>
      </div>
      <Panel>
        <LoadState loading={lb.loading} error={lb.error} onRetry={lb.reload}>
          {lb.data && lb.data.entries.length ? (
            <table className="table">
              <thead><tr><th style={{ width: 60 }}>#</th><th>Oyuncu</th><th>Derece</th><th>MMR</th><th>Maç</th><th>Kazanma</th><th /></tr></thead>
              <tbody>
                {lb.data.entries.map((e) => (
                  <tr key={e.userId} className={me?.id === e.userId ? 'me' : undefined}>
                    <td><b style={{ fontFamily: 'var(--display)', color: e.position <= 3 ? 'var(--gold)' : undefined }}>{e.position}</b></td>
                    <td><b>{e.username}</b> <span className="small dim">Sv.{e.level}{e.title ? ` · ${e.title}` : ''}</span></td>
                    <td><RankBadge mmr={e.mmr} size={24} /></td>
                    <td>{e.mmr}</td><td>{e.games}</td>
                    <td>{e.games ? `%${Math.round((e.wins / e.games) * 100)}` : '—'}</td>
                    <td><Button variant="plain" icon="profile" aria-label="Profil" onClick={() => navigate({ id: 'profile', userId: e.userId })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty>Bu modda henüz sıralamaya giren oyuncu yok. Sıralamaya girmek için 10 yerleştirme maçını tamamla.</Empty>}
        </LoadState>
      </Panel>
    </div>
  );
}

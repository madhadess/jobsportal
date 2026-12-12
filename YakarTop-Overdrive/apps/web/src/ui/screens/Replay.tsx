import { useState } from 'react';
import { ARENA_MAP, getCharacter } from '@yt/shared';
import { decodeReplayBytes } from '@yt/network';
import { launchReplay, toast, errText } from '../store';
import { api } from '../services';
import { Button, Panel, Portrait, ScreenHeader, useLoad, LoadState, mmss, Spinner } from '../components';

interface MatchPlayer { idx: number; user_id: number | null; name: string; team: number; character_id: string; is_bot: number; stats: Record<string, number> | string; won: number; mvp: number; left_early: number }
interface MatchDto { id: string; kind: string; team_size: number; arena_id: string; status: string; started_at: string; ended_at: string; duration_sec: number; score: number[]; winner_team: number | null; replayAvailable: boolean; players: MatchPlayer[] }

const KIND: Record<string, string> = { ranked: 'Dereceli', unranked: 'Derecesiz', custom: 'Özel oda', bots: 'Botlara karşı', training: 'Antrenman', ffa: 'Herkes tek', tournament: 'Turnuva', parkour: 'Parkur' };

/** Maç ayrıntısı + sunucudaki replay dosyasını indirip oynatma. */
export function ReplayScreen({ matchId }: { matchId: string }) {
  const m = useLoad(() => api.get<MatchDto>(`/matches/${matchId}`), [matchId]);
  const [busy, setBusy] = useState<string | null>(null);
  const watch = async () => {
    setBusy('İndiriliyor…');
    try {
      const res = await fetch(`${api.baseUrl}/api/matches/${matchId}/replay`, { headers: api.accessToken ? { Authorization: `Bearer ${api.accessToken}` } : {} });
      if (!res.ok) throw new Error(res.status === 404 ? 'Bu maçın kaydı sunucuda bulunamadı' : `HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      setBusy('Çözülüyor…');
      const data = await decodeReplayBytes(buf);
      setBusy(null);
      launchReplay(data);
    } catch (e) { setBusy(null); toast(`Replay yüklenemedi: ${errText(e)}`, 'error'); }
  };
  const d = m.data;
  return (
    <div className="screen">
      <ScreenHeader title="Maç kaydı" sub={d ? `${KIND[d.kind] ?? d.kind} · ${d.team_size}v${d.team_size} · ${ARENA_MAP[d.arena_id as keyof typeof ARENA_MAP]?.name ?? d.arena_id}` : undefined} />
      <LoadState loading={m.loading} error={m.error} onRetry={m.reload}>
        {d && (
          <div className="col" style={{ gap: 16 }}>
            <Panel>
              <div className="row wrap" style={{ gap: 24 }}>
                <div><span className="dim small">Skor</span><br /><b style={{ font: '900 italic 30px var(--display)' }}>{d.kind === 'ffa' ? '—' : `${d.score[0] ?? 0} : ${d.score[1] ?? 0}`}</b></div>
                <div><span className="dim small">Süre</span><br /><b>{mmss(d.duration_sec)}</b></div>
                <div><span className="dim small">Tarih</span><br /><b>{d.ended_at ? new Date(d.ended_at).toLocaleString('tr-TR') : '—'}</b></div>
                <div className="grow" />
                {d.replayAvailable
                  ? <Button variant="primary" big icon="play" disabled={!!busy} onClick={() => void watch()}>{busy ? <><Spinner size={16} /> {busy}</> : 'Kaydı izle'}</Button>
                  : <span className="dim">Bu maç için kayıt tutulmadı (antrenman maçları ve süresi dolmuş kayıtlar saklanmaz).</span>}
              </div>
              <p className="small dim" style={{ marginBottom: 0 }}>Kayıt, sunucunun her 2 tick'te (30 Hz) aldığı gerçek simülasyon durumlarından oynatılır. Oynatırken Boşluk: duraklat · J/L: 5 sn sar · −/=: hız · ◀ ▶: kamera hedefi.</p>
            </Panel>
            <div className="grid2">
              {(d.kind === 'ffa' ? [d.players] : [0, 1].map((t) => d.players.filter((p) => p.team === t))).map((g, gi) => (
                <Panel key={gi} title={d.kind === 'ffa' ? 'Oyuncular' : gi === 0 ? `Mavi takım${d.winner_team === 0 ? ' — kazanan' : ''}` : `Kırmızı takım${d.winner_team === 1 ? ' — kazanan' : ''}`}>
                  <table className="table">
                    <thead><tr><th>Oyuncu</th><th>E</th><th>A</th><th>Ö</th><th>Hasar</th></tr></thead>
                    <tbody>{g.map((p) => {
                      const st = typeof p.stats === 'string' ? (JSON.parse(p.stats) as Record<string, number>) : p.stats;
                      return (
                        <tr key={p.idx}>
                          <td><span className="row" style={{ gap: 8 }}><Portrait id={p.character_id} size={28} /><span><b>{p.name}</b>{p.mvp ? <span style={{ color: 'var(--gold)' }}> ★</span> : null}<br /><span className="small dim">{getCharacter(p.character_id).name}{p.is_bot ? ' · bot' : ''}{p.left_early ? ' · ayrıldı' : ''}</span></span></span></td>
                          <td>{st.eliminations ?? 0}</td><td>{st.assists ?? 0}</td><td>{st.deaths ?? 0}</td><td>{Math.round(st.damage ?? 0)}</td>
                        </tr>
                      );
                    })}</tbody>
                  </table>
                </Panel>
              ))}
            </div>
          </div>
        )}
      </LoadState>
    </div>
  );
}

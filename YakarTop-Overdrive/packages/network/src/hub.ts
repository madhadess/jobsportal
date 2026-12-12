import { Client, type Room } from 'colyseus.js';
import { HubC, HubS, type QueueRequest, type QueueStatusMsg, type PartyMsg, type InviteMsg, type MatchFoundMsg } from '@yt/shared';
import { Emitter } from './emitter';
import type { ApiClient } from './api';

export type HubEvents = {
  state: (s: { motd: string; maintenance: { enabled: boolean; message: string }; region: unknown; regions: unknown[]; online: number; party: PartyMsg | null; queue: QueueStatusMsg; friends: unknown }) => void;
  queue: (q: QueueStatusMsg) => void;
  matchFound: (m: MatchFoundMsg) => void;
  party: (p: PartyMsg | null) => void;
  invite: (i: InviteMsg) => void;
  notify: (n: { kind: string; text: string }) => void;
  friends: (f: unknown) => void;
  error: (e: { text: string }) => void;
  tournament: (t: { tournamentId: number; name: string; key: string; roomId: string; opponent: string }) => void;
  connected: () => void;
  disconnected: (code: number) => void;
};

/** Kalıcı hub bağlantısı (çevrimiçi durum, parti, sıra, davetler). Kopmalarda otomatik yeniden bağlanır. */
export class HubClient {
  readonly events = new Emitter<HubEvents>();
  readonly colyseus: Client;
  room: Room | null = null;
  private stopped = false;
  private retry = 0;
  constructor(public serverUrl: string, private api: ApiClient) {
    this.colyseus = new Client(serverUrl.replace(/^http/, 'ws'));
  }

  async connect(): Promise<void> {
    this.stopped = false;
    this.colyseus.auth.token = this.api.accessToken ?? '';
    const room = await this.colyseus.joinOrCreate('hub', {});
    this.attach(room);
  }

  private attach(room: Room): void {
    this.room = room;
    this.retry = 0;
    room.onMessage(HubS.State, (m) => this.events.emit('state', m));
    room.onMessage(HubS.Queue, (m: QueueStatusMsg) => this.events.emit('queue', m));
    room.onMessage(HubS.MatchFound, (m: MatchFoundMsg) => this.events.emit('matchFound', m));
    room.onMessage(HubS.Party, (m: PartyMsg | null) => this.events.emit('party', m));
    room.onMessage(HubS.Invite, (m: InviteMsg) => this.events.emit('invite', m));
    room.onMessage(HubS.Notify, (m: { kind: string; text: string }) => this.events.emit('notify', m));
    room.onMessage(HubS.Friends, (m: unknown) => this.events.emit('friends', m));
    room.onMessage(HubS.Error, (m: { text: string }) => this.events.emit('error', m));
    room.onMessage('tournament_match', (m: Parameters<HubEvents['tournament']>[0]) => this.events.emit('tournament', m));
    room.onMessage('*', () => undefined);
    room.onLeave((code: number) => {
      this.room = null;
      this.events.emit('disconnected', code);
      if (!this.stopped && code !== 4001 && code !== 4004 && code !== 1000) void this.reconnectLoop(room.reconnectionToken);
    });
    this.events.emit('connected');
  }

  private async reconnectLoop(token: string): Promise<void> {
    while (!this.stopped && this.retry < 8) {
      await new Promise((r) => setTimeout(r, Math.min(8000, 500 * 2 ** this.retry++)));
      try { this.attach(await this.colyseus.reconnect(token)); return; } catch { /* yeniden dene */ }
      try { await this.api.refresh(); await this.connect(); return; } catch { /* */ }
    }
  }

  queue(req: QueueRequest): void { this.room?.send(HubC.Queue, req); }
  cancelQueue(): void { this.room?.send(HubC.CancelQueue, {}); }
  partyInvite(userId: number): void { this.room?.send(HubC.PartyInvite, { userId }); }
  partyAccept(partyId: string): void { this.room?.send(HubC.PartyAccept, { partyId }); }
  partyDecline(partyId: string): void { this.room?.send(HubC.PartyDecline, { partyId }); }
  partyLeave(): void { this.room?.send(HubC.PartyLeave, {}); }
  partyKick(userId: number): void { this.room?.send(HubC.PartyKick, { userId }); }
  roomInvite(userId: number, roomId: string, code?: string): void { this.room?.send(HubC.RoomInvite, { userId, roomId, code }); }

  /** "Maç bulundu" rezervasyonunu tüketerek maç odasına katıl. */
  async consume(reservation: unknown): Promise<Room> {
    return this.colyseus.consumeSeatReservation(reservation as Parameters<Client['consumeSeatReservation']>[0]);
  }
  async joinMatch(roomId: string, opts: Record<string, unknown> = {}): Promise<Room> {
    this.colyseus.auth.token = this.api.accessToken ?? '';
    return this.colyseus.joinById(roomId, opts);
  }

  async disconnect(): Promise<void> {
    this.stopped = true;
    try { await this.room?.leave(true); } catch { /* */ }
    this.room = null;
  }
}

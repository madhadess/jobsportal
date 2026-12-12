import type { Presence } from '@colyseus/core';

/**
 * Süreçler arası kullanıcı bildirim veri yolu. Colyseus Presence (yerel veya Redis) pub/sub kanalı kullanır,
 * böylece bildirim, kullanıcının hub bağlantısı hangi süreçteyse oraya ulaşır.
 */
let presence: Presence | null = null;
export const setBusPresence = (p: Presence): void => { presence = p; };
export const userChannel = (userId: number): string => `u:${userId}`;

export interface BusMessage { type: string; payload: unknown }
export function notifyUser(userId: number, type: string, payload: unknown): void {
  if (!presence) return;
  void presence.publish(userChannel(userId), { type, payload } satisfies BusMessage);
}
export function notifyAll(type: string, payload: unknown): void {
  if (!presence) return;
  void presence.publish('broadcast', { type, payload } satisfies BusMessage);
}
export function busPresence(): Presence | null { return presence; }

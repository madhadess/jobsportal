/**
 * Ağ koşulu benzetici TCP vekili: her yön için gecikme + dalgalanma ve TCP yeniden iletimini taklit eden
 * "kayıp" duraklamaları ekler. Bayt sırası korunur (TCP semantiği).
 */
import net from 'node:net';

export interface NetCondition { latencyMs: number; jitterMs: number; lossPct: number; rtoMs?: number }

export class LatencyProxy {
  private server: net.Server;
  private sockets = new Set<net.Socket>();
  port = 0;
  stats = { chunks: 0, stalls: 0, bytes: 0 };
  constructor(private targetPort: number, public cond: NetCondition) {
    this.server = net.createServer((client) => this.handle(client));
  }
  listen(): Promise<number> {
    return new Promise((res) => this.server.listen(0, '127.0.0.1', () => { this.port = (this.server.address() as net.AddressInfo).port; res(this.port); }));
  }
  private handle(client: net.Socket): void {
    const upstream = net.connect(this.targetPort, '127.0.0.1');
    client.setNoDelay(true); upstream.setNoDelay(true);
    this.sockets.add(client); this.sockets.add(upstream);
    this.pipe(client, upstream);
    this.pipe(upstream, client);
    const kill = () => { client.destroy(); upstream.destroy(); this.sockets.delete(client); this.sockets.delete(upstream); };
    client.on('close', kill); upstream.on('close', kill);
    client.on('error', kill); upstream.on('error', kill);
  }
  private pipe(from: net.Socket, to: net.Socket): void {
    let lastRelease = 0;
    from.on('data', (chunk) => {
      const c = this.cond;
      let delay = c.latencyMs + (c.jitterMs ? (Math.random() * 2 - 1) * c.jitterMs : 0);
      if (c.lossPct > 0 && Math.random() * 100 < c.lossPct) { delay += c.rtoMs ?? 220; this.stats.stalls++; }
      const now = Date.now();
      const release = Math.max(lastRelease, now + Math.max(0, delay));
      lastRelease = release;
      this.stats.chunks++; this.stats.bytes += chunk.length;
      setTimeout(() => { if (!to.destroyed) to.write(chunk); }, release - now);
    });
  }
  /** Tüm bağlantıları aniden kopar (kablo çekilmesi). */
  dropAll(): void { for (const s of this.sockets) s.destroy(); this.sockets.clear(); }
  close(): Promise<void> { this.dropAll(); return new Promise((r) => this.server.close(() => r())); }
}

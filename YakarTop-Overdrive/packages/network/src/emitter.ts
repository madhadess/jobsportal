/** Küçük, tip güvenli olay yayıcı. */
export class Emitter<E extends Record<string, (...a: any[]) => void>> {
  private h = new Map<keyof E, Set<E[keyof E]>>();
  on<K extends keyof E>(k: K, fn: E[K]): () => void {
    if (!this.h.has(k)) this.h.set(k, new Set());
    this.h.get(k)!.add(fn as E[keyof E]);
    return () => this.off(k, fn);
  }
  off<K extends keyof E>(k: K, fn: E[K]): void { this.h.get(k)?.delete(fn as E[keyof E]); }
  emit<K extends keyof E>(k: K, ...a: Parameters<E[K]>): void {
    const s = this.h.get(k);
    if (!s) return;
    for (const fn of [...s]) { try { (fn as (...x: unknown[]) => void)(...a); } catch (e) { console.error('[emitter]', String(k), e); } }
  }
  clear(): void { this.h.clear(); }
}

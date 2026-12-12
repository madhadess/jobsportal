import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

export interface AnimInfo { duration: number; loop: boolean; events: Record<string, number>; additive?: boolean }
export interface CharacterManifestEntry { id: string; verts: number; faces: number; height: number; bytes: number; anims: Record<string, AnimInfo> }
export interface CharacterManifest { characters: Record<string, CharacterManifestEntry>; generator?: string; blender?: string }

/** Üretilmiş karakter GLB'lerini yükler, önbelleğe alır ve oyuncu başına kopyalar. */
export class CharacterLibrary {
  private loader = new GLTFLoader();
  private cache = new Map<string, Promise<GLTF>>();
  manifest: CharacterManifest | null = null;

  constructor(readonly baseUrl = '/characters/') {}

  async loadManifest(): Promise<CharacterManifest> {
    if (this.manifest) return this.manifest;
    const r = await fetch(this.baseUrl + 'manifest.json');
    if (!r.ok) throw new Error(`Karakter manifesti yüklenemedi (${r.status})`);
    this.manifest = (await r.json()) as CharacterManifest;
    return this.manifest;
  }

  load(id: string, onProgress?: (p: number) => void): Promise<GLTF> {
    let p = this.cache.get(id);
    if (!p) {
      p = new Promise<GLTF>((res, rej) => {
        this.loader.load(this.baseUrl + id + '.glb', res, (e) => { if (e.total) onProgress?.(e.loaded / e.total); }, rej);
      });
      p.catch(() => this.cache.delete(id));
      this.cache.set(id, p);
    }
    return p;
  }

  async preload(ids: string[], onProgress?: (done: number, total: number) => void): Promise<void> {
    let done = 0;
    await Promise.all(ids.map(async (id) => { await this.load(id); onProgress?.(++done, ids.length); }));
  }

  /** Bağımsız iskelete sahip bir kopya (sahne + klipler). */
  async instantiate(id: string): Promise<{ root: THREE.Object3D; clips: THREE.AnimationClip[]; info: CharacterManifestEntry | null }> {
    const [gltf] = await Promise.all([this.load(id), this.loadManifest().catch(() => null)]);
    const root = cloneSkinned(gltf.scene);
    return { root, clips: gltf.animations, info: this.manifest?.characters[id] ?? null };
  }
}

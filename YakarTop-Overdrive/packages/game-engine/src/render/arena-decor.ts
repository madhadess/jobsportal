import * as THREE from 'three';
import { Rng, type ArenaDef, type ArenaLayout, type DecorItem } from '@yt/shared';
import { createToonMaterial, createHoloMaterial, createNeonMaterial, NOISE_GLSL, toonGlobals } from '@yt/shaders';
import { TEAM_COLORS } from './balls';

export interface DecorRuntime {
  update(t: number, dt: number, camPos: THREE.Vector3): void;
  setScore(score: number[], label: string): void;
  setCrowdExcitement(x: number): void;
}

/** Tuval tabanlı holografik içerik (özgün kurgusal markalar ve lig grafikleri). */
function holoCanvas(kind: 'billboard' | 'sign' | 'score', seed: number, accent: string, accent2: string, text?: string): { tex: THREE.CanvasTexture; canvas: HTMLCanvasElement; draw: (t: string[]) => void } | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = kind === 'sign' ? 512 : 1024; canvas.height = kind === 'sign' ? 256 : 384;
  const g = canvas.getContext('2d')!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const ADS = [
    ['OVERDRIVE LİGİ', 'SEZON 1 • 2189'], ['NEXA ENERJİ', 'ŞEHRİ AYDINLATIR'], ['KAZE KOLA', 'SERİN • HIZLI • NEON'],
    ['HOLO-RAMEN 24', 'GECE YARISI AÇIK'], ['SKYLINE AIR', 'HAVA TAKSİ • 3 DK'], ['YAKAR TOP', 'CANLI YAYIN'],
  ];
  const SIGNS = ['RAMEN', 'ARCADE', 'NEO-KYOTO', 'OTEL 99', 'HOLO BAR', 'KARAOKE', 'SEKTÖR 9'];
  const draw = (lines: string[]) => {
    g.clearRect(0, 0, canvas.width, canvas.height);
    const W = canvas.width, H = canvas.height;
    if (kind === 'billboard') {
      const grd = g.createLinearGradient(0, 0, W, H);
      grd.addColorStop(0, accent + 'cc'); grd.addColorStop(1, accent2 + '88');
      g.fillStyle = grd; g.fillRect(0, 0, W, H);
      g.strokeStyle = '#ffffff'; g.lineWidth = 6; g.strokeRect(10, 10, W - 20, H - 20);
      // soyut grafik: dönen halkalar
      for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(W * 0.82, H * 0.5, 30 + i * 22, i * 0.7, i * 0.7 + 3.5); g.strokeStyle = `rgba(255,255,255,${0.15 + i * 0.1})`; g.lineWidth = 6; g.stroke(); }
      g.fillStyle = '#ffffff'; g.font = 'bold 92px sans-serif'; g.textBaseline = 'middle';
      g.fillText(lines[0] ?? '', 50, H * 0.4);
      g.font = '600 46px sans-serif'; g.fillStyle = '#fff6'; g.fillText(lines[1] ?? '', 54, H * 0.72);
    } else if (kind === 'sign') {
      g.font = 'bold 120px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.shadowColor = accent; g.shadowBlur = 30; g.fillStyle = '#ffffff';
      g.fillText(lines[0] ?? '', W / 2, H / 2);
      g.lineWidth = 4; g.strokeStyle = accent; g.strokeText(lines[0] ?? '', W / 2, H / 2);
    } else {
      g.fillStyle = '#0a1028cc'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#38b6ff'; g.fillRect(0, 0, W * 0.5, 16);
      g.fillStyle = '#ff4d5e'; g.fillRect(W * 0.5, 0, W * 0.5, 16);
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = 'bold 190px sans-serif';
      g.fillStyle = '#7fd0ff'; g.fillText(lines[0] ?? '0', W * 0.25, H * 0.52);
      g.fillStyle = '#ff8090'; g.fillText(lines[1] ?? '0', W * 0.75, H * 0.52);
      g.fillStyle = '#ffffff'; g.font = 'bold 60px sans-serif'; g.fillText(lines[2] ?? 'VS', W * 0.5, H * 0.52);
      g.font = '600 40px sans-serif'; g.fillStyle = '#ffd23f'; g.fillText('OVERDRIVE STADIUM', W * 0.5, H * 0.88);
    }
    tex.needsUpdate = true;
  };
  const rng = new Rng(seed * 31 + 7);
  if (kind === 'billboard') draw(ADS[Math.floor(rng.next() * ADS.length)]!);
  else if (kind === 'sign') draw([text ?? SIGNS[Math.floor(rng.next() * SIGNS.length)]!]);
  else draw(['0', '0', 'VS']);
  return { tex, canvas, draw };
}

function displacedRock(seed: number, detail = 1): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const rng = new Rng(seed);
  const offs = Array.from({ length: 8 }, () => new THREE.Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize());
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    let k = 1;
    for (const o of offs) k += Math.max(0, v.dot(o)) * 0.12;
    v.multiplyScalar(k * (1 + (rng.next() - 0.5) * 0.08));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

/** Tribünlerdeki animasyonlu seyirci kalabalığı (instanced; tek çizim çağrısı). */
function crowdMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'crowd', fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uExcite: { value: 0.3 }, uLight: { value: new THREE.Vector3(0.2, 1, 0.3).normalize() } }]),
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      attribute vec3 aColor; attribute float aPhase;
      uniform float uTime, uExcite;
      varying vec3 vColor; varying vec3 vN;
      void main() {
        vColor = aColor;
        vec3 p = position;
        float jump = max( 0.0, sin( uTime * ( 5.0 + aPhase * 2.0 ) + aPhase * 30.0 ) );
        p.y += jump * jump * 0.35 * uExcite;
        // kollar (geometri y>0.55 ve |x|>0.2 bölgesi) tezahürat
        if ( position.y > 0.5 && abs( position.x ) > 0.17 ) p.y += uExcite * 0.25 * ( 0.5 + 0.5 * sin( uTime * 9.0 + aPhase * 20.0 ) );
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4( p, 1.0 );
        vN = normalize( mat3( modelMatrix ) * mat3( instanceMatrix ) * normal );
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform vec3 uLight;
      varying vec3 vColor; varying vec3 vN;
      void main() {
        float l = smoothstep( 0.0, 0.1, dot( normalize( vN ), uLight ) );
        vec3 col = vColor * mix( vec3( 0.45, 0.45, 0.65 ), vec3( 1.0 ), l );
        gl_FragColor = vec4( col, 1.0 );
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

function personGeometry(): THREE.BufferGeometry {
  const body = new THREE.CylinderGeometry(0.16, 0.2, 0.55, 6); body.translate(0, 0.28, 0);
  const head = new THREE.SphereGeometry(0.12, 6, 4); head.translate(0, 0.68, 0);
  const armL = new THREE.BoxGeometry(0.07, 0.3, 0.07); armL.translate(-0.23, 0.6, 0);
  const armR = new THREE.BoxGeometry(0.07, 0.3, 0.07); armR.translate(0.23, 0.6, 0);
  const parts = [body, head, armL, armR].map((g) => g.toNonIndexed());
  const pos: number[] = [], nor: number[] = [];
  for (const g of parts) { pos.push(...(g.getAttribute('position').array as Float32Array)); nor.push(...(g.getAttribute('normal').array as Float32Array)); }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return out;
}

function cloudSeaMaterial(c1: string, c2: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'cloudsea', transparent: true, depthWrite: false, fog: false,
    uniforms: { uTime: toonGlobals.uTime, uC1: { value: new THREE.Color(c1) }, uC2: { value: new THREE.Color(c2) } },
    vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uC1, uC2; varying vec3 vW;
      ${NOISE_GLSL}
      void main() {
        vec2 p = vW.xz * 0.018 + vec2( uTime * 0.006, uTime * 0.002 );
        float n = fbm2( p );
        float m = smoothstep( 0.38, 0.42, n );
        float lit = smoothstep( 0.0, 0.02, n - fbm2( p + vec2( 0.03, 0.03 ) ) + 0.01 );
        float far = 1.0 - smoothstep( 120.0, 380.0, length( vW.xz ) );
        vec3 col = mix( uC2, uC1, lit );
        gl_FragColor = vec4( col, m * 0.95 * far + ( 1.0 - m ) * 0.25 * far );
        #include <colorspace_fragment>
      }`,
  });
}

export function buildDecor(parent: THREE.Group, layout: ArenaLayout, def: ArenaDef, o: { detail: number; outlines: boolean }): DecorRuntime {
  const T = def.theme;
  const g = new THREE.Group(); g.name = 'decor';
  parent.add(g);
  const updaters: ((t: number, dt: number, cam: THREE.Vector3) => void)[] = [];
  let scoreDraw: ((t: string[]) => void) | null = null;
  let crowdMat: THREE.ShaderMaterial | null = null;
  const byKind = new Map<string, DecorItem[]>();
  for (const d of layout.decor) { if (!byKind.has(d.kind)) byKind.set(d.kind, []); byKind.get(d.kind)!.push(d); }
  const detail = o.detail;

  for (const [kind, items] of byKind) {
    switch (kind) {
      case 'skyscraper': {
        const mat = createToonMaterial({ color: '#141628', kind: 'env', surface: { type: 9, color2: '#1d2040', lineColor: '#ffd9a0', scale: 0.55, lineGlow: 1.6 } });
        const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, items.length);
        const m = new THREE.Matrix4(), q = new THREE.Quaternion();
        items.forEach((d, i) => {
          q.setFromEuler(new THREE.Euler(0, d.rotY, 0));
          m.compose(new THREE.Vector3(d.pos.x, d.pos.y + d.scale.y / 2, d.pos.z), q, new THREE.Vector3(d.scale.x, d.scale.y, d.scale.z));
          inst.setMatrixAt(i, m);
        });
        g.add(inst);
        // çatı ikaz ışıkları
        const lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.6, 6, 4), createNeonMaterial('#ff3040', 4), items.length);
        items.forEach((d, i) => { m.makeTranslation(d.pos.x, d.pos.y + d.scale.y + 0.6, d.pos.z); lamps.setMatrixAt(i, m); });
        g.add(lamps);
        updaters.push((t) => { (lamps.material as THREE.MeshBasicMaterial).color.setRGB(1, 0.19, 0.25).multiplyScalar(Math.sin(t * 3) > 0 ? 4 : 0.6); });
        break;
      }
      case 'holo_billboard': case 'neon_sign': case 'holo_scoreboard': {
        for (const d of items) {
          const k = kind === 'holo_billboard' ? 'billboard' : kind === 'neon_sign' ? 'sign' : 'score';
          const hc = holoCanvas(k, d.seed, T.accent, T.accent2);
          const mat = createHoloMaterial(hc?.tex ?? null, kind === 'neon_sign' ? T.accent : T.accent2, kind === 'neon_sign' ? 2.2 : 1.5);
          const mesh = new THREE.Mesh(new THREE.PlaneGeometry(d.scale.x * 2, d.scale.y * 2), mat);
          mesh.position.set(d.pos.x, d.pos.y, d.pos.z);
          mesh.rotation.y = d.rotY; // aynalanan dekorun açısı mirrorDecor'da zaten çevrilir
          mat.side = THREE.FrontSide; // arkadan ayna yazı görünmesin
          g.add(mesh);
          // arka panel: ekranın arkasından bakınca koyu bir yapı görünür, önden hologramı koyu zemin üstünde okutur
          const back = new THREE.Mesh(new THREE.BoxGeometry(d.scale.x * 2 + 0.2, d.scale.y * 2 + 0.2, 0.18), createToonMaterial({ color: '#141826', kind: 'metal' }));
          back.position.z = -0.14; mesh.add(back);
          // çerçeve
          const frame = new THREE.Mesh(new THREE.BoxGeometry(d.scale.x * 2 + 0.3, 0.18, 0.3), createToonMaterial({ color: '#202436', kind: 'metal' }));
          frame.position.set(0, -d.scale.y - 0.1, 0); mesh.add(frame);
          if (kind === 'holo_scoreboard' && hc) { const prev = scoreDraw; scoreDraw = (t) => { prev?.(t); hc.draw(t); }; }
        }
        break;
      }
      case 'hover_traffic': {
        if (detail < 0.5) break;
        const d = items[0]!;
        const n = Math.round(24 * detail);
        const carGeo = new THREE.BoxGeometry(1.6, 0.5, 3.2);
        const car = new THREE.InstancedMesh(carGeo, createToonMaterial({ color: '#30344c', kind: 'metal' }), n);
        const tails = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 0.15, 0.1), createNeonMaterial('#ff2050', 4), n);
        const heads = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 0.15, 0.1), createNeonMaterial('#bfefff', 4), n);
        g.add(car, tails, heads);
        const rng = new Rng(d.seed);
        const lanes = Array.from({ length: n }, (_, i) => ({ r: d.scale.x * 0.6 + rng.range(10, 60), y: d.pos.y + rng.range(-4, 14) + (i % 3) * 3, sp: rng.range(0.04, 0.09) * (i % 2 ? 1 : -1), ph: rng.range(0, 6.28) }));
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1);
        updaters.push((t) => {
          lanes.forEach((l, i) => {
            const a = l.ph + t * l.sp;
            const pos = new THREE.Vector3(Math.cos(a) * l.r, l.y, Math.sin(a) * l.r * 1.3);
            q.setFromEuler(new THREE.Euler(0, -a + (l.sp > 0 ? 0 : Math.PI), 0));
            m.compose(pos, q, s); car.setMatrixAt(i, m);
            const back = new THREE.Vector3(0, 0, -1.65).applyQuaternion(q).add(pos);
            m.compose(back, q, s); tails.setMatrixAt(i, m);
            const front = new THREE.Vector3(0, 0, 1.65).applyQuaternion(q).add(pos);
            m.compose(front, q, s); heads.setMatrixAt(i, m);
          });
          car.instanceMatrix.needsUpdate = tails.instanceMatrix.needsUpdate = heads.instanceMatrix.needsUpdate = true;
        });
        break;
      }
      case 'floating_rock': {
        const mat = createToonMaterial({ color: '#b9ad97', kind: 'env', surface: { type: 2, color2: '#9c907a', lineColor: '#7d7260', scale: 0.4 } });
        const grass = createToonMaterial({ color: '#8fd16a', kind: 'env', shade: '#5f9a6e' });
        for (const d of items) {
          const grp = new THREE.Group();
          const rock = new THREE.Mesh(displacedRock(d.seed, 1), mat);
          rock.scale.set(d.scale.x, d.scale.y, d.scale.z);
          const cap = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.9, 0.25, 9), grass);
          cap.scale.set(d.scale.x * 0.9, 1, d.scale.z * 0.9); cap.position.y = d.scale.y * 0.82;
          grp.add(rock, cap);
          grp.position.set(d.pos.x, d.pos.y, d.pos.z); grp.rotation.y = d.rotY;
          g.add(grp);
          const y0 = d.pos.y, ph = d.seed * 1.7;
          updaters.push((t) => { grp.position.y = y0 + Math.sin(t * 0.4 + ph) * 0.8; });
        }
        break;
      }
      case 'torii_gate': {
        const red = createToonMaterial({ color: '#d2402c', kind: 'env', shade: '#8a3a4a' });
        const dark = createToonMaterial({ color: '#2a2224', kind: 'env' });
        for (const d of items) {
          const grp = new THREE.Group();
          const w = d.scale.x, h = d.scale.y;
          for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, h, 12), red); p.position.set(s * w * 0.8, h / 2, 0); grp.add(p); const base = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.4, 12), dark); base.position.set(s * w * 0.8, 0.2, 0); grp.add(base); }
          const top = new THREE.Mesh(new THREE.BoxGeometry(w * 2.1, 0.45, 0.6), dark); top.position.y = h + 0.3; grp.add(top);
          const beam = new THREE.Mesh(new THREE.BoxGeometry(w * 1.9, 0.35, 0.45), red); beam.position.y = h - 0.4; grp.add(beam);
          const tab = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.0, 0.2), dark); tab.position.y = h - 0.05; grp.add(tab);
          grp.position.set(d.pos.x, d.pos.y, d.pos.z); grp.rotation.y = d.rotY;
          g.add(grp);
        }
        break;
      }
      case 'lantern': {
        const stone = createToonMaterial({ color: '#a59c8c', kind: 'env' });
        const glow = createNeonMaterial('#ffb35c', 3);
        for (const d of items) {
          const grp = new THREE.Group();
          const parts: [THREE.BufferGeometry, number, THREE.Material][] = [
            [new THREE.CylinderGeometry(0.35, 0.45, 0.3, 6), 0.15, stone], [new THREE.CylinderGeometry(0.12, 0.12, 0.9, 6), 0.75, stone],
            [new THREE.BoxGeometry(0.55, 0.45, 0.55), 1.4, glow], [new THREE.ConeGeometry(0.6, 0.45, 4), 1.85, stone],
          ];
          for (const [geo, y, m] of parts) { const me = new THREE.Mesh(geo, m); me.position.y = y; grp.add(me); }
          grp.position.set(d.pos.x, d.pos.y, d.pos.z);
          g.add(grp);
        }
        break;
      }
      case 'cloud_sea': {
        const d = items[0]!;
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(d.scale.x * 2, d.scale.z * 2), cloudSeaMaterial('#ffffff', '#e4c8e0'));
        plane.rotation.x = -Math.PI / 2; plane.position.set(0, d.pos.y, 0);
        plane.renderOrder = -5;
        g.add(plane);
        break;
      }
      case 'lava_channel': {
        const rim = createToonMaterial({ color: '#3a302a', kind: 'env', surface: { type: 8, color2: '#2a221d', lineColor: T.accent, scale: 0.6, lineGlow: 1.5 } });
        for (const d of items) {
          for (const s of [-1, 1]) {
            const e = new THREE.Mesh(new THREE.BoxGeometry(d.scale.x * 2, 0.25, 0.3), rim);
            e.position.set(d.pos.x, 0.1, d.pos.z + s * (d.scale.z + 0.15));
            e.receiveShadow = true;
            g.add(e);
          }
        }
        break;
      }
      case 'pipe_stack': {
        const metal = createToonMaterial({ color: '#4a4440', kind: 'metal', surface: { type: 3, color2: '#3b3532', lineColor: '#ffb020', scale: 0.8 } });
        const band = createNeonMaterial(T.accent, 2.5);
        for (const d of items) {
          const grp = new THREE.Group();
          const rng = new Rng(d.seed + 3);
          const n = 2 + Math.floor(rng.next() * 3);
          for (let i = 0; i < n; i++) {
            const r = d.scale.x * rng.range(0.3, 0.5), h = d.scale.y * rng.range(0.6, 1);
            const p = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 12), metal);
            const ox = rng.range(-1, 1) * d.scale.x, oz = rng.range(-1, 1) * d.scale.z;
            p.position.set(ox, h / 2, oz); grp.add(p);
            const b = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.04, r * 1.04, 0.25, 12), band); b.position.set(ox, h * 0.7, oz); grp.add(b);
          }
          grp.position.set(d.pos.x, d.pos.y, d.pos.z);
          g.add(grp);
        }
        break;
      }
      case 'volcano_walls': {
        const d = items[0]!;
        const geo = new THREE.CylinderGeometry(1, 1.25, 1, 48, 8, true);
        const p = geo.getAttribute('position') as THREE.BufferAttribute;
        const rng = new Rng(d.seed);
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
          const a = Math.atan2(z, x);
          const k = 1 + Math.sin(a * 7 + y * 4) * 0.05 + (rng.next() - 0.5) * 0.06;
          p.setXYZ(i, x * k, y, z * k);
        }
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, createToonMaterial({ color: '#2a201b', kind: 'env', side: THREE.BackSide, surface: { type: 8, color2: '#1b1512', lineColor: T.accent, scale: 0.25, lineGlow: 2.2 } }));
        mesh.scale.set(Math.max(d.scale.x, d.scale.z) * 1.15, d.scale.y, Math.max(d.scale.x, d.scale.z) * 1.15);
        mesh.position.y = d.scale.y / 2 - 6;
        g.add(mesh);
        break;
      }
      case 'ice_spire': {
        const mat = createToonMaterial({ color: '#bfe4ff', kind: 'env', shade: '#7f9fe0', emissive: '#4fa8ff', emissiveIntensity: 0.25, surface: { type: 4, color2: '#9cc8f6', lineColor: '#ffffff', scale: 0.6, lineGlow: 0.5 } });
        for (const d of items) {
          const c = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 6), mat);
          c.scale.set(d.scale.x, d.scale.y, d.scale.z);
          c.position.set(d.pos.x, d.pos.y + d.scale.y / 2, d.pos.z); c.rotation.y = d.rotY;
          g.add(c);
        }
        break;
      }
      case 'ice_palace': {
        const mat = createToonMaterial({ color: '#d8ecff', kind: 'env', shade: '#8aa8e8', emissive: '#7fbfff', emissiveIntensity: 0.15, surface: { type: 4, color2: '#b2d2f4', lineColor: '#ffffff', scale: 0.25, lineGlow: 0.4 } });
        const glow = createNeonMaterial('#9fdcff', 2.5);
        for (const d of items) {
          const grp = new THREE.Group();
          const rng = new Rng(d.seed);
          for (let i = 0; i < 7; i++) {
            const h = d.scale.y * rng.range(0.4, 1), r = rng.range(1.5, 3.5);
            const x = (i - 3) * d.scale.x / 3.5;
            const tower = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.1, h, 6), mat); tower.position.set(x, h / 2, rng.range(-3, 3)); grp.add(tower);
            const roof = new THREE.Mesh(new THREE.ConeGeometry(r * 1.2, h * 0.35, 6), mat); roof.position.set(x, h + h * 0.17, tower.position.z); grp.add(roof);
            const win = new THREE.Mesh(new THREE.BoxGeometry(r * 0.5, h * 0.15, 0.2), glow); win.position.set(x, h * 0.7, tower.position.z + r * 0.9); grp.add(win);
          }
          grp.position.set(d.pos.x, d.pos.y, d.pos.z); grp.rotation.y = d.rotY + (d.pos.z > 0 ? Math.PI : 0);
          g.add(grp);
        }
        break;
      }
      case 'stadium_stands': {
        const d = items[0]!;
        const tierMat = createToonMaterial({ color: '#1c2238', kind: 'env', surface: { type: 6, color2: '#151a2c', lineColor: T.accent, scale: 0.5, lineGlow: 0.8 } });
        const tiers = 7;
        const X = d.scale.x, Z = d.scale.z;
        const seats: { p: THREE.Vector3; ry: number; side: number }[] = [];
        for (let k = 0; k < tiers; k++) {
          const off = 2 + k * 1.6, y = 1 + k * 1.3;
          const sides: [number, number, number, number, number][] = [ // cx, cz, w, d, ry
            [0, -(Z + off), X + off, 0.8, 0], [0, Z + off, X + off, 0.8, Math.PI], [-(X + off), 0, 0.8, Z + off, Math.PI / 2], [X + off, 0, 0.8, Z + off, -Math.PI / 2],
          ];
          sides.forEach(([cx, cz, w, dd, ry], si) => {
            const m = new THREE.Mesh(new THREE.BoxGeometry(w * 2, 1.3 * (k + 1), dd * 2), tierMat);
            m.position.set(cx, (1.3 * (k + 1)) / 2 - 0.2, cz);
            g.add(m);
            const len = si < 2 ? w * 2 : dd * 2;
            const step = 1.1 / Math.max(0.35, detail);
            for (let s = -len / 2 + 0.6; s < len / 2 - 0.6; s += step) {
              const p = si < 2 ? new THREE.Vector3(cx + s, y + 0.1, cz) : new THREE.Vector3(cx, y + 0.1, cz + s);
              seats.push({ p, ry, side: si });
            }
          });
        }
        const n = seats.length;
        const crowd = new THREE.InstancedMesh(personGeometry(), crowdMaterial(), n);
        crowdMat = crowd.material as THREE.ShaderMaterial;
        const colors = new Float32Array(n * 3), phase = new Float32Array(n);
        const rng = new Rng(17);
        const palette = ['#e8e8f0', '#30364f', '#ffd23f', '#9fa8c8', '#5a5f78'].map((x) => new THREE.Color(x));
        const m = new THREE.Matrix4(), q = new THREE.Quaternion();
        seats.forEach((s, i) => {
          q.setFromEuler(new THREE.Euler(0, s.ry, 0));
          const sc = 0.9 + rng.next() * 0.25;
          m.compose(s.p, q, new THREE.Vector3(sc, sc, sc));
          crowd.setMatrixAt(i, m);
          // taraftar renkleri: takım tarafına göre çoğunluk
          const teamSide = s.side === 0 ? 0 : s.side === 1 ? 1 : rng.next() < 0.5 ? 0 : 1;
          const col = rng.next() < 0.55 ? TEAM_COLORS[teamSide]!.clone() : palette[Math.floor(rng.next() * palette.length)]!.clone();
          col.multiplyScalar(0.8 + rng.next() * 0.3);
          colors.set([col.r, col.g, col.b], i * 3);
          phase[i] = rng.next();
        });
        crowd.geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
        crowd.geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
        crowd.frustumCulled = false;
        g.add(crowd);
        updaters.push((t) => { crowdMat!.uniforms.uTime!.value = t; });
        break;
      }
      case 'stadium_lights': {
        const d = items[0]!;
        const pole = createToonMaterial({ color: '#2a3048', kind: 'metal' });
        const head = createNeonMaterial('#fff4dc', 5);
        const coneMat = new THREE.ShaderMaterial({
          transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
          uniforms: { uC: { value: new THREE.Color('#bcd0ff') } },
          vertexShader: 'varying float vY; void main(){ vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
          fragmentShader: 'uniform vec3 uC; varying float vY; void main(){ gl_FragColor = vec4(uC, pow(vY, 2.0) * 0.08); }',
        });
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const grp = new THREE.Group();
          const h = d.pos.y;
          const p = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.8, h, 8), pole); p.position.y = h / 2; grp.add(p);
          const hd = new THREE.Mesh(new THREE.BoxGeometry(5, 3, 0.6), head); hd.position.y = h; grp.add(hd);
          const cone = new THREE.Mesh(new THREE.ConeGeometry(14, h * 1.2, 24, 1, true), coneMat);
          cone.position.y = h * 0.4; cone.rotation.x = Math.PI; grp.add(cone);
          grp.position.set(sx * d.scale.x, 0, sz * d.scale.z);
          grp.lookAt(0, 0, 0); grp.rotation.x = 0;
          hd.rotation.x = -0.5;
          cone.rotation.set(Math.PI - 0.55, 0, 0); cone.position.set(0, h * 0.55, h * 0.3);
          g.add(grp);
        }
        break;
      }
      default: break;
    }
  }

  return {
    update(t, dt, cam) { for (const u of updaters) u(t, dt, cam); },
    setScore(score, label) { scoreDraw?.([String(score[0] ?? 0), String(score[1] ?? 0), label]); },
    setCrowdExcitement(x) { if (crowdMat) crowdMat.uniforms.uExcite!.value = x; },
  };
}

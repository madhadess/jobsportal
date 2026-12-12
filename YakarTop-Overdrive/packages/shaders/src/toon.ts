import * as THREE from 'three';
import { NOISE_GLSL } from './noise';

/**
 * YAKAR TOP anime cel-shading materyali.
 *
 * Three.js'in MeshToonMaterial altyapısı (iskelet, morph, gölge, sis, ışık listesi, renk uzayı) korunur;
 * aydınlatma fonksiyonu tamamen değiştirilir:
 *  - Işık/gölge sınırı sert (ayarlanabilir yumuşaklıkta) iki tonlu bant
 *  - Gölge tonu siyaha değil, renkli bir "gölge çarpanına" gider (anime boyama tarzı)
 *  - Gölge haritası da aynı banda katılır (gölgeler de cel-shaded)
 *  - Kenar (rim) ışığı, saç için "melek halkası" parlaması
 *  - Vuruş flaşı, eriyerek yok olma (elenme), ekran kapısı şeffaflığı (görünmezlik / kamera engeli)
 */

export type ToonKind = 'skin' | 'hair' | 'cloth' | 'metal' | 'eye' | 'flat' | 'emissive' | 'env';

/** Bir karakter/nesnenin bütün materyallerinin paylaştığı canlı uniform'lar (her oyuncu için ayrı). */
export interface ToonInstanceUniforms {
  uFlash: { value: number };
  uFlashColor: { value: THREE.Color };
  uDissolve: { value: number };
  uDissolveColor: { value: THREE.Color };
  uFade: { value: number };
  uRimBoost: { value: number };
  uRimBoostColor: { value: THREE.Color };
  uTint: { value: THREE.Color };
  uTintAmt: { value: number };
}

export function createInstanceUniforms(): ToonInstanceUniforms {
  return {
    uFlash: { value: 0 }, uFlashColor: { value: new THREE.Color(1, 1, 1) },
    uDissolve: { value: 0 }, uDissolveColor: { value: new THREE.Color(1, 0.6, 0.2) },
    uFade: { value: 1 },
    uRimBoost: { value: 0 }, uRimBoostColor: { value: new THREE.Color(1, 1, 1) },
    uTint: { value: new THREE.Color(1, 1, 1) }, uTintAmt: { value: 0 },
  };
}

/** Sahne çapında paylaşılan uniform'lar. */
export const toonGlobals = {
  uTime: { value: 0 },
  /** Ana ışığın sahnedeki rengi; kenar ışığını bu renge kaydırmak için. */
  uRimLightColor: { value: new THREE.Color(1, 1, 1) },
};

export interface ToonOptions {
  color: THREE.ColorRepresentation;
  kind?: ToonKind;
  /** Gölge tarafı çarpanı (renk). Verilmezse türe göre seçilir. */
  shade?: THREE.ColorRepresentation;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  threshold?: number;
  soft?: number;
  rim?: number;
  rimColor?: THREE.ColorRepresentation;
  spec?: number;
  specThreshold?: number;
  map?: THREE.Texture | null;
  vertexColors?: boolean;
  side?: THREE.Side;
  transparent?: boolean;
  opacity?: number;
  instance?: ToonInstanceUniforms;
  fog?: boolean;
  /** Dünya uzayında prosedürel yüzey deseni (arena) — bkz. env.ts */
  surface?: SurfacePattern;
}

export interface SurfacePattern {
  /** 0 yok, 1 ızgara/panel, 2 taş blok, 3 metal plaka, 4 buz kristal, 5 kumaş/ahşap, 6 neon şerit, 7 cam, 8 lav kayası, 9 pencereler */
  type: number;
  color2: THREE.ColorRepresentation;
  lineColor: THREE.ColorRepresentation;
  scale: number;
  lineGlow?: number;
}

const KIND_SHADE: Record<ToonKind, [number, number, number]> = {
  skin: [0.88, 0.64, 0.66],
  hair: [0.58, 0.55, 0.74],
  cloth: [0.6, 0.58, 0.76],
  metal: [0.46, 0.48, 0.6],
  eye: [0.82, 0.8, 0.9],
  flat: [1, 1, 1],
  emissive: [1, 1, 1],
  env: [0.56, 0.56, 0.72],
};

const KIND_SOFT: Record<ToonKind, number> = { skin: 0.035, hair: 0.03, cloth: 0.025, metal: 0.02, eye: 0.2, flat: 0.5, emissive: 0.5, env: 0.05 };

let _defaultInstance: ToonInstanceUniforms | null = null;
const defaultInstance = (): ToonInstanceUniforms => (_defaultInstance ??= createInstanceUniforms());

const PARS = /* glsl */ `
uniform vec3 uShade;
uniform float uThreshold;
uniform float uSoft;
uniform vec3 uRimColor;
uniform float uRim;
uniform float uSpec;
uniform float uSpecTh;
uniform float uTime;
uniform float uFlash;
uniform vec3 uFlashColor;
uniform float uDissolve;
uniform vec3 uDissolveColor;
uniform float uFade;
uniform float uRimBoost;
uniform vec3 uRimBoostColor;
uniform vec3 uRimLightColor;
uniform vec3 uTint;
uniform float uTintAmt;
varying vec3 vToonPos;
varying vec3 vToonWorld;
varying vec3 vToonWorldN;
float gToonShadow = 1.0;
float gToonLit = 0.0;
// 1.0 yalnızca ilk yönlü ışıkta (anahtar ışık): gölge tarafı tonu (uShade) yalnızca ondan gelir.
// Diğer ışıklar (kenar, nokta, efekt ışıkları) sadece aydınlık tarafa ekler → cel kontrastı korunur.
float gToonKeyW = 0.0;
${NOISE_GLSL}
`;

const SURFACE_PARS = /* glsl */ `
uniform int uSurf;
uniform vec3 uSurfColor2;
uniform vec3 uSurfLine;
uniform float uSurfScale;
uniform float uSurfGlow;
// Dünya uzayında üç düzlemli prosedürel desen. Dönüş: (renk karışımı, çizgi, parıltı)
vec3 surfacePattern( vec3 p, vec3 n ) {
  vec3 an = abs( n );
  vec2 uv = an.y > 0.6 ? p.xz : ( an.x > an.z ? p.zy : p.xy );
  uv *= uSurfScale;
  float mixv = 0.0, line = 0.0, glow = 0.0;
  if ( uSurf == 1 ) { // panel ızgarası
    vec2 g = abs( fract( uv ) - 0.5 );
    line = 1.0 - smoothstep( 0.46, 0.485, max( g.x, g.y ) );
    line = 1.0 - line;
    vec2 cell = floor( uv );
    mixv = step( 0.5, hash12( cell ) ) * 0.6 + 0.2 * hash12( cell + 7.1 );
    vec2 g2 = abs( fract( uv * 0.25 ) - 0.5 );
    glow = smoothstep( 0.485, 0.497, max( g2.x, g2.y ) );
  } else if ( uSurf == 2 ) { // taş blok
    vec2 b = uv * vec2( 1.0, 2.0 );
    b.x += step( 1.0, mod( floor( b.y ), 2.0 ) ) * 0.5;
    vec2 g = abs( fract( b ) - 0.5 );
    line = smoothstep( 0.44, 0.48, max( g.x * 1.0, g.y ) );
    vec2 cell = floor( b );
    mixv = hash12( cell ) * 0.8 + fbm3( p * 1.7 ) * 0.4;
  } else if ( uSurf == 3 ) { // metal plaka + perçin
    vec2 g = fract( uv ) - 0.5;
    line = smoothstep( 0.47, 0.49, max( abs( g.x ), abs( g.y ) ) );
    float rv = length( abs( g ) - 0.4 );
    line = max( line, 1.0 - smoothstep( 0.025, 0.035, rv ) );
    mixv = hash12( floor( uv ) ) * 0.35 + 0.25 * smoothstep( 0.2, 0.8, vnoise3( p * vec3( 8.0, 0.4, 8.0 ) ) );
    glow = step( 0.93, hash12( floor( uv ) + 3.3 ) ) * ( 1.0 - smoothstep( 0.35, 0.45, max( abs( g.x ), abs( g.y ) ) ) ) * 0.0;
  } else if ( uSurf == 4 ) { // buz kristali
    float v = voronoi2( uv * 1.3 );
    line = 1.0 - smoothstep( 0.02, 0.06, v );
    mixv = fbm3( p * 0.9 ) * 0.9;
    glow = line * 0.5;
  } else if ( uSurf == 5 ) { // dokuma / halı
    vec2 w = fract( uv * 4.0 );
    mixv = step( 0.5, w.x ) == step( 0.5, w.y ) ? 0.15 : 0.0;
    vec2 g = abs( fract( uv * 0.5 ) - 0.5 );
    line = smoothstep( 0.44, 0.47, max( g.x, g.y ) );
  } else if ( uSurf == 6 ) { // neon şeritli siyah panel
    float s = abs( fract( uv.y * 0.5 ) - 0.5 );
    glow = 1.0 - smoothstep( 0.015, 0.04, s );
    vec2 g = abs( fract( uv ) - 0.5 );
    line = smoothstep( 0.47, 0.49, max( g.x, g.y ) );
    mixv = 0.2 * hash12( floor( uv ) );
  } else if ( uSurf == 7 ) { // cam / holo
    float s = fract( ( p.y + p.x * 0.3 ) * uSurfScale * 2.0 - uTime * 0.3 );
    glow = smoothstep( 0.0, 0.03, s ) * ( 1.0 - smoothstep( 0.03, 0.08, s ) );
    vec2 g = abs( fract( uv ) - 0.5 );
    line = smoothstep( 0.48, 0.495, max( g.x, g.y ) );
    mixv = 0.3;
  } else if ( uSurf == 9 ) { // gökdelen pencereleri
    vec2 w = uv * vec2( 1.0, 1.6 );
    vec2 cell = floor( w );
    vec2 f = fract( w );
    float win = step( 0.2, f.x ) * step( f.x, 0.8 ) * step( 0.25, f.y ) * step( f.y, 0.8 );
    float on = step( 0.55, hash12( cell + floor( uTime * 0.05 + hash12( cell ) * 3.0 ) ) );
    glow = win * on * ( an.y > 0.6 ? 0.0 : 1.0 );
    mixv = win * 0.5;
    line = 0.0;
  } else if ( uSurf == 8 ) { // lav kayası (çatlaklardan parıltı)
    float v = voronoi2( uv * 0.8 );
    glow = ( 1.0 - smoothstep( 0.0, 0.07, v ) ) * ( 0.6 + 0.4 * sin( uTime * 1.7 + p.x * 0.4 ) );
    mixv = fbm3( p * 0.6 );
    line = 0.0;
  }
  return vec3( mixv, line, glow );
}
`;

const LIGHTS_TOON = /* glsl */ `
varying vec3 vViewPosition;
struct ToonMaterial { vec3 diffuseColor; };
void RE_Direct_Toon( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {
  float ndl = dot( geometryNormal, directLight.direction );
  float lit = smoothstep( uThreshold - uSoft, uThreshold + uSoft, ndl );
  lit *= smoothstep( 0.35, 0.65, gToonShadow );
  gToonLit = max( gToonLit, lit );
  float keyW = gToonKeyW; gToonKeyW = 0.0;
  vec3 band = mix( uShade * keyW, vec3( 1.0 ), lit );
  reflectedLight.directDiffuse += material.diffuseColor * directLight.color * band;
  #ifdef TOON_SPEC
  vec3 h = normalize( directLight.direction + geometryViewDir );
  float s = smoothstep( uSpecTh, uSpecTh + 0.025, dot( geometryNormal, h ) );
  reflectedLight.directSpecular += directLight.color * s * uSpec * ( 0.25 + 0.75 * lit );
  #endif
  gToonShadow = 1.0;
}
void RE_IndirectDiffuse_Toon( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {
  reflectedLight.indirectDiffuse += irradiance * material.diffuseColor;
}
#define RE_Direct RE_Direct_Toon
#define RE_IndirectDiffuse RE_IndirectDiffuse_Toon
`;

const FINAL = /* glsl */ `
  vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + reflectedLight.directSpecular + totalEmissiveRadiance;
  {
    vec3 vD = normalize( vViewPosition );
    float fres = 1.0 - clamp( dot( normal, vD ), 0.0, 1.0 );
    float rim = smoothstep( 0.6, 0.7, fres );
    outgoingLight += uRimColor * uRimLightColor * rim * uRim * ( 0.3 + 0.7 * gToonLit );
    outgoingLight += uRimBoostColor * smoothstep( 0.45, 0.75, fres ) * uRimBoost;
  }
  outgoingLight = mix( outgoingLight, outgoingLight * uTint, uTintAmt );
  if ( uDissolve > 0.0 ) {
    float dn = fbm3( vToonPos * 7.0 + vec3( 0.0, uTime * 0.2, 0.0 ) );
    float th = uDissolve * 1.1 - 0.05;
    if ( dn < th ) discard;
    float edge = 1.0 - smoothstep( th, th + 0.07, dn );
    outgoingLight += uDissolveColor * edge * 5.0;
  }
  if ( uFade < 0.999 ) {
    // ekran kapısı şeffaflığı (sıralama gerektirmez)
    float b = bayer4( gl_FragCoord.xy );
    if ( b > uFade ) discard;
  }
  outgoingLight = mix( outgoingLight, uFlashColor * 1.6, uFlash );
`;

let _uid = 0;

/** Anime toon materyali oluşturur. */
export function createToonMaterial(o: ToonOptions): THREE.MeshToonMaterial {
  const kind = o.kind ?? 'cloth';
  const m = new THREE.MeshToonMaterial({
    color: o.color,
    emissive: o.emissive ?? 0x000000,
    emissiveIntensity: o.emissiveIntensity ?? 1,
    map: o.map ?? null,
    vertexColors: o.vertexColors ?? false,
    side: o.side ?? THREE.FrontSide,
    transparent: o.transparent ?? false,
    opacity: o.opacity ?? 1,
    fog: o.fog ?? true,
  });
  const shade = new THREE.Color().setRGB(...KIND_SHADE[kind]);
  if (o.shade !== undefined) shade.set(o.shade);
  const inst = o.instance ?? defaultInstance();
  const spec = o.spec ?? (kind === 'hair' ? 0.32 : kind === 'metal' ? 0.6 : kind === 'eye' ? 0 : 0);
  const surf = o.surface;
  const uniforms = {
    uShade: { value: shade },
    uThreshold: { value: o.threshold ?? (kind === 'skin' ? 0.02 : 0.08) },
    uSoft: { value: o.soft ?? KIND_SOFT[kind] },
    uRimColor: { value: new THREE.Color(o.rimColor ?? 0xffffff) },
    uRim: { value: o.rim ?? (kind === 'flat' || kind === 'emissive' || kind === 'eye' ? 0 : kind === 'env' ? 0.08 : 0.35) },
    uSpec: { value: spec },
    uSpecTh: { value: o.specThreshold ?? (kind === 'hair' ? 0.86 : 0.93) },
    uSurfColor2: { value: new THREE.Color(surf?.color2 ?? 0x000000) },
    uSurfLine: { value: new THREE.Color(surf?.lineColor ?? 0x000000) },
    uSurfScale: { value: surf?.scale ?? 1 },
    uSurfGlow: { value: surf?.lineGlow ?? 0 },
    uSurf: { value: surf?.type ?? 0 },
  };
  m.userData.toon = uniforms;
  m.userData.toonKind = kind;
  m.userData.instance = inst;
  const useSpec = spec > 0;
  const useSurf = !!surf && surf.type > 0;
  if (useSpec) m.defines = { ...(m.defines ?? {}), TOON_SPEC: '' };
  if (useSurf) m.defines = { ...(m.defines ?? {}), TOON_SURFACE: '' };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, inst, toonGlobals);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vToonPos;\nvarying vec3 vToonWorld;\nvarying vec3 vToonWorldN;')
      .replace('#include <skinning_vertex>', '#include <skinning_vertex>\nvToonPos = transformed;')
      .replace('#include <fog_vertex>', `#include <fog_vertex>
        {
          vec4 tw = vec4( transformed, 1.0 );
          #ifdef USE_BATCHING
            tw = batchingMatrix * tw;
          #endif
          #ifdef USE_INSTANCING
            tw = instanceMatrix * tw;
          #endif
          tw = modelMatrix * tw;
          vToonWorld = tw.xyz;
          vec3 on = objectNormal;
          #ifdef USE_INSTANCING
            on = mat3( instanceMatrix ) * on;
          #endif
          vToonWorldN = normalize( mat3( modelMatrix ) * on );
        }`);
    // objectNormal yalnızca bazı yollarda tanımlı; MeshToon'da beginnormal_vertex her zaman dahil
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + PARS + (useSurf ? SURFACE_PARS : ''))
      .replace('#include <lights_toon_pars_fragment>', LIGHTS_TOON)
      .replace('#include <lights_fragment_begin>', patchedLightsBegin())
      .replace('vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;', FINAL);
    if (useSurf) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 sp = surfacePattern( vToonWorld, normalize( vToonWorldN ) );
          diffuseColor.rgb = mix( diffuseColor.rgb, uSurfColor2, clamp( sp.x, 0.0, 1.0 ) );
          diffuseColor.rgb = mix( diffuseColor.rgb, uSurfLine, clamp( sp.y, 0.0, 1.0 ) * 0.85 );
          totalEmissiveRadiance += uSurfLine * sp.z * uSurfGlow;
        }`);
    }
  };
  const key = `yt-toon-${useSpec ? 's' : ''}${useSurf ? 'f' : ''}`;
  m.customProgramCacheKey = () => key;
  m.name = `toon_${kind}_${_uid++}`;
  return m;
}

let _patched: string | null = null;
function patchedLightsBegin(): string {
  if (_patched) return _patched;
  const src = THREE.ShaderChunk.lights_fragment_begin;
  // Gölge katsayısını ışık rengine çarpmak yerine cel-bandına aktar
  let out = src.replace(/directLight\.color \*= \( directLight\.visible && receiveShadow \) \?/g, 'gToonShadow = ( directLight.visible && receiveShadow ) ?');
  out = out.replace('DirectionalLight directionalLight;', 'DirectionalLight directionalLight; gToonKeyW = 1.0;');
  if (!out.includes('gToonKeyW = 1.0;')) console.warn('[toon] anahtar ışık yaması uygulanamadı');
  if (out === src) console.warn('[toon] lights_fragment_begin yaması uygulanamadı; gölgeler varsayılan şekilde çalışacak');
  _patched = out;
  return out;
}

/** Bir toon materyalinin parametrelerini sonradan değiştirmek için. */
export function toonUniforms(m: THREE.Material): Record<string, { value: unknown }> | undefined {
  return m.userData?.toon as Record<string, { value: unknown }> | undefined;
}

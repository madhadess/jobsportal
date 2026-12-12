import * as THREE from 'three';

/**
 * Ters kabuk (inverted hull) anahat materyali. Köşeler ekran uzayında normal yönünde piksel cinsinden itilir;
 * böylece kalınlık ekran çözünürlüğünden bağımsızdır. Uzaktaki nesnelerde ince çizgi için mesafeyle azaltılır.
 * İskeletli (skinned) ve statik ağlarda çalışır.
 */
export const outlineGlobals = {
  uRes: { value: new THREE.Vector2(1920, 1080) },
  /** Kalite ayarı: 0 kapalı, 1 normal */
  uOutlineScale: { value: 1 },
};

export interface OutlineOptions {
  color?: THREE.ColorRepresentation;
  /** 1080p'de piksel kalınlığı */
  width?: number;
  /** Bu mesafede (m) tam kalınlık; uzaklaştıkça incelir */
  refDistance?: number;
  opacity?: number;
  fade?: { value: number };
  dissolve?: { value: number };
}

export function createOutlineMaterial(o: OutlineOptions = {}): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color: o.color ?? 0x12101a, side: THREE.BackSide, fog: true, transparent: (o.opacity ?? 1) < 1, opacity: o.opacity ?? 1 });
  const u = {
    uOutlinePx: { value: o.width ?? 2.2 },
    uOutlineRef: { value: o.refDistance ?? 9 },
    uFade: o.fade ?? { value: 1 },
    uDissolve: o.dissolve ?? { value: 0 },
  };
  m.userData.outline = u;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u, outlineGlobals);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uOutlinePx;\nuniform float uOutlineRef;\nuniform vec2 uRes;\nuniform float uOutlineScale;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        {
          #ifdef USE_SKINNING
            vec3 oN = normalize( transformedNormal );
          #elif defined( USE_INSTANCING )
            vec3 oN = normalize( normalMatrix * ( mat3( instanceMatrix ) * normal ) );
          #else
            vec3 oN = normalize( normalMatrix * normal );
          #endif
          vec4 cN = projectionMatrix * vec4( oN, 0.0 );
          vec2 dir = cN.xy * uRes;
          float dl = length( dir );
          dir = dl > 1e-6 ? dir / dl : vec2( 0.0 );
          float scale = uRes.y / 1080.0;
          float px = uOutlinePx * scale * uOutlineScale * clamp( uOutlineRef / max( gl_Position.w, 0.1 ), 0.3, 1.0 );
          gl_Position.xy += dir * px * 2.0 / uRes * gl_Position.w;
          gl_Position.z += 0.00015 * gl_Position.w;
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uFade;\nuniform float uDissolve;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if ( uDissolve > 0.01 || uFade < 0.5 ) discard;`);
  };
  m.customProgramCacheKey = () => 'yt-outline';
  m.name = 'outline';
  return m;
}

import * as THREE from 'three';
import { NOISE_GLSL } from './noise';
import { toonGlobals } from './toon';

/**
 * Efekt materyalleri: parçacıklar, iz şeritleri, şok dalgası, kalkan/alan, yer işaretleri, hologram, lav/su yüzeyi.
 * Tümü prosedüreldir; harici doku kullanılmaz.
 */

const ADD = { blending: THREE.AdditiveBlending, depthWrite: false, transparent: true } as const;

/**
 * Nokta parçacık materyali. Öznitelikler: position, aColor (vec4), aSize (dünya birimi), aShape (0 yumuşak daire,
 * 1 yıldız parıltı, 2 halka, 3 kıvılcım çizgisi, 4 kar tanesi, 5 kare piksel), aRot.
 */
export function createParticleMaterial(blending: THREE.Blending = THREE.AdditiveBlending): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'particles',
    transparent: true, depthWrite: false, blending,
    uniforms: { uScale: { value: 800 }, uTime: toonGlobals.uTime },
    vertexShader: /* glsl */ `
      attribute vec4 aColor;
      attribute float aSize;
      attribute float aShape;
      attribute float aRot;
      uniform float uScale;
      varying vec4 vColor;
      varying float vShape;
      varying float vRot;
      void main() {
        vColor = aColor; vShape = aShape; vRot = aRot;
        vec4 mv = modelViewMatrix * vec4( position, 1.0 );
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp( aSize * uScale / max( -mv.z, 0.1 ), 0.0, 256.0 );
        if ( aColor.a <= 0.0 ) gl_PointSize = 0.0;
      }`,
    fragmentShader: /* glsl */ `
      varying vec4 vColor;
      varying float vShape;
      varying float vRot;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float c = cos( vRot ), s = sin( vRot );
        p = mat2( c, -s, s, c ) * p;
        float r = length( p );
        float a;
        if ( vShape < 0.5 ) a = smoothstep( 1.0, 0.0, r ) * smoothstep( 1.0, 0.6, r ) ;
        else if ( vShape < 1.5 ) { float st = max( 1.0 - abs( p.x * p.y ) * 30.0, 0.0 ) * smoothstep( 1.0, 0.0, r ); a = max( st, smoothstep( 0.35, 0.0, r ) ); }
        else if ( vShape < 2.5 ) a = smoothstep( 0.12, 0.0, abs( r - 0.8 ) );
        else if ( vShape < 3.5 ) a = smoothstep( 0.25, 0.0, abs( p.y ) ) * smoothstep( 1.0, 0.2, abs( p.x ) );
        else if ( vShape < 4.5 ) { float ang = atan( p.y, p.x ); float arm = abs( sin( ang * 3.0 ) ); a = smoothstep( 0.18, 0.0, abs( r - 0.0 ) * ( 1.0 - arm * 0.9 ) ) * smoothstep( 1.0, 0.7, r ) + smoothstep( 0.3, 0.0, r ); }
        else a = step( max( abs( p.x ), abs( p.y ) ), 0.7 );
        if ( a < 0.01 ) discard;
        gl_FragColor = vec4( vColor.rgb, vColor.a * a );
      }`,
  });
}

/** Top iz şeridi: aT 0 (baş) .. 1 (kuyruk), aSide -1..1. Renk uCore/uEdge. */
export function createTrailMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'trail', ...ADD, side: THREE.DoubleSide,
    uniforms: { uEdge: { value: new THREE.Color(1, 0.5, 0.1) }, uCore: { value: new THREE.Color(1, 1, 1) }, uIntensity: { value: 1 }, uTime: toonGlobals.uTime },
    vertexShader: /* glsl */ `
      attribute float aT; attribute float aSide;
      varying float vT; varying float vSide;
      void main() { vT = aT; vSide = aSide; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uEdge, uCore; uniform float uIntensity, uTime;
      varying float vT; varying float vSide;
      ${NOISE_GLSL}
      void main() {
        float w = 1.0 - abs( vSide );
        float tail = 1.0 - vT;
        float core = smoothstep( 0.55, 1.0, w ) * pow( tail, 1.5 );
        float n = vnoise2( vec2( vT * 18.0 - uTime * 14.0, vSide * 2.0 ) );
        float body = smoothstep( 0.0, 0.6, w ) * tail * ( 0.65 + 0.35 * n );
        vec3 col = uEdge * body * 1.6 + uCore * core * 2.2;
        float a = clamp( body + core, 0.0, 1.0 ) * uIntensity;
        if ( a < 0.003 ) discard;
        gl_FragColor = vec4( col * uIntensity, a );
      }`,
  });
}

/** Düzlemsel şok dalgası halkası (uProgress 0..1). Plane geometrisi XY düzleminde. */
export function createShockwaveMaterial(color: THREE.ColorRepresentation = 0xffffff): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'shockwave', ...ADD, side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(color) }, uProgress: { value: 0 }, uThick: { value: 0.12 }, uTime: toonGlobals.uTime },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uProgress, uThick, uTime;
      varying vec2 vUv;
      ${NOISE_GLSL}
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length( p );
        float rad = uProgress;
        float th = uThick * ( 1.0 - uProgress * 0.6 );
        float ring = smoothstep( th, 0.0, abs( r - rad ) );
        float ang = atan( p.y, p.x );
        float n = vnoise2( vec2( ang * 6.0, uTime * 3.0 ) );
        float a = ring * ( 1.0 - uProgress ) * ( 0.7 + 0.3 * n );
        float inner = smoothstep( rad, 0.0, r ) * 0.15 * ( 1.0 - uProgress );
        a += inner;
        if ( a < 0.004 ) discard;
        gl_FragColor = vec4( uColor * ( 1.0 + ring ), a );
      }`,
  });
}

/** Kalkan / enerji kubbesi / top aurası: fresnel + altıgen desen + nabız. */
/**
 * Enerji alanı (kalkan kubbesi, bariyer, bölge duvarı). map: 0 = küre (kubbe), 1 = düzlem (yerel xy, metre),
 * 2 = silindir (açı × yarıçap, y). Altıgen desen her eşlemede yaklaşık 1 m hücre boyutunda kalır.
 */
export function createFieldMaterial(color: THREE.ColorRepresentation = 0x66ccff, hex = 1, map: 0 | 1 | 2 = 0, cell = 1): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'field', ...ADD, side: THREE.DoubleSide,
    defines: { FIELD_MAP: map },
    uniforms: { uColor: { value: new THREE.Color(color) }, uIntensity: { value: 1 }, uHex: { value: hex }, uHit: { value: 0 }, uTime: toonGlobals.uTime, uCell: { value: cell } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV; varying vec3 vP; varying vec3 vW;
      void main() {
        vP = position; vW = ( modelMatrix * vec4( position, 1.0 ) ).xyz;
        vec4 mv = modelViewMatrix * vec4( position, 1.0 );
        vN = normalize( normalMatrix * normal ); vV = normalize( -mv.xyz );
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uIntensity, uHex, uHit, uTime, uCell;
      varying vec3 vN; varying vec3 vV; varying vec3 vP; varying vec3 vW;
      ${NOISE_GLSL}
      float hexDist( vec2 p ) {
        p = abs( p );
        return max( dot( p, normalize( vec2( 1.0, 1.73 ) ) ), p.x );
      }
      vec4 hexCoord( vec2 uv ) {
        vec2 r = vec2( 1.0, 1.73 ), h = r * 0.5;
        vec2 a = mod( uv, r ) - h, b = mod( uv - h, r ) - h;
        vec2 gv = dot( a, a ) < dot( b, b ) ? a : b;
        return vec4( gv, uv - gv );
      }
      void main() {
        float f = 1.0 - abs( dot( normalize( vN ), normalize( vV ) ) );
        float fres = pow( f, 2.2 );
        #if FIELD_MAP == 1
          // eksene hizalı dikey düzlemler: x veya z sabittir → toplam yatay koordinat verir (dünya metresi)
          vec2 uv = vec2( vW.x + vW.z, vW.y ) / uCell; float hy = vW.y;
        #elif FIELD_MAP == 2
          vec2 uv = vec2( atan( vP.z, vP.x ) * length( vP.xz ), vP.y ) / uCell; float hy = vP.y;
        #else
          vec3 n = normalize( vP );
          vec2 uv = vec2( atan( n.z, n.x ) * 2.0, n.y * 3.0 ) * 2.5; float hy = n.y * 3.0;
        #endif
        vec4 hc = hexCoord( uv );
        // ekran uzayı türeviyle kenar kalınlığı: uzakta/eğik açıda desen soluklaşır (moiré önlenir)
        float fw = clamp( length( fwidth( uv ) ) * 1.5, 0.0, 1.0 );
        float edge = smoothstep( 0.42 - fw * 0.1, 0.5, hexDist( hc.xy ) ) * uHex * ( 1.0 - fw );
        float pulse = 0.5 + 0.5 * sin( uTime * 3.0 - hy * 2.0 + hash12( hc.zw ) * 6.28 );
        float a = fres * 0.9 + edge * ( 0.25 + 0.35 * pulse ) + uHit * ( 0.4 + edge );
        a *= uIntensity;
        if ( a < 0.003 ) discard;
        gl_FragColor = vec4( uColor * ( 1.0 + fres + uHit ), clamp( a, 0.0, 1.0 ) );
      }`,
  });
}

/** Yere yatay alan işareti (yetenek alanı, uyarı halkası). Plane XY → döndürülerek yatırılır. */
export function createGroundZoneMaterial(color: THREE.ColorRepresentation = 0xff3366): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'groundzone', ...ADD, side: THREE.DoubleSide, depthTest: true, polygonOffset: true, polygonOffsetFactor: -4,
    uniforms: { uColor: { value: new THREE.Color(color) }, uFill: { value: 0.18 }, uProgress: { value: 1 }, uArmed: { value: 1 }, uTime: toonGlobals.uTime },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uFill, uProgress, uArmed, uTime;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length( p );
        if ( r > 1.0 ) discard;
        float ang = atan( p.y, p.x );
        float rim = smoothstep( 0.9, 0.97, r ) * ( 1.0 - smoothstep( 0.985, 1.0, r ) );
        float ticks = step( 0.5, fract( ( ang / 6.2832 ) * 24.0 + uTime * 0.25 ) ) * smoothstep( 0.8, 0.84, r ) * ( 1.0 - smoothstep( 0.86, 0.9, r ) );
        float prog = step( fract( ang / 6.2832 + 0.25 ), uProgress );
        float fill = uFill * ( 0.6 + 0.4 * sin( uTime * 5.0 - r * 8.0 ) ) * uArmed;
        float a = rim * ( 0.6 + 0.4 * prog ) + ticks * 0.6 + fill;
        gl_FragColor = vec4( uColor * 1.4, clamp( a, 0.0, 1.0 ) );
      }`,
  });
}

/** Animasyonlu hologram yüzeyi (pano, skor ekranı). map: CanvasTexture içerik. */
export function createHoloMaterial(map: THREE.Texture | null, color: THREE.ColorRepresentation = 0x45f0ff, intensity = 1.6): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'holo', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uMap: { value: map }, uColor: { value: new THREE.Color(color) }, uIntensity: { value: intensity }, uTime: toonGlobals.uTime, uHasMap: { value: map ? 1 : 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform vec3 uColor; uniform float uIntensity, uTime, uHasMap;
      varying vec2 vUv;
      ${NOISE_GLSL}
      void main() {
        vec2 uv = vUv;
        float glitch = step( 0.985, hash12( vec2( floor( uTime * 12.0 ), floor( uv.y * 30.0 ) ) ) );
        uv.x += glitch * 0.02 * sin( uTime * 50.0 );
        vec4 tex = uHasMap > 0.5 ? texture2D( uMap, uv ) : vec4( 1.0 );
        float scan = 0.75 + 0.25 * sin( uv.y * 420.0 - uTime * 8.0 );
        float sweep = smoothstep( 0.0, 0.04, fract( uv.y - uTime * 0.15 ) ) * ( 1.0 - smoothstep( 0.04, 0.1, fract( uv.y - uTime * 0.15 ) ) );
        float edge = smoothstep( 0.0, 0.02, uv.x ) * smoothstep( 1.0, 0.98, uv.x ) * smoothstep( 0.0, 0.03, uv.y ) * smoothstep( 1.0, 0.97, uv.y );
        vec3 col = tex.rgb * mix( vec3( 1.0 ), uColor, 0.25 ) * scan + uColor * sweep * 0.4;
        float a = tex.a * edge * ( 0.85 + 0.15 * vnoise2( vec2( uTime * 4.0, 0.0 ) ) );
        gl_FragColor = vec4( col * uIntensity, a );
      }`,
  });
}

/** Akan lav / enerji sıvısı yüzeyi (yüksek parlaklık → bloom). */
export function createLavaMaterial(hot: THREE.ColorRepresentation = 0xffc040, dark: THREE.ColorRepresentation = 0xc02000): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'lava', fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uHot: { value: new THREE.Color(hot) }, uDark: { value: new THREE.Color(dark) }, uTime: { value: 0 } }]),
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec3 vW;
      void main() { vec4 w = modelMatrix * vec4( position, 1.0 ); vW = w.xyz; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uHot, uDark; uniform float uTime;
      varying vec3 vW;
      #include <fog_pars_fragment>
      ${NOISE_GLSL}
      void main() {
        vec2 p = vW.xz * 0.35;
        float n = fbm2( p + vec2( uTime * 0.12, uTime * 0.05 ) + fbm2( p * 1.7 - uTime * 0.08 ) );
        float cells = voronoi2( p * 1.6 + vec2( uTime * 0.1, 0.0 ) );
        float crust = smoothstep( 0.05, 0.16, cells ) * smoothstep( 0.35, 0.65, n );
        vec3 col = mix( uHot * 3.2, uDark * 0.5, crust );
        col = mix( col, vec3( 0.05, 0.02, 0.02 ), smoothstep( 0.6, 0.9, crust ) * 0.8 );
        gl_FragColor = vec4( col, 1.0 );
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

/** Stilize su/buz yüzeyi (yansıma yerine iki tonlu dalga bantları). */
export function createWaterMaterial(c1: THREE.ColorRepresentation, c2: THREE.ColorRepresentation, opacity = 0.85): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'water', fog: true, transparent: opacity < 1,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uC1: { value: new THREE.Color(c1) }, uC2: { value: new THREE.Color(c2) }, uOpacity: { value: opacity }, uTime: { value: 0 } }]),
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec3 vW;
      void main() { vec4 w = modelMatrix * vec4( position, 1.0 ); vW = w.xyz; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uC1, uC2; uniform float uOpacity, uTime;
      varying vec3 vW;
      #include <fog_pars_fragment>
      ${NOISE_GLSL}
      void main() {
        vec2 p = vW.xz * 0.12;
        float n = fbm2( p * 3.0 + vec2( uTime * 0.05, uTime * 0.03 ) );
        float band = smoothstep( 0.48, 0.5, fract( n * 5.0 ) ) * 0.5;
        vec3 col = mix( uC1, uC2, n ) + vec3( band * 0.4 );
        gl_FragColor = vec4( col, uOpacity );
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

/** Emissif düz materyal (neon tüpler, ışık panelleri) — bloom eşiğini aşar. */
export function createNeonMaterial(color: THREE.ColorRepresentation, intensity = 3): THREE.MeshBasicMaterial {
  const c = new THREE.Color(color).multiplyScalar(intensity);
  const m = new THREE.MeshBasicMaterial({ color: c, fog: true, toneMapped: false });
  m.name = 'neon';
  return m;
}

/** Enerji ışını / zincir şimşek (uzun ince plane, aT boyunca). */
export function createBeamMaterial(color: THREE.ColorRepresentation = 0x7ff3ff): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'beam', ...ADD, side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(color) }, uLife: { value: 1 }, uSeed: { value: 0 }, uTime: toonGlobals.uTime },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uLife, uSeed, uTime;
      varying vec2 vUv;
      ${NOISE_GLSL}
      void main() {
        float off = ( vnoise2( vec2( vUv.x * 9.0 + uSeed, floor( uTime * 30.0 ) ) ) - 0.5 ) * 0.6 * sin( vUv.x * 3.1416 );
        float d = abs( vUv.y - 0.5 - off );
        float core = smoothstep( 0.06, 0.0, d );
        float glow = smoothstep( 0.5, 0.0, d ) * 0.5;
        float a = ( core + glow ) * uLife;
        if ( a < 0.003 ) discard;
        gl_FragColor = vec4( mix( uColor, vec3( 1.0 ), core ) * ( 1.0 + core * 2.0 ), a );
      }`,
  });
}

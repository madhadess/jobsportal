import * as THREE from 'three';
import { NOISE_GLSL } from './noise';

export interface SkyOptions {
  top: THREE.ColorRepresentation;
  horizon: THREE.ColorRepresentation;
  bottom: THREE.ColorRepresentation;
  sunDir: THREE.Vector3;
  sunColor: THREE.ColorRepresentation;
  /** 0..1 yıldız yoğunluğu (gece temaları) */
  stars?: number;
  /** 0..1 anime bulut kapsaması */
  clouds?: number;
  cloudColor?: THREE.ColorRepresentation;
  cloudShade?: THREE.ColorRepresentation;
  /** Ufuk çizgisinde şehir/lav parıltısı */
  glow?: THREE.ColorRepresentation;
  glowAmt?: number;
  sunSize?: number;
  /** Aurora (buz teması) */
  aurora?: number;
}

/** Prosedürel anime gökyüzü kubbesi: gradyan, güneş/ay, yıldız, cel-shaded bulut, ufuk parıltısı, aurora. */
export function createSkyMaterial(o: SkyOptions): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'sky',
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(o.top) },
      uHorizon: { value: new THREE.Color(o.horizon) },
      uBottom: { value: new THREE.Color(o.bottom) },
      uSunDir: { value: o.sunDir.clone().normalize() },
      uSunColor: { value: new THREE.Color(o.sunColor) },
      uStars: { value: o.stars ?? 0 },
      uClouds: { value: o.clouds ?? 0 },
      uCloudColor: { value: new THREE.Color(o.cloudColor ?? 0xffffff) },
      uCloudShade: { value: new THREE.Color(o.cloudShade ?? 0x9aa6d8) },
      uGlow: { value: new THREE.Color(o.glow ?? 0x000000) },
      uGlowAmt: { value: o.glowAmt ?? 0 },
      uSunSize: { value: o.sunSize ?? 1 },
      uAurora: { value: o.aurora ?? 0 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize( position );
        vec4 p = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop, uHorizon, uBottom, uSunDir, uSunColor, uCloudColor, uCloudShade, uGlow;
      uniform float uStars, uClouds, uGlowAmt, uSunSize, uAurora, uTime;
      varying vec3 vDir;
      ${NOISE_GLSL}
      void main() {
        vec3 d = normalize( vDir );
        float h = d.y;
        vec3 col = h > 0.0 ? mix( uHorizon, uTop, pow( smoothstep( 0.0, 0.85, h ), 0.7 ) ) : mix( uHorizon, uBottom, smoothstep( 0.0, -0.35, h ) );
        // ufuk parıltısı (şehir ışıkları, lav)
        col += uGlow * uGlowAmt * exp( -abs( h ) * 9.0 );
        // güneş / ay
        float sd = max( dot( d, normalize( uSunDir ) ), 0.0 );
        float disc = smoothstep( 0.9994 - 0.0006 * uSunSize, 0.9997 - 0.0004 * uSunSize, sd );
        col += uSunColor * ( disc * 3.0 + pow( sd, 64.0 ) * 0.5 + pow( sd, 6.0 ) * 0.12 );
        // yıldızlar
        if ( uStars > 0.0 && h > -0.05 ) {
          vec3 sp = d * 220.0;
          vec3 cell = floor( sp );
          float r = hash13( cell );
          vec3 c = cell + 0.5 + ( vec3( hash13( cell + 1.3 ), hash13( cell + 2.7 ), hash13( cell + 4.1 ) ) - 0.5 ) * 0.7;
          float star = step( 0.985, r ) * smoothstep( 0.32, 0.0, length( sp - c ) );
          float tw = 0.6 + 0.4 * sin( uTime * ( 1.0 + r * 3.0 ) + r * 40.0 );
          col += vec3( 0.9, 0.92, 1.0 ) * star * tw * uStars * smoothstep( -0.05, 0.25, h );
        }
        // aurora
        if ( uAurora > 0.0 && h > 0.05 ) {
          vec2 ap = d.xz / ( d.y + 0.25 );
          float band = sin( ap.x * 1.5 + fbm2( ap * 0.6 + uTime * 0.03 ) * 4.0 ) * 0.5 + 0.5;
          float a = smoothstep( 0.6, 1.0, band ) * smoothstep( 0.05, 0.4, h ) * ( 1.0 - smoothstep( 0.5, 0.9, h ) );
          col += mix( vec3( 0.2, 1.0, 0.7 ), vec3( 0.6, 0.3, 1.0 ), fbm2( ap * 0.3 ) ) * a * uAurora * 0.6;
        }
        // cel-shaded bulutlar: düzlemsel izdüşüm + eşiklenmiş fbm, iki tonlu gölge
        if ( uClouds > 0.0 && h > -0.02 ) {
          vec2 cp = d.xz / ( max( d.y, 0.0 ) + 0.08 ) * 0.35 + vec2( uTime * 0.004, 0.0 );
          float n = fbm2( cp );
          float cov = 1.0 - uClouds * 0.75;
          float m = smoothstep( cov, cov + 0.03, n );
          float nl = fbm2( cp + normalize( uSunDir.xz ) * 0.06 );
          float lit = smoothstep( 0.0, 0.02, n - nl + 0.01 );
          vec3 cc = mix( uCloudShade, uCloudColor, lit );
          float fadeH = smoothstep( -0.02, 0.12, h );
          col = mix( col, cc, m * fadeH * 0.95 );
        }
        gl_FragColor = vec4( col, 1.0 );
        #include <colorspace_fragment>
      }`,
  });
}

export function createSky(o: SkyOptions, radius = 900): THREE.Mesh {
  const geo = new THREE.SphereGeometry(radius, 48, 24);
  const mesh = new THREE.Mesh(geo, createSkyMaterial(o));
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.name = 'sky';
  return mesh;
}

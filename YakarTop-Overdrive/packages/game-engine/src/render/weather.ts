import * as THREE from 'three';
import type { ArenaDef, ArenaTheme } from '@yt/shared';

/** Kamera çevresinde sarılan hava parçacıkları (yağmur, kar, kor, konfeti, bulut tozu). GPU'da hareket eder. */
export class Weather {
  readonly points: THREE.Points;
  private mat: THREE.ShaderMaterial;
  private time = 0;
  constructor(parent: THREE.Object3D, kind: ArenaTheme['weather'], def: ArenaDef, count = 2600) {
    const n = kind === 'rain' ? count : kind === 'snow' ? Math.round(count * 0.8) : kind === 'confetti' ? Math.round(count * 0.35) : Math.round(count * 0.4);
    const pos = new Float32Array(n * 3), seed = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos[i * 3] = Math.random(); pos[i * 3 + 1] = Math.random(); pos[i * 3 + 2] = Math.random(); seed[i] = Math.random(); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const cfg = {
      rain: { color: '#9fb6ff', speed: 22, size: 0.6, box: 30, drift: 0.2, kind: 0, blend: THREE.AdditiveBlending },
      snow: { color: '#ffffff', speed: 2.2, size: 0.14, box: 34, drift: 1.6, kind: 1, blend: THREE.NormalBlending },
      embers: { color: '#ff7a2a', speed: -1.6, size: 0.12, box: 34, drift: 1.2, kind: 2, blend: THREE.AdditiveBlending },
      clouds: { color: '#ffffff', speed: 0.3, size: 0.08, box: 40, drift: 2.5, kind: 1, blend: THREE.AdditiveBlending },
      confetti: { color: def.theme.accent, speed: 1.5, size: 0.16, box: 36, drift: 2.2, kind: 3, blend: THREE.NormalBlending },
      none: { color: '#000', speed: 0, size: 0, box: 1, drift: 0, kind: 0, blend: THREE.NormalBlending },
    }[kind];
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: cfg.blend,
      uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uBox: { value: cfg.box }, uSpeed: { value: cfg.speed }, uDrift: { value: cfg.drift }, uSize: { value: cfg.size }, uColor: { value: new THREE.Color(cfg.color) }, uKind: { value: cfg.kind }, uScale: { value: 600 } },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        uniform float uTime, uBox, uSpeed, uDrift, uSize, uScale, uKind; uniform vec3 uCam;
        varying float vSeed; varying float vFade;
        void main() {
          vSeed = aSeed;
          vec3 p = position * uBox;
          p.y -= uTime * uSpeed * ( 0.7 + aSeed * 0.6 );
          p.x += sin( uTime * 0.7 + aSeed * 30.0 ) * uDrift;
          p.z += cos( uTime * 0.5 + aSeed * 21.0 ) * uDrift;
          // kamera çevresinde sar
          vec3 rel = mod( p - uCam + uBox * 0.5, uBox ) - uBox * 0.5;
          vec3 w = uCam + rel;
          vFade = 1.0 - smoothstep( uBox * 0.3, uBox * 0.5, length( rel ) );
          vec4 mv = viewMatrix * vec4( w, 1.0 );
          gl_Position = projectionMatrix * mv;
          gl_PointSize = uSize * uScale / max( -mv.z, 0.5 ) * ( uKind == 0.0 ? 1.0 : 1.0 );
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uKind, uTime;
        varying float vSeed; varying float vFade;
        void main() {
          vec2 q = gl_PointCoord * 2.0 - 1.0;
          float a;
          vec3 col = uColor;
          if ( uKind < 0.5 ) a = smoothstep( 0.18, 0.0, abs( q.x ) ) * ( 1.0 - abs( q.y ) ) * 0.55; // yağmur çizgisi
          else if ( uKind < 1.5 ) a = smoothstep( 1.0, 0.3, length( q ) ) * 0.85;           // kar
          else if ( uKind < 2.5 ) { a = smoothstep( 1.0, 0.0, length( q ) ); col *= 1.5 + sin( uTime * 6.0 + vSeed * 40.0 ); } // kor
          else { float c = cos( uTime * 4.0 + vSeed * 50.0 ); a = step( abs( q.x ), abs( c ) ) * step( abs( q.y ), 0.6 ); col = vSeed < 0.33 ? vec3( 0.22, 0.71, 1.0 ) : vSeed < 0.66 ? vec3( 1.0, 0.3, 0.37 ) : vec3( 1.0, 0.82, 0.25 ); }
          a *= vFade;
          if ( a < 0.01 ) discard;
          gl_FragColor = vec4( col, a );
        }`,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 20;
    parent.add(this.points);
  }
  setViewportScale(px: number): void { this.mat.uniforms.uScale!.value = px; }
  update(dt: number, cam: THREE.Vector3): void {
    this.time += dt;
    this.mat.uniforms.uTime!.value = this.time;
    (this.mat.uniforms.uCam!.value as THREE.Vector3).copy(cam);
  }
}

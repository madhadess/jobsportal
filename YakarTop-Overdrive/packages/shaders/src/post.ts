import * as THREE from 'three';
import { NOISE_GLSL } from './noise';

/**
 * Hafif, özel son işleme hattı:
 *  sahne (HalfFloat, isteğe bağlı MSAA) → parlaklık eşiği → çift filtreli (dual-kawase) bloom zinciri →
 *  birleştirme (bloom, renk derecelendirme, vinyet, kromatik sapma, hız çizgileri, darbe flaşı, doygunluk, yumuşak ton eşleme)
 *  → ekran (sRGB).
 */

export interface PostSettings {
  bloom: boolean;
  bloomStrength: number;
  bloomThreshold: number;
  bloomRadius: number;
  /** 0 = MSAA yok */
  msaa: number;
  /** Render çözünürlüğü çarpanı (0.5..1) */
  renderScale: number;
  vignette: number;
  saturation: number;
  contrast: number;
  exposure: number;
  /** Hareket/sinematik efektler (hız çizgileri, kromatik sapma, ekran flaşı) — ayarlardan azaltılabilir */
  cinematic: number;
}

export const DEFAULT_POST: PostSettings = {
  bloom: true, bloomStrength: 0.85, bloomThreshold: 1.05, bloomRadius: 0.85, msaa: 4, renderScale: 1,
  vignette: 0.28, saturation: 1.1, contrast: 1.04, exposure: 1.0, cinematic: 1,
};

/** Oyun durumuna göre her karede ayarlanan dinamik efekt değerleri. */
export interface PostDynamic {
  /** 0..1 hız çizgisi yoğunluğu (şarjlı atış, ultimate, dash) */
  speedLines: number;
  speedCenter: THREE.Vector2;
  speedColor: THREE.Color;
  /** 0..1 kromatik sapma (darbe) */
  aberration: number;
  /** ekran flaşı */
  flash: number;
  flashColor: THREE.Color;
  /** 0..1 gri tonlama (elenmiş oyuncu / yavaş çekim) */
  desaturate: number;
  /** Ultimate sinematik: kenarlarda renkli çerçeve/odak */
  focus: number;
  focusColor: THREE.Color;
}

export function createPostDynamic(): PostDynamic {
  return { speedLines: 0, speedCenter: new THREE.Vector2(0.5, 0.5), speedColor: new THREE.Color(1, 1, 1), aberration: 0, flash: 0, flashColor: new THREE.Color(1, 1, 1), desaturate: 0, focus: 0, focusColor: new THREE.Color(1, 0.8, 0.3) };
}

const FS_VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;

function fsTriangle(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  return g;
}

export class PostPipeline {
  settings: PostSettings;
  readonly dyn = createPostDynamic();
  private sceneRT: THREE.WebGLRenderTarget;
  private bloomRTs: THREE.WebGLRenderTarget[] = [];
  private quad: THREE.Mesh;
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private scene = new THREE.Scene();
  private brightMat: THREE.ShaderMaterial;
  private downMat: THREE.ShaderMaterial;
  private upMat: THREE.ShaderMaterial;
  private compMat: THREE.ShaderMaterial;
  private w = 1; private h = 1;
  private time = 0;

  constructor(private renderer: THREE.WebGLRenderer, settings: Partial<PostSettings> = {}) {
    this.settings = { ...DEFAULT_POST, ...settings };
    this.sceneRT = this.makeSceneRT(1, 1);
    this.quad = new THREE.Mesh(fsTriangle());
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.brightMat = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uThreshold: { value: 1 }, uTexel: { value: new THREE.Vector2() } },
      vertexShader: FS_VERT, depthTest: false, depthWrite: false,
      fragmentShader: /* glsl */ `
        uniform sampler2D tSrc; uniform float uThreshold; uniform vec2 uTexel; varying vec2 vUv;
        void main() {
          vec3 c = texture2D( tSrc, vUv + uTexel * vec2( -0.5, -0.5 ) ).rgb + texture2D( tSrc, vUv + uTexel * vec2( 0.5, -0.5 ) ).rgb
                 + texture2D( tSrc, vUv + uTexel * vec2( -0.5, 0.5 ) ).rgb + texture2D( tSrc, vUv + uTexel * vec2( 0.5, 0.5 ) ).rgb;
          c *= 0.25;
          float br = max( c.r, max( c.g, c.b ) );
          // NaN/Inf tek bir piksel bile bulanıklık zinciriyle tüm ekrana yayılır: burada kes
          if ( !( br < 65000.0 ) || any( isnan( c ) ) ) { c = vec3( 0.0 ); br = 0.0; }
          float knee = uThreshold * 0.18; // dar diz: yalnızca gerçekten parlak (emisif/neon) yüzeyler parlar
          float soft = clamp( br - uThreshold + knee, 0.0, 2.0 * knee );
          soft = soft * soft / ( 4.0 * knee + 1e-4 );
          float contrib = max( soft, br - uThreshold ) / max( br, 1e-4 );
          gl_FragColor = vec4( min( c * contrib, vec3( 40.0 ) ), 1.0 );
        }`,
    });
    this.downMat = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } },
      vertexShader: FS_VERT, depthTest: false, depthWrite: false,
      fragmentShader: /* glsl */ `
        uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
        void main() {
          vec3 s = texture2D( tSrc, vUv ).rgb * 4.0;
          s += texture2D( tSrc, vUv + uTexel * vec2( -1.0, -1.0 ) ).rgb;
          s += texture2D( tSrc, vUv + uTexel * vec2( 1.0, -1.0 ) ).rgb;
          s += texture2D( tSrc, vUv + uTexel * vec2( -1.0, 1.0 ) ).rgb;
          s += texture2D( tSrc, vUv + uTexel * vec2( 1.0, 1.0 ) ).rgb;
          gl_FragColor = vec4( s / 8.0, 1.0 );
        }`,
    });
    this.upMat = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 1 } },
      vertexShader: FS_VERT, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true,
      fragmentShader: /* glsl */ `
        uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uRadius; varying vec2 vUv;
        void main() {
          vec2 o = uTexel * uRadius;
          vec3 s = texture2D( tSrc, vUv + vec2( -2.0 * o.x, 0.0 ) ).rgb;
          s += texture2D( tSrc, vUv + vec2( -o.x, o.y ) ).rgb * 2.0;
          s += texture2D( tSrc, vUv + vec2( 0.0, 2.0 * o.y ) ).rgb;
          s += texture2D( tSrc, vUv + vec2( o.x, o.y ) ).rgb * 2.0;
          s += texture2D( tSrc, vUv + vec2( 2.0 * o.x, 0.0 ) ).rgb;
          s += texture2D( tSrc, vUv + vec2( o.x, -o.y ) ).rgb * 2.0;
          s += texture2D( tSrc, vUv + vec2( 0.0, -2.0 * o.y ) ).rgb;
          s += texture2D( tSrc, vUv + vec2( -o.x, -o.y ) ).rgb * 2.0;
          gl_FragColor = vec4( s / 12.0, 1.0 );
        }`,
    });
    this.compMat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: null }, tBloom: { value: null }, uBloom: { value: 1 }, uHasBloom: { value: 1 },
        uVignette: { value: 0.3 }, uSat: { value: 1 }, uContrast: { value: 1 }, uExposure: { value: 1 },
        uSpeed: { value: 0 }, uSpeedCenter: { value: new THREE.Vector2(0.5, 0.5) }, uSpeedColor: { value: new THREE.Color() },
        uAberr: { value: 0 }, uFlash: { value: 0 }, uFlashColor: { value: new THREE.Color() }, uDesat: { value: 0 },
        uFocus: { value: 0 }, uFocusColor: { value: new THREE.Color() }, uTime: { value: 0 }, uAspect: { value: 1 },
      },
      vertexShader: FS_VERT, depthTest: false, depthWrite: false,
      fragmentShader: /* glsl */ `
        uniform sampler2D tScene, tBloom;
        uniform float uBloom, uHasBloom, uVignette, uSat, uContrast, uExposure, uSpeed, uAberr, uFlash, uDesat, uFocus, uTime, uAspect;
        uniform vec2 uSpeedCenter; uniform vec3 uSpeedColor, uFlashColor, uFocusColor;
        varying vec2 vUv;
        ${NOISE_GLSL}
        // Vurguları yumuşakça bastıran, orta tonları koruyan ton eşleme (cel renkleri bozulmasın)
        vec3 softClip( vec3 c ) {
          vec3 x = max( c, 0.0 );
          vec3 knee = vec3( 0.8 );
          vec3 over = max( x - knee, 0.0 );
          return min( x, knee ) + over / ( 1.0 + over / ( 1.0 - knee.x ) );
        }
        void main() {
          vec2 uv = vUv;
          vec2 dc = uv - 0.5;
          vec3 col;
          if ( uAberr > 0.001 ) {
            vec2 off = dc * uAberr * 0.012;
            col = vec3( texture2D( tScene, uv + off ).r, texture2D( tScene, uv ).g, texture2D( tScene, uv - off ).b );
          } else col = texture2D( tScene, uv ).rgb;
          if ( uHasBloom > 0.5 ) col += texture2D( tBloom, uv ).rgb * uBloom;
          col *= uExposure;
          // anime hız çizgileri (merkezden radyal, gürültüyle seyreltilmiş)
          if ( uSpeed > 0.001 ) {
            vec2 sd = uv - uSpeedCenter; sd.x *= uAspect;
            float ang = atan( sd.y, sd.x );
            float r = length( sd );
            float lines = vnoise2( vec2( ang * 150.0, floor( uTime * 24.0 ) * 3.7 ) );
            lines = smoothstep( 0.78, 0.94, lines );
            float mask = smoothstep( 0.32, 0.85, r ) * uSpeed;
            col = mix( col, uSpeedColor * 1.2, lines * mask * 0.5 );
          }
          col = softClip( col );
          float l = dot( col, vec3( 0.2126, 0.7152, 0.0722 ) );
          col = mix( vec3( l ), col, uSat * ( 1.0 - uDesat ) );
          col = ( col - 0.5 ) * uContrast + 0.5;
          // vinyet + ultimate odak çerçevesi
          float v = smoothstep( 0.85, 0.25, length( dc * vec2( uAspect, 1.0 ) * 0.8 ) );
          col *= mix( 1.0, v, uVignette );
          float fe = smoothstep( 0.3, 0.75, length( dc * vec2( 1.0, 1.2 ) ) );
          col = mix( col, col * 0.35 + uFocusColor * 0.25, fe * uFocus );
          col = mix( col, uFlashColor, uFlash );
          // ince film tanesi (bantlaşmayı kırar)
          col += ( hash12( uv * 1000.0 + uTime ) - 0.5 ) / 255.0;
          gl_FragColor = vec4( clamp( col, 0.0, 1.0 ), 1.0 );
          #include <colorspace_fragment>
        }`,
    });
  }

  private makeSceneRT(w: number, h: number): THREE.WebGLRenderTarget {
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: this.settings?.msaa ?? 0, depthBuffer: true, stencilBuffer: false });
    rt.texture.minFilter = THREE.LinearFilter; rt.texture.magFilter = THREE.LinearFilter; rt.texture.generateMipmaps = false;
    return rt;
  }

  setSize(w: number, h: number): void {
    const s = this.settings.renderScale;
    this.w = Math.max(2, Math.round(w * s)); this.h = Math.max(2, Math.round(h * s));
    this.sceneRT.dispose();
    this.sceneRT = this.makeSceneRT(this.w, this.h);
    for (const r of this.bloomRTs) r.dispose();
    this.bloomRTs = [];
    let bw = Math.max(1, this.w >> 1), bh = Math.max(1, this.h >> 1);
    for (let i = 0; i < 6; i++) {
      const rt = new THREE.WebGLRenderTarget(bw, bh, { type: THREE.HalfFloatType, depthBuffer: false });
      rt.texture.minFilter = THREE.LinearFilter; rt.texture.magFilter = THREE.LinearFilter; rt.texture.generateMipmaps = false;
      this.bloomRTs.push(rt);
      bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1);
    }
    this.compMat.uniforms.uAspect!.value = w / h;
  }

  /** Ayar değişikliği (MSAA / ölçek değişince hedefler yeniden oluşturulur). */
  apply(settings: Partial<PostSettings>, w: number, h: number): void {
    const prev = this.settings;
    this.settings = { ...this.settings, ...settings };
    if (prev.msaa !== this.settings.msaa || prev.renderScale !== this.settings.renderScale) this.setSize(w, h);
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
  }

  render(scene: THREE.Scene, camera: THREE.Camera, dt: number): void {
    const r = this.renderer;
    this.time += dt;
    const s = this.settings, d = this.dyn;
    const prevAuto = r.autoClear;
    r.setRenderTarget(this.sceneRT);
    r.autoClear = true;
    r.render(scene, camera);
    r.autoClear = false;
    const useBloom = s.bloom && s.bloomStrength > 0;
    if (useBloom) {
      const b = this.bloomRTs;
      this.brightMat.uniforms.tSrc!.value = this.sceneRT.texture;
      this.brightMat.uniforms.uThreshold!.value = s.bloomThreshold;
      (this.brightMat.uniforms.uTexel!.value as THREE.Vector2).set(1 / this.w, 1 / this.h);
      this.pass(this.brightMat, b[0]!);
      for (let i = 1; i < b.length; i++) {
        this.downMat.uniforms.tSrc!.value = b[i - 1]!.texture;
        (this.downMat.uniforms.uTexel!.value as THREE.Vector2).set(1 / b[i - 1]!.width, 1 / b[i - 1]!.height);
        this.pass(this.downMat, b[i]!);
      }
      this.upMat.uniforms.uRadius!.value = s.bloomRadius;
      for (let i = b.length - 1; i > 0; i--) {
        this.upMat.uniforms.tSrc!.value = b[i]!.texture;
        (this.upMat.uniforms.uTexel!.value as THREE.Vector2).set(1 / b[i]!.width, 1 / b[i]!.height);
        this.pass(this.upMat, b[i - 1]!);
      }
    }
    const u = this.compMat.uniforms;
    u.tScene!.value = this.sceneRT.texture;
    u.tBloom!.value = useBloom ? this.bloomRTs[0]!.texture : null;
    u.uHasBloom!.value = useBloom ? 1 : 0;
    u.uBloom!.value = s.bloomStrength;
    u.uVignette!.value = s.vignette;
    u.uSat!.value = s.saturation;
    u.uContrast!.value = s.contrast;
    u.uExposure!.value = s.exposure;
    const cin = s.cinematic;
    u.uSpeed!.value = d.speedLines * cin;
    (u.uSpeedCenter!.value as THREE.Vector2).copy(d.speedCenter);
    (u.uSpeedColor!.value as THREE.Color).copy(d.speedColor);
    u.uAberr!.value = d.aberration * cin;
    u.uFlash!.value = d.flash * (0.35 + 0.65 * cin);
    (u.uFlashColor!.value as THREE.Color).copy(d.flashColor);
    u.uDesat!.value = d.desaturate;
    u.uFocus!.value = d.focus * cin;
    (u.uFocusColor!.value as THREE.Color).copy(d.focusColor);
    u.uTime!.value = this.time;
    this.pass(this.compMat, null);
    r.autoClear = prevAuto;
  }

  dispose(): void {
    this.sceneRT.dispose();
    for (const b of this.bloomRTs) b.dispose();
    for (const m of [this.brightMat, this.downMat, this.upMat, this.compMat]) m.dispose();
    this.quad.geometry.dispose();
  }
}

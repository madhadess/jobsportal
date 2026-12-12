export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra';

export interface QualityPreset {
  level: QualityLevel;
  pixelRatioMax: number;
  renderScale: number;
  msaa: number;
  shadows: boolean;
  shadowMapSize: number;
  bloom: boolean;
  bloomStrength: number;
  outlines: boolean;
  /** 0..1.3 parçacık yoğunluğu */
  particles: number;
  maxParticles: number;
  decorDetail: number;
  weather: boolean;
  fxLights: number;
}

export const QUALITY_PRESETS: Record<QualityLevel, QualityPreset> = {
  low: { level: 'low', pixelRatioMax: 1, renderScale: 0.75, msaa: 0, shadows: false, shadowMapSize: 512, bloom: false, bloomStrength: 0, outlines: true, particles: 0.35, maxParticles: 2000, decorDetail: 0.3, weather: false, fxLights: 0 },
  medium: { level: 'medium', pixelRatioMax: 1, renderScale: 1, msaa: 2, shadows: true, shadowMapSize: 1024, bloom: true, bloomStrength: 0.7, outlines: true, particles: 0.65, maxParticles: 4000, decorDetail: 0.6, weather: true, fxLights: 2 },
  high: { level: 'high', pixelRatioMax: 1.5, renderScale: 1, msaa: 4, shadows: true, shadowMapSize: 2048, bloom: true, bloomStrength: 0.85, outlines: true, particles: 1, maxParticles: 6000, decorDetail: 1, weather: true, fxLights: 4 },
  ultra: { level: 'ultra', pixelRatioMax: 2, renderScale: 1, msaa: 4, shadows: true, shadowMapSize: 4096, bloom: true, bloomStrength: 0.9, outlines: true, particles: 1.25, maxParticles: 9000, decorDetail: 1, weather: true, fxLights: 4 },
};

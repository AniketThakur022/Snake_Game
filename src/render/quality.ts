import type { Quality } from '../core/progress';

export type QualityLevel = Exclude<Quality, 'auto'>;

export interface QualityPreset {
  level: QualityLevel;
  pixelRatio: number;
  msaa: number;
  shadows: boolean;
  shadowSize: number;
  bloom: boolean;
  post: boolean;
  reflections: boolean;
  reflectionScale: number;
  particles: number;
  sphere: [number, number];
  spacing: number;
  pointLights: boolean;
}

export const QUALITY_ORDER: readonly QualityLevel[] = ['low', 'medium', 'high', 'ultra'];

export function qualityPreset(level: QualityLevel, devicePixelRatio: number): QualityPreset {
  const dpr = Math.max(1, devicePixelRatio || 1);
  switch (level) {
    case 'low':
      return { level, pixelRatio: Math.min(dpr, 1), msaa: 0, shadows: false, shadowSize: 512, bloom: false, post: false, reflections: false, reflectionScale: 0, particles: 0.35, sphere: [10, 8], spacing: 0.34, pointLights: false };
    case 'medium':
      return { level, pixelRatio: Math.min(dpr, 1.5), msaa: 0, shadows: true, shadowSize: 1024, bloom: true, post: true, reflections: false, reflectionScale: 0, particles: 0.65, sphere: [14, 10], spacing: 0.28, pointLights: false };
    case 'high':
      return { level, pixelRatio: Math.min(dpr, 2), msaa: 4, shadows: true, shadowSize: 2048, bloom: true, post: true, reflections: true, reflectionScale: 0.5, particles: 1, sphere: [20, 14], spacing: 0.24, pointLights: true };
    case 'ultra':
      return { level, pixelRatio: Math.min(dpr, 2.5), msaa: 4, shadows: true, shadowSize: 4096, bloom: true, post: true, reflections: true, reflectionScale: 1, particles: 1.5, sphere: [28, 20], spacing: 0.2, pointLights: true };
  }
}

/** First guess before measuring frame times. */
export function autoQuality(): QualityLevel {
  const nav = globalThis.navigator;
  const touch = typeof nav !== 'undefined' && (nav.maxTouchPoints ?? 0) > 0;
  const small = typeof globalThis.innerWidth === 'number' && Math.min(globalThis.innerWidth, globalThis.innerHeight) < 600;
  const cores = nav?.hardwareConcurrency ?? 4;
  if (touch && small) return cores >= 8 ? 'medium' : 'low';
  if (cores <= 2) return 'medium';
  return 'high';
}

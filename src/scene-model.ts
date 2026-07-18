import { CHAPTERS } from "./cues";

export const HORIZON_RATIO = 0.68;
export const SUN_CONTACT_TIME = 360;
export const SUN_SUBMERGED_TIME = 470;
export const WATER_IMPULSE_LIFETIME = 5.5;
export const TRAIL_CAPTURE_DURATION = 10.5;
export const TRAIL_RETRACT_DURATION = 45;

export interface Point {
  x: number;
  y: number;
}

export interface SunGeometry extends Point {
  radius: number;
  visibleFraction: number;
}

export interface TrailGeometry {
  id: number;
  head: Point;
  path: readonly Point[];
  alpha: number;
}

export interface SceneGeometry {
  width: number;
  height: number;
  horizonY: number;
  sun: SunGeometry;
  trails: readonly TrailGeometry[];
}

export interface AfterglowState {
  strength: number;
  radiusScale: number;
  sinkProgress: number;
}

export type HitTarget =
  | { type: "sun" }
  | { type: "trail"; trailId: number }
  | { type: "water" }
  | { type: "sky" }
  | { type: "none" };

function clamp(value: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, value));
}

function mix(a: number, b: number, amount: number): number {
  return a + (b - a) * amount;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const x = clamp((value - edge0) / (edge1 - edge0));
  return x * x * (3 - 2 * x);
}

function cubicBezier(start: number, control1: number, control2: number, end: number, time: number): number {
  const inverse = 1 - time;
  return (
    inverse * inverse * inverse * start +
    3 * inverse * inverse * time * control1 +
    3 * inverse * time * time * control2 +
    time * time * time * end
  );
}

function trailTravel(time: number): number {
  const firstEnd = CHAPTERS[1].start;
  const secondEnd = CHAPTERS[2].start;
  const firstSpeed = 0.027;
  const secondSpeed = 0.043;
  const thirdSpeed = 0.014;
  if (time <= firstEnd) return time * firstSpeed;
  const firstDistance = firstEnd * firstSpeed;
  if (time <= secondEnd) return firstDistance + (time - firstEnd) * secondSpeed;
  return firstDistance + (secondEnd - firstEnd) * secondSpeed + (time - secondEnd) * thirdSpeed;
}

export function getHorizonY(height: number): number {
  return Math.max(1, height) * HORIZON_RATIO;
}

export function getSunGeometry(time: number, width: number, height: number): SunGeometry {
  const safeTime = Math.max(0, Number.isFinite(time) ? time : 0);
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const horizonY = getHorizonY(safeHeight);
  const progress = clamp(safeTime / SUN_SUBMERGED_TIME);
  const radiusProgress = smoothstep(0, SUN_SUBMERGED_TIME, safeTime);
  const radius = Math.min(safeWidth, safeHeight) * mix(0.105, 0.052, radiusProgress);
  const contactRadius =
    Math.min(safeWidth, safeHeight) *
    mix(0.105, 0.052, smoothstep(0, SUN_SUBMERGED_TIME, SUN_CONTACT_TIME));
  const openingY =
    safeWidth <= 760
      ? Math.max(radius + 50, Math.min(safeHeight * 0.2, safeHeight * 0.5 - radius - 170))
      : safeHeight * 0.2;
  const compactPortrait =
    smoothstep(680, 600, safeHeight) * smoothstep(500, 360, safeWidth);
  const startX = safeWidth * mix(0.33, 0.5, compactPortrait);
  const endX = safeWidth * mix(0.43, 0.6, compactPortrait);
  const contactX = safeWidth * mix(0.405, 0.575, compactPortrait);
  const contactY = horizonY - contactRadius;
  const endY = horizonY + Math.min(safeWidth, safeHeight) * 0.052;
  const contactProgress = SUN_CONTACT_TIME / SUN_SUBMERGED_TIME;
  const inverseContact = 1 - contactProgress;
  const coefficientA = 3 * inverseContact * inverseContact * contactProgress;
  const coefficientB = 3 * inverseContact * contactProgress * contactProgress;
  const coefficientC = contactProgress * contactProgress * contactProgress;
  const normalizedContactX = (contactX - startX) / (endX - startX);
  const normalizedContactY = (contactY - openingY) / (endY - openingY);
  const controlX1 = 0.35;
  const controlX2 = (normalizedContactX - coefficientC - coefficientA * controlX1) / coefficientB;
  const controlY1 = clamp(
    (normalizedContactY - coefficientC - coefficientB * 0.9) / coefficientA,
    0.12,
    0.65,
  );
  const controlY2 =
    (normalizedContactY - coefficientC - coefficientA * controlY1) / coefficientB;
  const x = cubicBezier(
    startX,
    mix(startX, endX, controlX1),
    mix(startX, endX, controlX2),
    endX,
    progress,
  );
  const y = cubicBezier(
    openingY,
    mix(openingY, endY, controlY1),
    mix(openingY, endY, controlY2),
    endY,
    progress,
  );
  const visibleFraction =
    safeTime >= SUN_SUBMERGED_TIME
      ? 0
      : clamp((horizonY - (y - radius)) / (radius * 2));
  return { x, y, radius, visibleFraction };
}

export function getTrailGeometries(time: number, width: number, height: number): TrailGeometry[] {
  const safeTime = Math.max(0, Number.isFinite(time) ? time : 0);
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const horizonY = getHorizonY(safeHeight);
  const distance = trailTravel(safeTime);
  const alpha = 1 - smoothstep(CHAPTERS[3].start, CHAPTERS[3].start + 23, safeTime);
  const length = mix(90, Math.min(210, safeWidth * 0.19), smoothstep(150, 340, safeTime));
  const trails: TrailGeometry[] = [];

  for (let id = 0; id < 4; id += 1) {
    const travel = (distance + id * 0.31) % 1.34;
    const headX = safeWidth * (travel - 0.17);
    const lane = (id - 1.5) * Math.min(16, safeHeight * 0.022);
    const headY = horizonY - Math.min(72, safeHeight * 0.095) + lane + Math.sin(safeTime * 0.25 + id) * 7;
    const path: Point[] = [];
    const samples = 26;
    for (let sample = 0; sample <= samples; sample += 1) {
      const t = sample / samples;
      const x = headX - length * (1 - t);
      const envelope = Math.sin(t * Math.PI);
      const y =
        headY +
        Math.sin(t * Math.PI * 1.35 + safeTime * 0.16 + id * 0.8) * envelope * 12 +
        (1 - t) * Math.sin(safeTime * 0.11 + id) * 4;
      path.push({ x, y });
    }
    trails.push({ id, head: { x: headX, y: headY }, path, alpha });
  }
  return trails;
}

export function getSceneGeometry(time: number, width: number, height: number): SceneGeometry {
  return {
    width,
    height,
    horizonY: getHorizonY(height),
    sun: getSunGeometry(time, width, height),
    trails: getTrailGeometries(time, width, height),
  };
}

export function hitTestScene(
  geometry: SceneGeometry,
  point: Point,
  pointerType: "mouse" | "touch" | "pen" = "mouse",
): HitTarget {
  const sunDistance = Math.hypot(point.x - geometry.sun.x, point.y - geometry.sun.y);
  const hitsVisibleSun =
    geometry.sun.visibleFraction > 0 &&
    point.y <= geometry.horizonY &&
    sunDistance <= geometry.sun.radius;
  if (hitsVisibleSun) return { type: "sun" };

  const trailPadding = pointerType === "touch" ? 36 : 24;
  let nearestTrail: { id: number; distance: number } | null = null;
  for (const trail of geometry.trails) {
    if (trail.alpha <= 0.08) continue;
    const distance = Math.hypot(point.x - trail.head.x, point.y - trail.head.y);
    if (distance <= trailPadding && (!nearestTrail || distance < nearestTrail.distance)) {
      nearestTrail = { id: trail.id, distance };
    }
  }
  if (nearestTrail) return { type: "trail", trailId: nearestTrail.id };
  if (point.y >= geometry.horizonY) return { type: "water" };
  if (point.x >= 0 && point.x <= geometry.width && point.y >= 0 && point.y < geometry.horizonY) {
    return { type: "sky" };
  }
  return { type: "none" };
}

export function waterImpulseStrength(age: number): number {
  if (age < 0 || age >= WATER_IMPULSE_LIFETIME) return 0;
  const progress = age / WATER_IMPULSE_LIFETIME;
  return (1 - smoothstep(0.18, 1, progress)) * smoothstep(0, 0.08, progress);
}

export function waterMotionEnergy(time: number): number {
  const safeTime = Math.max(0, Number.isFinite(time) ? time : 0);
  const secondStart = CHAPTERS[1].start;
  const thirdStart = CHAPTERS[2].start;
  const fourthStart = CHAPTERS[3].start;
  if (safeTime <= secondStart) return mix(1.58, 1.34, smoothstep(0, secondStart, safeTime));
  if (safeTime <= thirdStart) {
    return mix(1.34, 1.04, smoothstep(secondStart, thirdStart, safeTime));
  }
  if (safeTime <= fourthStart) {
    return mix(1.04, 0.76, smoothstep(thirdStart, fourthStart, safeTime));
  }
  if (safeTime <= 670) return mix(0.76, 0.34, smoothstep(fourthStart, 670, safeTime));
  return mix(0.34, 0.02, smoothstep(670, 710, safeTime));
}

export function getAfterglowState(time: number): AfterglowState {
  const safeTime = Math.max(0, Number.isFinite(time) ? time : 0);
  if (safeTime < 438) return { strength: 0, radiusScale: 0, sinkProgress: 0 };
  const arrival = smoothstep(438, SUN_SUBMERGED_TIME, safeTime);
  const preEchoFade = mix(1, 0.72, smoothstep(SUN_SUBMERGED_TIME, 570, safeTime));
  const sinkProgress = smoothstep(584, 710, safeTime);
  const baseStrength = safeTime <= 584 ? preEchoFade : 0.72 * (1 - sinkProgress);
  const echo = solarEchoStrength(safeTime);
  const strength = arrival * clamp(baseStrength + echo * 0.14);
  const radiusScale = arrival * clamp(
    safeTime <= 584
      ? mix(1, 0.78, smoothstep(SUN_SUBMERGED_TIME, 584, safeTime)) + echo * 0.08
      : mix(0.78, 0.025, sinkProgress),
  );
  return { strength, radiusScale, sinkProgress };
}

export function sunAfterglowStrength(time: number): number {
  if (time < SUN_SUBMERGED_TIME) return 1;
  return getAfterglowState(time).strength;
}

const STAR_ACTIVITY_KEYS = [
  [0, 0],
  [470, 0.015],
  [510, 0.055],
  [540, 0.13],
  [570, 0.23],
  [584, 0.17],
  [590, 0.075],
  [600, 0.22],
  [615, 0.12],
  [623, 0.075],
  [637, 0.17],
  [651, 0.115],
  [660, 0.155],
  [670, 0.075],
  [710, 0],
] as const;

export function starActivity(time: number): number {
  const safeTime = Math.max(0, Number.isFinite(time) ? time : 0);
  for (let index = 1; index < STAR_ACTIVITY_KEYS.length; index += 1) {
    const [endTime, endValue] = STAR_ACTIVITY_KEYS[index];
    if (safeTime > endTime) continue;
    const [startTime, startValue] = STAR_ACTIVITY_KEYS[index - 1];
    return mix(startValue, endValue, smoothstep(startTime, endTime, safeTime));
  }
  return 0;
}

export function solarEchoStrength(time: number): number {
  const rise = smoothstep(570, 574, time);
  const fall = 1 - smoothstep(584, 590, time);
  return rise * fall;
}

export function lateMotionStrength(time: number): number {
  return 1 - smoothstep(670, 710, time);
}

export function lateSceneDarkness(time: number): number {
  return smoothstep(620, 710, time);
}

export function trailSplitOscillation(age: number): number {
  if (age <= 0 || age >= TRAIL_CAPTURE_DURATION) return 0;
  const progress = age / TRAIL_CAPTURE_DURATION;
  const softStart = smoothstep(0, 0.055, progress);
  const softEnd = 1 - smoothstep(0.93, 1, progress);
  const damping = 1 - progress * 0.58;
  return Math.sin(progress * Math.PI * 3) * damping * softStart * softEnd;
}

export function trailTraceOpacity(sampleAge: number, crowding = 0): number {
  if (sampleAge < 0) return 0;
  const lifetime = TRAIL_RETRACT_DURATION / (1 + Math.max(0, crowding) * 0.24);
  return 1 - smoothstep(lifetime * 0.08, lifetime, sampleAge);
}

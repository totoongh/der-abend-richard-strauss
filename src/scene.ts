import { CHAPTERS } from "./cues";
import {
  TRAIL_CAPTURE_DURATION,
  TRAIL_RETRACT_DURATION,
  WATER_IMPULSE_LIFETIME,
  getAfterglowState,
  getSceneGeometry,
  hitTestScene,
  lateMotionStrength,
  lateSceneDarkness,
  solarEchoStrength,
  starActivity,
  sunAfterglowStrength,
  trailSplitOscillation,
  trailTraceOpacity,
  waterMotionEnergy,
  waterImpulseStrength,
  type HitTarget,
  type Point,
  type SceneGeometry,
  type TrailGeometry,
} from "./scene-model";

export interface PointerState extends Point {
  inside: boolean;
  isDown: boolean;
  inputType: "mouse" | "touch" | "pen";
}

export interface RenderState {
  time: number;
  duration: number;
  pointer: PointerState;
  reducedMotion: boolean;
  started: boolean;
  ambientTime: number;
}

interface WaterImpulse extends Point {
  startTime: number;
}

type SunImpulseKind = "heat" | "touch" | "love";

interface SunImpulse extends Point {
  startTime: number;
  kind: SunImpulseKind;
  seed: number;
}

interface TrailSample extends Point {
  time: number;
}

interface TrailEffect {
  trailId: number;
  startTime: number;
  lastSampleTime: number;
  seed: number;
  branchCount: number;
  branchSamples: TrailSample[][];
}

type RGB = readonly [number, number, number];

const PALETTES: readonly (readonly [RGB, RGB, RGB, RGB])[] = [
  [[50, 19, 58], [198, 70, 54], [244, 168, 79], [255, 226, 156]],
  [[21, 30, 67], [68, 61, 111], [190, 101, 116], [235, 201, 157]],
  [[11, 28, 61], [22, 73, 104], [53, 129, 143], [224, 189, 134]],
  [[7, 13, 38], [25, 26, 69], [61, 48, 91], [184, 157, 179]],
] as const;

function clamp(value: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const x = clamp((value - edge0) / (edge1 - edge0));
  return x * x * (3 - 2 * x);
}

function mix(a: number, b: number, amount: number): number {
  return a + (b - a) * amount;
}

function mixColor(a: RGB, b: RGB, amount: number, alpha = 1): string {
  const r = Math.round(mix(a[0], b[0], amount));
  const g = Math.round(mix(a[1], b[1], amount));
  const blue = Math.round(mix(a[2], b[2], amount));
  return `rgba(${r}, ${g}, ${blue}, ${alpha})`;
}

function hash(value: number): number {
  const result = Math.sin(value * 127.1) * 43758.5453;
  return result - Math.floor(result);
}

function animatedTime(time: number): number {
  if (time <= 670) return time;
  const delta = Math.min(40, time - 670);
  return 670 + delta - (delta * delta) / 80;
}

function chapterAt(time: number): { index: number; local: number } {
  let index = 0;
  for (let i = CHAPTERS.length - 1; i >= 0; i -= 1) {
    if (time >= CHAPTERS[i].start) {
      index = i;
      break;
    }
  }
  const nextStart = CHAPTERS[index + 1]?.start ?? 710.02;
  return {
    index,
    local: clamp((time - CHAPTERS[index].start) / (nextStart - CHAPTERS[index].start)),
  };
}

function tracePath(ctx: CanvasRenderingContext2D, points: readonly Point[]): void {
  if (points.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) {
    ctx.lineTo(points[index].x, points[index].y);
  }
}

export class EveningScene {
  private readonly context: CanvasRenderingContext2D;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private interactionEnabled = false;
  private lastGeometry: SceneGeometry = getSceneGeometry(0, 1, 1);
  private waterHover = 0;
  private waterPhaseOffset = 0;
  private introWaterPhase = 0;
  private wasStarted = false;
  private readonly waterImpulses: WaterImpulse[] = [];
  private readonly sunImpulses: SunImpulse[] = [];
  private readonly trailEffects: TrailEffect[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Canvas 2D wird von diesem Browser nicht unterstützt.");
    this.context = context;
    this.resize();
  }

  resize(): void {
    const bounds = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, bounds.width);
    this.height = Math.max(1, bounds.height);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  setInteractionEnabled(enabled: boolean): void {
    this.interactionEnabled = enabled;
    if (!enabled) this.clearInteractionEffects();
  }

  clearInteractionEffects(): void {
    this.waterImpulses.length = 0;
    this.sunImpulses.length = 0;
    this.trailEffects.length = 0;
    this.waterHover = 0;
  }

  activate(point: Point, inputType: PointerState["inputType"], time: number): HitTarget {
    if (!this.interactionEnabled) return { type: "none" };
    const geometry = getSceneGeometry(time, this.width, this.height);
    const target = hitTestScene(geometry, point, inputType);

    if (target.type === "sun") {
      this.addSunImpulse(point, time);
    } else if (target.type === "trail") {
      const trail = geometry.trails.find((candidate) => candidate.id === target.trailId);
      if (trail) this.addTrailEffect(trail, time);
    } else if (target.type === "water") {
      this.waterImpulses.push({ ...point, startTime: time });
      if (this.waterImpulses.length > 8) this.waterImpulses.shift();
    }
    return target;
  }

  render(state: RenderState): void {
    this.lastGeometry = getSceneGeometry(state.time, this.width, this.height);
    this.pruneEffects(state.time);
    this.updateTrailSamples(state.time, this.lastGeometry);

    const hoverTarget =
      this.interactionEnabled && state.pointer.inside
        ? hitTestScene(this.lastGeometry, state.pointer, state.pointer.inputType)
        : ({ type: "none" } as HitTarget);
    const waterTarget = hoverTarget.type === "water" && state.pointer.inputType !== "touch" ? 1 : 0;
    const hoverRate = waterTarget > this.waterHover ? 0.12 : 0.055;
    this.waterHover += (waterTarget - this.waterHover) * hoverRate;

    const { index, local } = chapterAt(state.time);
    const transition = smoothstep(0.72, 1, local);
    const palette = PALETTES[index];
    const nextPalette = PALETTES[Math.min(index + 1, PALETTES.length - 1)];
    const colors = palette.map((color, colorIndex) =>
      mixColor(color, nextPalette[colorIndex], transition),
    );
    const globalProgress = clamp(state.time / state.duration);
    const timelineMotion = animatedTime(state.time);
    const motionTime = state.reducedMotion ? timelineMotion * 0.08 : timelineMotion;
    const introMotionTime = state.reducedMotion ? state.ambientTime * 0.08 : state.ambientTime;
    let waterMotionTime: number;
    if (!state.started) {
      this.introWaterPhase = introMotionTime;
      this.wasStarted = false;
      waterMotionTime = introMotionTime;
    } else {
      if (!this.wasStarted) this.waterPhaseOffset = this.introWaterPhase - motionTime;
      this.wasStarted = true;
      waterMotionTime = motionTime + this.waterPhaseOffset;
    }

    this.drawSky(colors, globalProgress, state.time);
    if (state.started) {
      this.drawAfterglow(state);
      this.drawSun(colors, state);
      this.drawAtmosphere(colors, motionTime, index, local, state.reducedMotion);
      this.drawHeat(state, hoverTarget);
      this.drawTrails(colors, state.time, this.lastGeometry, state.reducedMotion);
      this.drawNight(colors, state, globalProgress);
    }
    this.drawWater(colors, state, hoverTarget, waterMotionTime);
    this.drawVignette();
  }

  private addSunImpulse(point: Point, time: number): void {
    const kind: SunImpulseKind =
      time < CHAPTERS[1].start ? "heat" : time < CHAPTERS[2].start ? "touch" : "love";
    this.sunImpulses.push({ ...point, startTime: time, kind, seed: time * 17.3 + point.x * 0.07 });
    if (this.sunImpulses.length > 7) this.sunImpulses.shift();
  }

  private addTrailEffect(trail: TrailGeometry, time: number): void {
    const seed = time * 0.37 + trail.id * 11;
    const branchCount = 3 + Math.floor(hash(seed) * 3);
    this.trailEffects.push({
      trailId: trail.id,
      startTime: time,
      lastSampleTime: time,
      seed,
      branchCount,
      branchSamples: Array.from({ length: branchCount }, () => [
        { x: trail.head.x, y: trail.head.y, time },
      ]),
    });
    if (this.trailEffects.length > 8) this.trailEffects.shift();
  }

  private pruneEffects(time: number): void {
    for (let index = this.waterImpulses.length - 1; index >= 0; index -= 1) {
      const age = time - this.waterImpulses[index].startTime;
      if (age < 0 || age >= WATER_IMPULSE_LIFETIME) this.waterImpulses.splice(index, 1);
    }
    for (let index = this.sunImpulses.length - 1; index >= 0; index -= 1) {
      const impulse = this.sunImpulses[index];
      const age = time - impulse.startTime;
      const lifetime = impulse.kind === "heat" ? 4.2 : impulse.kind === "touch" ? 1.7 : 3.4;
      if (age < 0 || age >= lifetime) this.sunImpulses.splice(index, 1);
    }
    const trailLifetime = TRAIL_CAPTURE_DURATION + TRAIL_RETRACT_DURATION;
    for (let index = this.trailEffects.length - 1; index >= 0; index -= 1) {
      const age = time - this.trailEffects[index].startTime;
      if (age < 0 || age >= trailLifetime) this.trailEffects.splice(index, 1);
    }
  }

  private updateTrailSamples(time: number, geometry: SceneGeometry): void {
    for (const effect of this.trailEffects) {
      const age = time - effect.startTime;
      if (age < 0 || age > TRAIL_CAPTURE_DURATION || time - effect.lastSampleTime < 0.11) continue;
      const trail = geometry.trails.find((candidate) => candidate.id === effect.trailId);
      if (!trail) continue;

      const anchorIndex = Math.min(
        trail.path.length - 2,
        Math.max(1, Math.floor(trail.path.length * 0.96)),
      );
      const anchor = trail.path[anchorIndex];
      const previousPathPoint = trail.path[anchorIndex - 1];
      const nextPathPoint = trail.path[anchorIndex + 1];
      const tangentX = nextPathPoint.x - previousPathPoint.x;
      const tangentY = nextPathPoint.y - previousPathPoint.y;
      const tangentLength = Math.max(0.001, Math.hypot(tangentX, tangentY));
      const normalX = -tangentY / tangentLength;
      const normalY = tangentX / tangentLength;
      const oscillation = trailSplitOscillation(age);
      const branchEnvelope = Math.sin((anchorIndex / Math.max(1, trail.path.length - 1)) * Math.PI);
      const birth = smoothstep(0, 0.7, age);

      for (let branch = 0; branch < effect.branchCount; branch += 1) {
        const direction = branch - (effect.branchCount - 1) * 0.5;
        const separation =
          direction * (8 + Math.abs(direction) * 1.4) * branchEnvelope * oscillation * birth +
          Math.sin(anchorIndex * 0.35 + age * 1.8 + branch + effect.seed) *
            2.8 * branchEnvelope * Math.abs(oscillation) * birth;
        const sample = {
          x: anchor.x + normalX * separation,
          y: anchor.y + normalY * separation,
          time,
        };
        const branchSamples = effect.branchSamples[branch];
        const previous = branchSamples.at(-1);
        if (!previous || Math.hypot(previous.x - sample.x, previous.y - sample.y) >= 1.2) {
          branchSamples.push(sample);
        }
      }
      effect.lastSampleTime = time;
    }
  }

  private drawSky(colors: string[], progress: number, time: number): void {
    const { context: ctx, width, height } = this;
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, colors[0]);
    gradient.addColorStop(0.5, colors[1]);
    gradient.addColorStop(0.74, colors[2]);
    gradient.addColorStop(1, mixColor([9, 18, 42], [4, 10, 28], progress));
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    const dusk = ctx.createRadialGradient(
      width * 0.46,
      height * 0.62,
      0,
      width * 0.5,
      height * 0.62,
      Math.max(width, height) * 0.65,
    );
    const duskStrength = 1 - smoothstep(0.5, 0.92, progress);
    dusk.addColorStop(0, `rgba(255, 126, 67, ${0.2 * duskStrength})`);
    dusk.addColorStop(1, "rgba(20, 12, 40, 0)");
    ctx.fillStyle = dusk;
    ctx.fillRect(0, 0, width, height);

    const darkness = lateSceneDarkness(time);
    if (darkness > 0) {
      const nightFall = ctx.createLinearGradient(0, 0, 0, height);
      nightFall.addColorStop(0, `rgba(2, 6, 24, ${0.42 * darkness})`);
      nightFall.addColorStop(0.72, `rgba(3, 9, 31, ${0.5 * darkness})`);
      nightFall.addColorStop(1, `rgba(2, 7, 25, ${0.56 * darkness})`);
      ctx.fillStyle = nightFall;
      ctx.fillRect(0, 0, width, height);
    }

    const horizonExtinction = smoothstep(650, 710, time);
    if (horizonExtinction > 0) {
      const sunX = this.lastGeometry.sun.x;
      const cooling = ctx.createRadialGradient(
        sunX,
        height * 0.68,
        0,
        sunX,
        height * 0.68,
        Math.max(width, height) * 0.5,
      );
      cooling.addColorStop(0, `rgba(2, 8, 30, ${horizonExtinction})`);
      cooling.addColorStop(0.4, `rgba(3, 9, 31, ${0.82 * horizonExtinction})`);
      cooling.addColorStop(0.78, `rgba(3, 8, 28, ${0.28 * horizonExtinction})`);
      cooling.addColorStop(1, "rgba(3, 8, 28, 0)");
      ctx.fillStyle = cooling;
      ctx.fillRect(0, 0, width, height);
    }
  }

  private drawAfterglow(state: RenderState): void {
    if (state.time < 438) return;
    const { context: ctx } = this;
    const { sun, horizonY } = this.lastGeometry;
    const afterglow = getAfterglowState(state.time);
    const echo = solarEchoStrength(state.time);
    if (afterglow.strength <= 0) return;

    const baseRadius = Math.max(90, sun.radius * 3.6);
    const glowRadius = baseRadius * afterglow.radiusScale;
    const centerY = horizonY + baseRadius * 0.075 * afterglow.sinkProgress;
    const roundedArrival = mix(0.76, 0.28, smoothstep(438, 535, state.time));
    const verticalScale = mix(roundedArrival, 0.17, afterglow.sinkProgress);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, this.width, horizonY);
    ctx.clip();
    ctx.globalCompositeOperation = "screen";
    ctx.translate(sun.x, centerY);
    ctx.scale(1, verticalScale);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, glowRadius);
    glow.addColorStop(0, `rgba(255, 192, 116, ${0.3 * afterglow.strength})`);
    glow.addColorStop(0.34, `rgba(230, 111, 91, ${0.15 * afterglow.strength})`);
    glow.addColorStop(1, "rgba(104, 73, 118, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, glowRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (echo <= 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, this.width, horizonY);
    ctx.clip();
    ctx.globalCompositeOperation = "screen";
    const pulse = state.reducedMotion ? 0.74 : 0.7 + Math.sin((state.time - 570) * 3.4) * 0.1;
    const rayOriginY = horizonY + 3;
    const rayCount = 9;
    for (let ray = 0; ray < rayCount; ray += 1) {
      const spread = ray / (rayCount - 1);
      const angle = mix(-Math.PI * 0.91, -Math.PI * 0.09, spread);
      const length = mix(30, 96, hash(ray + 91)) * echo;
      const startDistance = mix(3, 9, hash(ray + 18));
      const startX = sun.x + Math.cos(angle) * startDistance;
      const startY = rayOriginY + Math.sin(angle) * startDistance;
      const endX = sun.x + Math.cos(angle) * length;
      const endY = rayOriginY + Math.sin(angle) * length;
      const bend = (hash(ray + 62) - 0.5) * 5;
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.quadraticCurveTo(
        mix(startX, endX, 0.54) - Math.sin(angle) * bend,
        mix(startY, endY, 0.54) + Math.cos(angle) * bend,
        endX,
        endY,
      );
      ctx.strokeStyle = ray % 3 === 0 ? "rgba(255, 222, 164, 1)" : "rgba(236, 142, 119, 1)";
      ctx.globalAlpha = echo * pulse * mix(0.035, 0.095, hash(ray + 74));
      ctx.lineWidth = mix(0.45, 0.82, hash(ray + 26));
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawSun(colors: string[], state: RenderState): void {
    const { context: ctx } = this;
    const { sun, horizonY } = this.lastGeometry;
    if (sun.visibleFraction <= 0) return;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, this.width, horizonY);
    ctx.clip();
    ctx.globalCompositeOperation = "screen";
    ctx.filter = `blur(${Math.max(12, sun.radius * 0.35)}px)`;
    const haloStrength = smoothstep(0, 0.34, sun.visibleFraction);
    const glow = ctx.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, sun.radius * 3.2);
    glow.addColorStop(0, `rgba(255, 232, 167, ${0.8 * haloStrength})`);
    glow.addColorStop(0.28, `rgba(255, 129, 71, ${0.36 * haloStrength})`);
    glow.addColorStop(1, "rgba(255, 85, 65, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(sun.x, sun.y, sun.radius * 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.filter = "none";
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 0.96;
    ctx.fillStyle = colors[3];
    ctx.beginPath();
    ctx.arc(sun.x, sun.y, sun.radius, 0, Math.PI * 2);
    ctx.fill();

    this.drawSunSurfaceEffects(state, sun);
    ctx.restore();
  }

  private drawSunSurfaceEffects(state: RenderState, sun: SceneGeometry["sun"]): void {
    const ctx = this.context;
    for (const impulse of this.sunImpulses) {
      const age = state.time - impulse.startTime;
      const lifetime = impulse.kind === "heat" ? 4.2 : impulse.kind === "touch" ? 1.7 : 3.4;
      if (age < 0 || age >= lifetime) continue;
      const progress = clamp(age / lifetime);
      const fade = 1 - smoothstep(0.5, 1, progress);
      const pulse = state.reducedMotion ? 0.82 : 0.78 + Math.sin(age * 8.2) * 0.12;
      const radius =
        impulse.kind === "heat"
          ? sun.radius * (0.13 + progress * 0.5)
          : impulse.kind === "touch"
            ? sun.radius * (0.07 + Math.sin(progress * Math.PI) * 0.14)
            : sun.radius * (0.06 + progress * 0.18);

      ctx.save();
      ctx.beginPath();
      ctx.arc(sun.x, sun.y, sun.radius, 0, Math.PI * 2);
      ctx.clip();
      ctx.globalCompositeOperation = impulse.kind === "touch" ? "source-over" : "screen";
      const bloom = ctx.createRadialGradient(
        impulse.x,
        impulse.y - (impulse.kind === "heat" ? progress * sun.radius * 0.18 : 0),
        0,
        impulse.x,
        impulse.y - (impulse.kind === "heat" ? progress * sun.radius * 0.18 : 0),
        radius,
      );
      if (impulse.kind === "heat") {
        bloom.addColorStop(0, `rgba(255, 252, 218, ${0.72 * fade * pulse})`);
        bloom.addColorStop(0.28, `rgba(255, 193, 71, ${0.58 * fade})`);
        bloom.addColorStop(0.7, `rgba(255, 90, 43, ${0.36 * fade})`);
        bloom.addColorStop(1, "rgba(255, 78, 42, 0)");
      } else if (impulse.kind === "touch") {
        bloom.addColorStop(0, `rgba(255, 247, 216, ${0.32 * fade * pulse})`);
        bloom.addColorStop(0.42, `rgba(239, 174, 139, ${0.16 * fade})`);
        bloom.addColorStop(1, "rgba(206, 126, 116, 0)");
      } else {
        bloom.addColorStop(0, `rgba(255, 244, 219, ${0.52 * fade})`);
        bloom.addColorStop(0.35, `rgba(255, 164, 169, ${0.32 * fade})`);
        bloom.addColorStop(1, "rgba(222, 99, 146, 0)");
      }
      ctx.fillStyle = bloom;
      ctx.fillRect(sun.x - sun.radius, sun.y - sun.radius, sun.radius * 2, sun.radius * 2);

      if (impulse.kind === "heat") {
        for (let cell = 0; cell < 7; cell += 1) {
          const angle = hash(impulse.seed + cell) * Math.PI * 2 + age * 0.55;
          const distance = radius * mix(0.22, 0.82, hash(cell + impulse.seed * 3));
          const cellRadius = radius * mix(0.035, 0.11, hash(cell * 5 + impulse.seed));
          ctx.globalCompositeOperation = cell % 2 === 0 ? "screen" : "source-over";
          ctx.globalAlpha = fade * mix(0.14, 0.4, hash(cell + 7));
          ctx.fillStyle = cell % 3 === 0 ? "#fff5c2" : "#ff8b4a";
          ctx.beginPath();
          ctx.arc(
            impulse.x + Math.cos(angle) * distance,
            impulse.y - progress * sun.radius * 0.16 + Math.sin(angle) * distance * 0.65,
            cellRadius,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      }
      ctx.restore();

      if (impulse.kind === "love") this.drawLoveSparks(impulse, state, progress, fade);
    }
  }

  private drawLoveSparks(
    impulse: SunImpulse,
    state: RenderState,
    progress: number,
    fade: number,
  ): void {
    const ctx = this.context;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, this.width, this.lastGeometry.horizonY);
    ctx.clip();
    ctx.globalCompositeOperation = "screen";
    const sparkCount = state.reducedMotion ? 7 : 15;
    for (let spark = 0; spark < sparkCount; spark += 1) {
      const angle = mix(-Math.PI * 0.95, Math.PI * 0.95, hash(impulse.seed + spark * 7));
      const speed = mix(24, 86, hash(impulse.seed + spark * 13));
      const curl = (hash(impulse.seed + spark * 19) - 0.5) * 28;
      const x = impulse.x + Math.cos(angle) * speed * progress + curl * progress * progress;
      const y =
        impulse.y +
        Math.sin(angle) * speed * progress +
        mix(5, 34, hash(impulse.seed + spark * 23)) * progress * progress;
      ctx.fillStyle = spark % 4 === 0 ? "rgba(255, 232, 183, 1)" : "rgba(255, 150, 173, 1)";
      ctx.globalAlpha = fade * mix(0.25, 0.68, hash(impulse.seed + spark * 29));
      ctx.beginPath();
      ctx.arc(x, y, mix(0.7, 1.8, hash(impulse.seed + spark * 31)), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawAtmosphere(
    colors: string[],
    time: number,
    chapter: number,
    local: number,
    reducedMotion: boolean,
  ): void {
    const { context: ctx, width, height } = this;
    const count = reducedMotion ? 24 : Math.round(Math.min(82, width / 15));
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (let i = 0; i < count; i += 1) {
      const seed = hash(i + 4);
      const speed = mix(0.002, 0.009, hash(i + 19)) * (chapter === 1 ? 1.45 : 1);
      const x = (hash(i * 3 + 9) + time * speed) % 1;
      const y = hash(i * 8 + 2) * 0.76;
      const size = mix(0.5, 2.2, seed) * (chapter >= 2 ? 0.75 : 1.05);
      ctx.globalAlpha = mix(0.04, 0.2, hash(i + 44)) * (0.75 + local * 0.25);
      ctx.fillStyle = colors[i % 5 === 0 ? 3 : 2];
      ctx.beginPath();
      ctx.arc(x * width, y * height, size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawHeat(state: RenderState, hoverTarget: HitTarget): void {
    const { context: ctx, width, height } = this;
    const horizonY = this.lastGeometry.horizonY;
    const ambient = 1 - smoothstep(140, CHAPTERS[1].start, state.time);
    const heatImpulses = this.sunImpulses.filter((impulse) => impulse.kind === "heat");
    if (ambient <= 0 && heatImpulses.length === 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, horizonY);
    ctx.clip();
    ctx.globalCompositeOperation = "screen";

    if (ambient > 0) {
      const count = state.reducedMotion ? 8 : Math.min(24, Math.round(width / 70));
      for (let index = 0; index < count; index += 1) {
        const drift = state.reducedMotion ? hash(index + 41) : (hash(index + 41) + state.time * 0.012) % 1;
        const rise = Math.pow(drift, 0.72);
        const x =
          hash(index * 8 + 2) * width +
          Math.sin(state.time * 0.32 + index * 1.7) * mix(5, 18, hash(index + 9));
        const y = horizonY - 5 - rise * mix(42, 118, hash(index + 20));
        const radius = mix(8, 25, hash(index + 31)) * (0.72 + rise * 0.55);
        const life = Math.sin(Math.PI * drift);

        ctx.save();
        ctx.translate(x, y);
        ctx.scale(mix(1.3, 2.5, hash(index + 15)), mix(0.42, 0.78, hash(index + 4)));
        const vapor = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
        vapor.addColorStop(0, `rgba(255, 229, 190, ${0.08 * ambient * life})`);
        vapor.addColorStop(0.46, `rgba(255, 164, 112, ${0.038 * ambient * life})`);
        vapor.addColorStop(1, "rgba(255, 153, 105, 0)");
        ctx.fillStyle = vapor;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    if (
      this.interactionEnabled &&
      state.pointer.inside &&
      state.pointer.inputType !== "touch" &&
      (hoverTarget.type === "sky" || hoverTarget.type === "sun") &&
      ambient > 0
    ) {
      const baseRadius = Math.min(width, height) * 0.1;
      const { sun } = this.lastGeometry;
      const distanceToSun = Math.hypot(state.pointer.x - sun.x, state.pointer.y - sun.y);
      const distanceToEdge = Math.max(0, distanceToSun - sun.radius);
      const nearSun = sun.visibleFraction > 0 && distanceToEdge <= baseRadius * 1.8;
      const lensRadius = nearSun ? Math.max(baseRadius, distanceToEdge + 18) : baseRadius;
      const lens = ctx.createRadialGradient(
        state.pointer.x,
        state.pointer.y,
        0,
        state.pointer.x,
        state.pointer.y,
        lensRadius,
      );
      lens.addColorStop(0, `rgba(255, 221, 173, ${0.12 * ambient})`);
      lens.addColorStop(0.72, `rgba(255, 138, 86, ${0.055 * ambient})`);
      lens.addColorStop(1, "rgba(255, 138, 86, 0)");
      ctx.fillStyle = lens;
      ctx.fillRect(0, 0, width, height);
    }

    for (const impulse of heatImpulses) {
      const age = state.time - impulse.startTime;
      if (age < 0 || age >= 4.2) continue;
      const progress = clamp(age / 4.2);
      const fade = 1 - smoothstep(0.45, 1, progress);
      const localHeat = 1 - state.time / state.duration * 0.48;
      const lensRadius = 24 + progress * 86;
      const lens = ctx.createRadialGradient(
        impulse.x,
        impulse.y - progress * 32,
        0,
        impulse.x,
        impulse.y - progress * 32,
        lensRadius,
      );
      lens.addColorStop(0, `rgba(255, 236, 184, ${0.13 * fade * localHeat})`);
      lens.addColorStop(0.45, `rgba(255, 127, 72, ${0.075 * fade * localHeat})`);
      lens.addColorStop(1, "rgba(255, 98, 58, 0)");
      ctx.fillStyle = lens;
      ctx.fillRect(0, 0, width, horizonY);

      const strandCount = state.reducedMotion ? 3 : 7;
      for (let strand = 0; strand < strandCount; strand += 1) {
        const spread = strand - (strandCount - 1) * 0.5;
        const sway = Math.sin(age * 2.7 + strand * 1.3) * (4 + progress * 8);
        const lift = 34 + progress * 88 + hash(strand + impulse.startTime) * 22;
        ctx.beginPath();
        ctx.moveTo(impulse.x + spread * 2.5, impulse.y + 2);
        ctx.bezierCurveTo(
          impulse.x + spread * 5 + sway,
          impulse.y - lift * 0.32,
          impulse.x - spread * 7 - sway * 0.55,
          impulse.y - lift * 0.68,
          impulse.x + sway * 0.35,
          impulse.y - lift,
        );
        ctx.strokeStyle = strand % 2 === 0 ? "rgba(255, 231, 181, 0.34)" : "rgba(255, 118, 70, 0.3)";
        ctx.globalAlpha = fade * localHeat * mix(0.16, 0.34, hash(strand + 12));
        ctx.lineWidth = mix(0.7, 1.7, hash(strand + 18));
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawTrails(
    colors: string[],
    time: number,
    geometry: SceneGeometry,
    reducedMotion: boolean,
  ): void {
    const { context: ctx } = this;
    if (geometry.trails.every((trail) => trail.alpha <= 0) && this.trailEffects.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.lineCap = "round";

    for (const trail of geometry.trails) {
      if (trail.alpha <= 0) continue;
      const tail = trail.path[0];
      const gradient = ctx.createLinearGradient(tail.x, tail.y, trail.head.x, trail.head.y);
      gradient.addColorStop(0, "rgba(255, 190, 123, 0)");
      gradient.addColorStop(0.66, colors[2]);
      gradient.addColorStop(1, colors[3]);
      tracePath(ctx, trail.path);
      ctx.strokeStyle = gradient;
      ctx.globalAlpha = trail.alpha * 0.52;
      ctx.lineWidth = trail.id % 2 === 0 ? 1.6 : 1;
      ctx.stroke();
      ctx.fillStyle = colors[3];
      ctx.globalAlpha = trail.alpha * 0.72;
      ctx.beginPath();
      ctx.arc(trail.head.x, trail.head.y, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const effect of this.trailEffects) {
      const age = time - effect.startTime;
      const crowding = Math.max(0, this.trailEffects.length - 3);
      for (let branch = 0; branch < effect.branchCount; branch += 1) {
        const samples = effect.branchSamples[branch];
        if (samples.length <= 1) continue;
        for (let sampleIndex = 1; sampleIndex < samples.length; sampleIndex += 1) {
          const previous = samples[sampleIndex - 1];
          const current = samples[sampleIndex];
          const sampleAge = time - (previous.time + current.time) * 0.5;
          const opacity = trailTraceOpacity(sampleAge, crowding);
          if (opacity <= 0.003) continue;
          ctx.beginPath();
          ctx.moveTo(previous.x, previous.y);
          ctx.quadraticCurveTo(
            (previous.x + current.x) * 0.5,
            (previous.y + current.y) * 0.5,
            current.x,
            current.y,
          );
          ctx.strokeStyle = branch % 2 === 0 ? colors[3] : colors[2];
          ctx.globalAlpha = opacity * mix(0.25, 0.43, hash(effect.seed + branch * 5));
          ctx.lineWidth = mix(0.62, 1.08, hash(effect.seed + branch * 9));
          ctx.stroke();
        }
      }

      const trail = geometry.trails.find((candidate) => candidate.id === effect.trailId);
      if (!trail || age > TRAIL_CAPTURE_DURATION) continue;
      const splitProgress = clamp(age / TRAIL_CAPTURE_DURATION);
      const splitEnvelope = trailSplitOscillation(age);
      for (let branch = 0; branch < effect.branchCount; branch += 1) {
        ctx.beginPath();
        for (let index = 0; index < trail.path.length; index += 1) {
          const point = trail.path[index];
          const t = index / Math.max(1, trail.path.length - 1);
          const branchEnvelope = Math.sin(t * Math.PI);
          const direction = branch - (effect.branchCount - 1) * 0.5;
          const offset =
            direction * (8 + Math.abs(direction) * 1.4) * branchEnvelope * splitEnvelope +
            Math.sin(t * 9 + age * 1.8 + branch + effect.seed) *
              2.8 *
              branchEnvelope *
              Math.abs(splitEnvelope);
          const previous = trail.path[Math.max(0, index - 1)];
          const next = trail.path[Math.min(trail.path.length - 1, index + 1)];
          const tangentX = next.x - previous.x;
          const tangentY = next.y - previous.y;
          const tangentLength = Math.max(0.001, Math.hypot(tangentX, tangentY));
          const x = point.x - (tangentY / tangentLength) * offset;
          const y = point.y + (tangentX / tangentLength) * offset;
          if (index === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = branch % 2 === 0 ? colors[3] : colors[2];
        ctx.globalAlpha = (1 - splitProgress * 0.28) * 0.54;
        ctx.lineWidth = mix(0.58, 0.94, hash(effect.seed + branch * 4));
        ctx.stroke();
      }

      if (!reducedMotion && age < 1.6) {
        const sparkProgress = age / 1.6;
        for (let spark = 0; spark < 14; spark += 1) {
          const angle = hash(effect.seed + spark * 3) * Math.PI * 2;
          const distance = sparkProgress * mix(12, 46, hash(effect.seed + spark * 7));
          ctx.globalAlpha = (1 - sparkProgress) * 0.82;
          ctx.fillStyle = spark % 3 === 0 ? colors[2] : colors[3];
          ctx.beginPath();
          ctx.arc(
            trail.head.x + Math.cos(angle) * distance,
            trail.head.y + Math.sin(angle) * distance * 0.65,
            mix(0.6, 1.8, hash(effect.seed + spark)),
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  private drawNight(
    colors: string[],
    state: RenderState,
    progress: number,
  ): void {
    const night = smoothstep(0.56, 0.84, progress);
    if (night <= 0) return;
    const { context: ctx, width, height } = this;
    const activity = starActivity(state.time);
    const lateMotion = lateMotionStrength(state.time);
    const timelineMotion = animatedTime(state.time);
    const motionTime = state.reducedMotion ? timelineMotion * 0.08 : timelineMotion;
    const count = state.reducedMotion ? 42 : Math.round(Math.min(138, width / 8.4));
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, this.lastGeometry.horizonY);
    ctx.clip();
    ctx.globalCompositeOperation = "screen";
    for (let i = 0; i < count; i += 1) {
      const x = hash(i * 9 + 5) * width;
      const baseY = hash(i * 13 + 7) * height * 0.66;
      const rise = (1 - night) * height * 0.08;
      const frequency = 0.34 + activity * mix(2.1, 3.4, hash(i + 31));
      const wave = state.reducedMotion
        ? 0.58
        : (Math.sin(motionTime * frequency + hash(i + 91) * Math.PI * 2) + 1) * 0.5;
      const flash = Math.pow(wave, mix(5, 11, hash(i + 51)));
      const twinkle = 0.28 + wave * 0.24 * lateMotion + activity * flash * 0.7;
      ctx.globalAlpha = night * (0.14 + hash(i + 17) * 0.44) * twinkle;
      ctx.fillStyle = i % 9 === 0 ? colors[3] : "rgba(224, 225, 242, 1)";
      const size = (i % 9 === 0 ? 1.5 : 0.58 + hash(i + 2) * 0.72) + activity * flash * 0.7;
      ctx.beginPath();
      ctx.arc(x, baseY + rise, size, 0, Math.PI * 2);
      ctx.fill();

      if (!state.reducedMotion && activity * flash > 0.12 && i % 5 === 0) {
        const ray = 2.2 + activity * flash * 4;
        ctx.globalAlpha = night * activity * flash * 0.16;
        ctx.strokeStyle = i % 9 === 0 ? colors[3] : "rgba(231, 233, 247, 1)";
        ctx.lineWidth = 0.55;
        ctx.beginPath();
        ctx.moveTo(x - ray, baseY + rise);
        ctx.lineTo(x + ray, baseY + rise);
        ctx.moveTo(x, baseY + rise - ray * 0.62);
        ctx.lineTo(x, baseY + rise + ray * 0.62);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private waveY(
    x: number,
    depth: number,
    time: number,
    pointer: PointerState,
    motionTime: number,
  ): number {
    const { horizonY } = this.lastGeometry;
    const waterHeight = this.height - horizonY;
    const baseY = horizonY + depth * depth * waterHeight;
    const energy = waterMotionEnergy(time);
    const amplitude =
      mix(0, Math.min(17, waterHeight * 0.085), Math.pow(depth, 1.42)) * energy;
    const normalizedX = x / Math.max(1, this.width);
    const speed = mix(0.44, 1, clamp((energy - 0.38) / 1.2));
    const phase = motionTime * speed;
    let displacement =
      Math.sin(normalizedX * Math.PI * 6.7 + phase * 0.4 + depth * 4.1) * amplitude * 0.44 +
      Math.sin(normalizedX * Math.PI * 13.9 - phase * 0.62 + depth * 7.3) * amplitude * 0.23 +
      Math.cos(normalizedX * Math.PI * 3.8 + phase * 0.21 + depth * 2.4) * amplitude * 0.25 +
      Math.sin(
        normalizedX * Math.PI * 21.5 +
          phase * 0.82 +
          Math.sin(normalizedX * Math.PI * 4 + depth) * 0.8,
      ) * amplitude * 0.08;

    if (this.waterHover > 0.001 && pointer.inside) {
      const pointerDepth = clamp((pointer.y - horizonY) / Math.max(1, waterHeight));
      const xDistance = Math.abs(x - pointer.x);
      const xWeight = smoothstep(Math.min(130, this.width * 0.16), 0, xDistance);
      const depthWeight = Math.exp(-Math.pow((depth - pointerDepth) / 0.19, 2));
      const horizonProtection = smoothstep(0.04, 0.16, depth);
      displacement += 12 * this.waterHover * xWeight * depthWeight * horizonProtection;
    }

    for (const impulse of this.waterImpulses) {
      const age = time - impulse.startTime;
      const strength = waterImpulseStrength(age);
      if (strength <= 0) continue;
      const layerY = baseY + displacement;
      const dx = x - impulse.x;
      const dy = (layerY - impulse.y) * mix(2.6, 1.55, depth);
      const distance = Math.hypot(dx, dy);
      const ringRadius = age * mix(64, 92, depth);
      const ringWidth = 28 + age * 4.5;
      const ring = Math.exp(-Math.pow((distance - ringRadius) / ringWidth, 2));
      const innerRing = Math.exp(-Math.pow((distance - ringRadius * 0.58) / (ringWidth * 0.82), 2));
      const horizonProtection = smoothstep(0.03, 0.14, depth);
      const packet =
        Math.sin((distance - ringRadius) * 0.17) * ring +
        Math.sin((distance - ringRadius * 0.58) * 0.2 + 0.7) * innerRing * 0.48;
      displacement += packet * strength * mix(1.4, 3.2, depth) * horizonProtection;
    }
    return baseY + displacement;
  }

  private drawWater(
    colors: string[],
    state: RenderState,
    hoverTarget: HitTarget,
    motionTime: number,
  ): void {
    const { context: ctx, width, height } = this;
    const { horizonY, sun } = this.lastGeometry;
    const energy = waterMotionEnergy(state.time);
    const normalizedEnergy = clamp((energy - 0.38) / 1.2);
    const layers = state.reducedMotion ? 7 : Math.round(mix(9, 15, normalizedEnergy));
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, horizonY, width, height - horizonY);
    ctx.clip();
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    const water = ctx.createLinearGradient(0, horizonY, 0, height);
    water.addColorStop(0, colors[2]);
    water.addColorStop(0.24, colors[1]);
    water.addColorStop(1, colors[0]);
    ctx.fillStyle = water;
    ctx.fillRect(0, horizonY, width, height - horizonY);

    for (let layer = 1; layer <= layers; layer += 1) {
      const depth = layer / layers;
      const step = state.reducedMotion ? 16 : this.waterImpulses.length > 0 ? 5 : 9;
      ctx.beginPath();
      ctx.moveTo(0, height);
      for (let x = -step; x <= width + step; x += step) {
        ctx.lineTo(x, this.waveY(x, depth, state.time, state.pointer, motionTime));
      }
      ctx.lineTo(width, height);
      ctx.closePath();
      ctx.fillStyle = layer % 3 === 0 ? colors[0] : layer % 2 === 0 ? colors[1] : colors[2];
      ctx.globalAlpha = mix(0.035, 0.1, depth) * mix(0.72, 1.18, normalizedEnergy);
      ctx.fill();
    }

    if (state.started) this.drawSunReflection(colors, state, sun.x, horizonY);

    const highlightLayers = state.reducedMotion ? 3 : Math.round(mix(4, 8, normalizedEnergy));
    for (let layer = 1; layer <= highlightLayers; layer += 1) {
      const depth = layer / (highlightLayers + 1);
      const step = Math.max(28, width / 28);
      for (let x = -step; x < width + step; x += step) {
        if (hash(layer * 97 + Math.floor(x / step) * 13) < 0.42) continue;
        const length = step * mix(0.32, 0.78, hash(layer * 7 + x));
        const y1 = this.waveY(x, depth, state.time, state.pointer, motionTime);
        const y2 = this.waveY(x + length, depth, state.time, state.pointer, motionTime);
        ctx.beginPath();
        ctx.moveTo(x, y1);
        ctx.lineTo(x + length, y2);
        ctx.strokeStyle = colors[3];
        ctx.globalAlpha = mix(0.03, 0.15, 1 - depth) * mix(0.68, 1.18, normalizedEnergy);
        ctx.lineWidth = mix(0.55, 1.35, depth);
        ctx.stroke();
      }
    }

    const darkness = lateSceneDarkness(state.time);
    if (darkness > 0) {
      const deepening = ctx.createLinearGradient(0, horizonY, 0, height);
      deepening.addColorStop(0, `rgba(3, 10, 33, ${0.3 * darkness})`);
      deepening.addColorStop(0.45, `rgba(2, 8, 27, ${0.44 * darkness})`);
      deepening.addColorStop(1, `rgba(1, 5, 18, ${0.58 * darkness})`);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.fillStyle = deepening;
      ctx.fillRect(0, horizonY, width, height - horizonY);
    }

    const horizonExtinction = smoothstep(650, 710, state.time);
    if (horizonExtinction > 0) {
      const cooling = ctx.createRadialGradient(
        sun.x,
        horizonY,
        0,
        sun.x,
        horizonY,
        Math.max(width, height) * 0.42,
      );
      cooling.addColorStop(0, `rgba(1, 7, 27, ${horizonExtinction})`);
      cooling.addColorStop(0.46, `rgba(2, 8, 29, ${0.76 * horizonExtinction})`);
      cooling.addColorStop(1, "rgba(2, 8, 29, 0)");
      ctx.fillStyle = cooling;
      ctx.fillRect(0, horizonY, width, height - horizonY);
    }

    if (this.waterHover > 0.01 && hoverTarget.type === "water") {
      const glint = ctx.createRadialGradient(
        state.pointer.x,
        state.pointer.y,
        0,
        state.pointer.x,
        state.pointer.y,
        Math.min(145, width * 0.18),
      );
      glint.addColorStop(0, `rgba(229, 221, 206, ${0.13 * this.waterHover})`);
      glint.addColorStop(0.45, `rgba(162, 198, 204, ${0.06 * this.waterHover})`);
      glint.addColorStop(1, "rgba(162, 198, 204, 0)");
      ctx.globalAlpha = 1;
      ctx.fillStyle = glint;
      ctx.fillRect(0, horizonY, width, height - horizonY);
    }

    this.drawWaterImpulseHighlights(colors, state, horizonY);
    ctx.restore();
  }

  private drawWaterImpulseHighlights(
    colors: string[],
    state: RenderState,
    horizonY: number,
  ): void {
    const ctx = this.context;
    for (const impulse of this.waterImpulses) {
      const age = state.time - impulse.startTime;
      const strength = waterImpulseStrength(age);
      if (strength <= 0) continue;
      const waterDepth = clamp(
        (impulse.y - horizonY) / Math.max(1, this.height - horizonY),
      );
      const perspective = mix(0.16, 0.36, waterDepth);

      const haloRadius = age * mix(70, 92, waterDepth) + 22;
      const halo = ctx.createRadialGradient(
        impulse.x,
        impulse.y,
        haloRadius * 0.3,
        impulse.x,
        impulse.y,
        haloRadius,
      );
      halo.addColorStop(0, "rgba(219, 228, 222, 0)");
      halo.addColorStop(0.7, `rgba(196, 220, 218, ${strength * 0.055})`);
      halo.addColorStop(1, "rgba(196, 220, 218, 0)");
      ctx.fillStyle = halo;
      ctx.globalAlpha = 1;
      ctx.fillRect(
        impulse.x - haloRadius,
        Math.max(horizonY, impulse.y - haloRadius * perspective),
        haloRadius * 2,
        haloRadius * perspective * 2,
      );

      const crestCount = state.reducedMotion ? 2 : 4;
      for (let crest = 0; crest < crestCount; crest += 1) {
        const radius = age * mix(64, 94, waterDepth) - crest * mix(13, 22, waterDepth);
        if (radius <= 4) continue;
        const segments = state.reducedMotion ? 28 : 52;
        for (let segment = 0; segment < segments; segment += 1) {
          const angle = -Math.PI + (segment / segments) * Math.PI * 2;
          const nextAngle = -Math.PI + ((segment + 0.72) / segments) * Math.PI * 2;
          const fragment = hash(
            impulse.startTime * 19 + crest * 37 + segment * 7,
          );
          if (fragment < 0.24) continue;
          const wobble = Math.sin(angle * 5 + age * 4.2 + crest) * mix(0.5, 2.2, waterDepth);
          const nextWobble =
            Math.sin(nextAngle * 5 + age * 4.2 + crest) * mix(0.5, 2.2, waterDepth);
          const x1 = impulse.x + Math.cos(angle) * (radius + wobble);
          const y1 = impulse.y + Math.sin(angle) * radius * perspective + wobble * 0.24;
          const x2 = impulse.x + Math.cos(nextAngle) * (radius + nextWobble);
          const y2 =
            impulse.y + Math.sin(nextAngle) * radius * perspective + nextWobble * 0.24;
          if (y1 < horizonY + 2 || y2 < horizonY + 2) continue;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.quadraticCurveTo(
            (x1 + x2) * 0.5,
            (y1 + y2) * 0.5 - mix(0.3, 1.5, fragment),
            x2,
            y2,
          );
          ctx.strokeStyle = crest % 3 === 0 ? colors[3] : "rgba(193, 220, 218, 1)";
          ctx.globalAlpha = strength * mix(0.14, 0.36, fragment) * (1 - crest * 0.12);
          ctx.lineWidth = mix(0.48, 1.25, waterDepth) * mix(0.72, 1.2, fragment);
          ctx.stroke();
        }
      }
    }
  }

  private drawSunReflection(
    colors: string[],
    state: RenderState,
    sunX: number,
    horizonY: number,
  ): void {
    const ctx = this.context;
    const fade = sunAfterglowStrength(state.time);
    if (fade <= 0) return;
    const waterHeight = this.height - horizonY;
    const submerged = state.time >= 470;
    const depthScale = submerged ? mix(0.24, 1, fade) : 1;
    const widthScale = submerged ? mix(0.34, 1, fade) : 1;
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (let index = 0; index < 18; index += 1) {
      const depth = (index + 1) / 19;
      const y = horizonY + Math.pow(depth, 1.42) * waterHeight * 0.82 * depthScale;
      const width =
        mix(10, Math.min(190, this.width * 0.18), depth) *
        mix(0.45, 1, hash(index + 33)) *
        widthScale;
      const offset = (hash(index + 71) - 0.5) * width * 0.8;
      ctx.beginPath();
      ctx.moveTo(sunX + offset - width * 0.5, y);
      ctx.lineTo(
        sunX + offset + width * 0.5,
        y + Math.sin(animatedTime(state.time) * 0.4 + index) * 1.4,
      );
      ctx.strokeStyle = index % 4 === 0 ? colors[2] : colors[3];
      ctx.globalAlpha = fade * mix(0.04, 0.24, 1 - depth) * mix(0.45, 1, hash(index * 4));
      ctx.lineWidth = mix(0.7, 2.2, depth);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawVignette(): void {
    const { context: ctx, width, height } = this;
    const vignette = ctx.createRadialGradient(
      width * 0.5,
      height * 0.45,
      Math.min(width, height) * 0.18,
      width * 0.5,
      height * 0.48,
      Math.max(width, height) * 0.72,
    );
    vignette.addColorStop(0.4, "rgba(4, 5, 16, 0)");
    vignette.addColorStop(1, "rgba(4, 5, 16, 0.5)");
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }
}

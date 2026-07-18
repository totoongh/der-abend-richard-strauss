import { describe, expect, it } from "vitest";
import {
  HORIZON_RATIO,
  SUN_CONTACT_TIME,
  SUN_SUBMERGED_TIME,
  TRAIL_CAPTURE_DURATION,
  TRAIL_RETRACT_DURATION,
  WATER_IMPULSE_LIFETIME,
  getAfterglowState,
  getHorizonY,
  getSceneGeometry,
  getSunGeometry,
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
} from "../src/scene-model";

describe("scene geometry", () => {
  it("keeps the horizon fixed across the full timeline", () => {
    const expected = 900 * HORIZON_RATIO;
    for (const time of [0, 146.99, 147, 305.99, 306, 414.99, 415, 470, 710]) {
      expect(getSceneGeometry(time, 1440, 900).horizonY).toBeCloseTo(expected, 6);
    }
    expect(getHorizonY(640)).toBeCloseTo(640 * HORIZON_RATIO, 6);
  });

  it("moves the sun continuously and only to the right", () => {
    let previous = getSunGeometry(0, 1440, 900);
    for (let time = 1; time <= SUN_SUBMERGED_TIME; time += 1) {
      const current = getSunGeometry(time, 1440, 900);
      expect(current.x).toBeGreaterThanOrEqual(previous.x);
      expect(current.y).toBeGreaterThanOrEqual(previous.y);
      expect(Math.abs(current.x - previous.x)).toBeLessThan(3);
      expect(Math.abs(current.y - previous.y)).toBeLessThan(4);
      previous = current;
    }
  });

  it("keeps the compact portrait sun clear of the masthead while moving right", () => {
    const opening = getSunGeometry(0, 320, 568);
    const submerged = getSunGeometry(SUN_SUBMERGED_TIME, 320, 568);
    expect(opening.x - opening.radius).toBeGreaterThan(120);
    expect(submerged.x).toBeGreaterThan(opening.x);
  });

  it("touches the water in III and is fully submerged at 7:50", () => {
    const height = 900;
    const horizon = getHorizonY(height);
    const atContact = getSunGeometry(SUN_CONTACT_TIME, 1440, height);
    const submerged = getSunGeometry(SUN_SUBMERGED_TIME, 1440, height);
    expect(atContact.y + atContact.radius).toBeCloseTo(horizon, 5);
    expect(submerged.y - submerged.radius).toBeCloseTo(horizon, 5);
    expect(submerged.visibleFraction).toBe(0);
  });

  it("prioritizes sun, then trail heads, then water", () => {
    const geometry = getSceneGeometry(60, 1200, 800);
    expect(hitTestScene(geometry, geometry.sun)).toEqual({ type: "sun" });
    const trail = geometry.trails.find(
      (candidate) =>
        Math.hypot(candidate.head.x - geometry.sun.x, candidate.head.y - geometry.sun.y) >
        geometry.sun.radius + 30,
    );
    expect(trail).toBeDefined();
    expect(hitTestScene(geometry, trail!.head)).toEqual({ type: "trail", trailId: trail!.id });
    expect(hitTestScene(geometry, { x: 600, y: geometry.horizonY + 80 })).toEqual({ type: "water" });
  });

  it("does not enlarge the sun click target", () => {
    const geometry = getSceneGeometry(60, 1200, 800);
    const near = { x: geometry.sun.x + geometry.sun.radius * 1.45, y: geometry.sun.y };
    expect(hitTestScene(geometry, near)).not.toEqual({ type: "sun" });
  });
});

describe("interaction lifetimes", () => {
  it("decays water impulses locally within their lifetime", () => {
    expect(waterImpulseStrength(-0.1)).toBe(0);
    expect(waterImpulseStrength(0.4)).toBeGreaterThan(0);
    expect(waterImpulseStrength(WATER_IMPULSE_LIFETIME)).toBe(0);
  });

  it("fades every trail sample smoothly and accelerates only under crowding", () => {
    expect(trailTraceOpacity(0)).toBe(1);
    expect(trailTraceOpacity(TRAIL_RETRACT_DURATION / 2)).toBeGreaterThan(0);
    expect(trailTraceOpacity(TRAIL_RETRACT_DURATION)).toBe(0);
    expect(trailTraceOpacity(20, 4)).toBeLessThan(trailTraceOpacity(20, 0));
  });

  it("oscillates split trails in three damped directions", () => {
    const first = trailSplitOscillation(TRAIL_CAPTURE_DURATION / 6);
    const second = trailSplitOscillation(TRAIL_CAPTURE_DURATION / 2);
    const third = trailSplitOscillation((TRAIL_CAPTURE_DURATION * 5) / 6);
    expect(first).toBeGreaterThan(0);
    expect(second).toBeLessThan(0);
    expect(third).toBeGreaterThan(0);
    expect(Math.abs(first)).toBeGreaterThan(Math.abs(second));
    expect(Math.abs(second)).toBeGreaterThan(Math.abs(third));
  });

  it("calms the sea toward IV", () => {
    expect(waterMotionEnergy(30)).toBeGreaterThan(waterMotionEnergy(300));
    expect(waterMotionEnergy(300)).toBeGreaterThan(waterMotionEnergy(650));
  });

  it("sinks and shrinks the submerged afterglow until the very end", () => {
    const echo = getAfterglowState(584);
    const late = getAfterglowState(670);
    const almostGone = getAfterglowState(700);
    const gone = getAfterglowState(710);
    expect(sunAfterglowStrength(470)).toBe(1);
    expect(late.strength).toBeGreaterThan(0);
    expect(almostGone.strength).toBeLessThan(late.strength);
    expect(late.radiusScale).toBeLessThan(echo.radiusScale);
    expect(almostGone.radiusScale).toBeLessThan(late.radiusScale);
    expect(almostGone.sinkProgress).toBeGreaterThan(late.sinkProgress);
    expect(gone.strength).toBe(0);
    expect(gone.radiusScale).toBeCloseTo(0.025, 8);
    expect(gone.sinkProgress).toBe(1);
    expect(getSceneGeometry(710, 1280, 720).sun.visibleFraction).toBe(0);
  });

  it("follows the restrained musical star accents", () => {
    expect(starActivity(570)).toBeGreaterThan(starActivity(510));
    expect(starActivity(590)).toBeLessThan(starActivity(570));
    expect(starActivity(600)).toBeGreaterThan(starActivity(590));
    expect(starActivity(623)).toBeLessThan(starActivity(600));
    expect(starActivity(637)).toBeGreaterThan(starActivity(623));
    expect(starActivity(660)).toBeGreaterThan(starActivity(651));
    expect(starActivity(710)).toBe(0);
  });

  it("adds one brief off-stage solar echo from 9:30 to 9:44", () => {
    expect(solarEchoStrength(569)).toBe(0);
    expect(solarEchoStrength(576)).toBeGreaterThan(0);
    expect(solarEchoStrength(584)).toBeGreaterThan(0);
    expect(solarEchoStrength(590)).toBe(0);
  });

  it("lets all autonomous motion die away after 11:10", () => {
    expect(lateMotionStrength(670)).toBe(1);
    expect(lateMotionStrength(690)).toBeGreaterThan(0);
    expect(lateMotionStrength(710)).toBe(0);
  });

  it("deepens sky and sea only after 10:20", () => {
    expect(lateSceneDarkness(619.99)).toBe(0);
    expect(lateSceneDarkness(670)).toBeGreaterThan(0);
    expect(lateSceneDarkness(710)).toBe(1);
  });
});

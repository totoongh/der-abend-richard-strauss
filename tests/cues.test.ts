import { describe, expect, it } from "vitest";
import {
  CHAPTERS,
  CHAPTER_STATES,
  LINES,
  findCueIndex,
  getActiveChapter,
  getActiveLine,
} from "../src/cues";

describe("cue selection", () => {
  it("uses the first cue before and at the beginning", () => {
    expect(findCueIndex(LINES, -10)).toBe(0);
    expect(getActiveLine(0).text).toContain("Senke");
  });

  it("switches lines exactly at a cue boundary", () => {
    expect(getActiveLine(51.99)).toBe(LINES[0]);
    expect(getActiveLine(52)).toBe(LINES[1]);
  });

  it("uses the calibrated grouped text cues", () => {
    expect(LINES).toHaveLength(14);
    expect(LINES.map((line) => line.start)).toEqual([
      0, 52, 94, 120, 147, 220, 250, 306, 330, 357, 415, 426, 438, 463,
    ]);
    expect(getActiveLine(250).text).toContain("\nThetys");
    expect(getActiveLine(357).text).toContain("\nTrinken");
    expect(getActiveLine(463).text).toContain("\nPhöbus");
  });

  it("selects all four chapters across the work", () => {
    expect(getActiveChapter(0)).toBe(CHAPTERS[0]);
    expect(getActiveChapter(146.99)).toBe(CHAPTERS[0]);
    expect(getActiveChapter(147)).toBe(CHAPTERS[1]);
    expect(getActiveChapter(305.99)).toBe(CHAPTERS[1]);
    expect(getActiveChapter(306)).toBe(CHAPTERS[2]);
    expect(getActiveChapter(414.99)).toBe(CHAPTERS[2]);
    expect(getActiveChapter(415)).toBe(CHAPTERS[3]);
  });

  it("synchronizes every chapter switch with its defining lyric", () => {
    expect(CHAPTERS.map((chapter) => chapter.start)).toEqual([0, 147, 306, 415]);
    expect(getActiveLine(CHAPTERS[1].start).text).toContain("Siehe, wer aus des Meers");
    expect(getActiveLine(CHAPTERS[2].start).text).toContain("Schnell vom Wagen herab");
    expect(getActiveLine(CHAPTERS[3].start).text).toContain("An dem Himmel herauf");
  });

  it("uses the paired Latin scene and chapter names", () => {
    expect(CHAPTER_STATES).toEqual(["SOL", "UNDA", "AMOR", "NOX"]);
    expect(CHAPTERS.map((chapter) => chapter.title)).toEqual([
      "SOL",
      "UNDA",
      "AMOR",
      "NOX",
    ]);
  });

  it("keeps the final line after the last cue", () => {
    expect(getActiveLine(710)).toBe(LINES.at(-1));
  });

  it("handles invalid time values safely", () => {
    expect(findCueIndex(LINES, Number.NaN)).toBe(0);
  });
});

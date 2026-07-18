export const DEFAULT_DURATION = 710.02;

export interface ChapterCue {
  start: number;
  title: string;
  ariaDescription: string;
}

export interface LineCue {
  start: number;
  stanza: number;
  text: string;
}

export const CHAPTER_STATES = ["SOL", "UNDA", "AMOR", "NOX"] as const;

export const CHAPTERS: readonly ChapterCue[] = [
  {
    start: 0,
    title: "SOL",
    ariaDescription:
      "Die glühende Sonne steht über einem warmen, trockenen Land. Vier Lichtspuren ziehen schwer zum Horizont.",
  },
  {
    start: 147,
    title: "UNDA",
    ariaDescription:
      "Das Meer steigt in kristallinen Wellen auf. Eine helle Wasserform lockt die beschleunigten Lichtspuren zu sich.",
  },
  {
    start: 306,
    title: "AMOR",
    ariaDescription:
      "Die Lichtspuren tauchen in kühles Wasser. Ein goldener Faden übernimmt ihre Bewegung, während alles ruhiger wird.",
  },
  {
    start: 415,
    title: "NOX",
    ariaDescription:
      "Tiefe Nacht steigt vom Horizont herauf. Sterne, Wasser und Licht finden allmählich in eine gemeinsame Ruhe.",
  },
] as const;

export const LINES: readonly LineCue[] = [
  { start: 0, stanza: 0, text: "Senke, strahlender Gott, die Fluren dürsten" },
  { start: 52, stanza: 0, text: "Nach erquickendem Tau, der Mensch verschmachtet," },
  { start: 94, stanza: 0, text: "Matter ziehen die Rosse," },
  { start: 120, stanza: 0, text: "Senke den Wagen hinab!" },
  { start: 147, stanza: 1, text: "Siehe, wer aus des Meers kristallner Woge" },
  { start: 220, stanza: 1, text: "Lieblich lächelnd dir winkt! Erkennt dein Herz sie?" },
  { start: 250, stanza: 1, text: "Rascher fliegen die Rosse.\nThetys, die göttliche, winkt." },
  { start: 306, stanza: 2, text: "Schnell vom Wagen herab in ihre Arme" },
  { start: 330, stanza: 2, text: "Springt der Führer,\nden Zaum ergreift Kupido," },
  { start: 357, stanza: 2, text: "Stille halten die Rosse,\nTrinken die kühlende Flut." },
  { start: 415, stanza: 3, text: "An dem Himmel herauf mit leisen Schritten" },
  { start: 426, stanza: 3, text: "Kommt die duftende Nacht;" },
  { start: 438, stanza: 3, text: "ihr folgt die süße Liebe." },
  { start: 463, stanza: 3, text: "Ruhet und liebet!\nPhöbus, der Liebende, ruht." },
] as const;

export function findCueIndex<T extends { start: number }>(cues: readonly T[], time: number): number {
  const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
  for (let index = cues.length - 1; index >= 0; index -= 1) {
    if (safeTime >= cues[index].start) return index;
  }
  return 0;
}

export function getActiveChapter(time: number): ChapterCue {
  return CHAPTERS[findCueIndex(CHAPTERS, time)];
}

export function getActiveLine(time: number): LineCue {
  return LINES[findCueIndex(LINES, time)];
}

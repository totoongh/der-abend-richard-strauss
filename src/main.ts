import {
  CHAPTERS,
  CHAPTER_STATES,
  DEFAULT_DURATION,
  LINES,
  findCueIndex,
  getActiveChapter,
  getActiveLine,
} from "./cues";
import { EveningScene, type PointerState } from "./scene";

function getElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Element nicht gefunden: ${selector}`);
  return element;
}

const experience = getElement<HTMLElement>("#experience");
const canvas = getElement<HTMLCanvasElement>("#scene");
const audio = getElement<HTMLAudioElement>("#audio");
const startButton = getElement<HTMLButtonElement>("#start");
const playButton = getElement<HTMLButtonElement>("#play-toggle");
const progressInput = getElement<HTMLInputElement>("#progress");
const volumeInput = getElement<HTMLInputElement>("#volume");
const currentTimeElement = getElement<HTMLElement>("#current-time");
const durationElement = getElement<HTMLElement>("#duration");
const lyricLine = getElement<HTMLElement>("#lyric-line");
const lyricLineCurrent = getElement<HTMLElement>("#lyric-line-current");
const lyricLineNext = getElement<HTMLElement>("#lyric-line-next");
const lyric = getElement<HTMLElement>("#lyric");
const actAnnouncement = getElement<HTMLElement>("#act-announcement");
const ending = getElement<HTMLElement>("#ending");
const restartButton = getElement<HTMLButtonElement>("#restart");
const status = getElement<HTMLElement>("#status");
const sceneDescription = getElement<HTMLElement>("#scene-description");
const poemDialog = getElement<HTMLDialogElement>("#poem-dialog");
const poemOpenButtons = document.querySelectorAll<HTMLButtonElement>("#poem-open, #poem-open-end");
const poemCloseButton = getElement<HTMLButtonElement>("#poem-close");
const introductionDialog = getElement<HTMLDialogElement>("#introduction-dialog");
const introductionOpenButton = getElement<HTMLButtonElement>("#introduction-open");
const introductionCloseButton = getElement<HTMLButtonElement>("#introduction-close");
const movements = getElement<HTMLElement>(".movements");
const player = getElement<HTMLElement>(".player");
const movementItems = Array.from(document.querySelectorAll<HTMLElement>("[data-chapter]"));

const scene = new EveningScene(canvas);
const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

let duration = DEFAULT_DURATION;
let started = false;
let ended = false;
let currentLineIndex = -1;
let currentChapterIndex = -1;
let lyricTransitionToken = 0;
let actAnnouncementToken = 0;
let pointer: PointerState = {
  x: 0.5,
  y: 0.5,
  inside: false,
  isDown: false,
  inputType: "mouse",
};

function formatTime(value: number): string {
  const safeValue = Math.max(0, Number.isFinite(value) ? value : 0);
  const minutes = Math.floor(safeValue / 60);
  const seconds = Math.floor(safeValue % 60);
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function setPlayingState(isPlaying: boolean): void {
  experience.classList.toggle("is-playing", isPlaying);
  playButton.classList.toggle("is-paused", !isPlaying);
  playButton.setAttribute("aria-label", isPlaying ? "Pause" : "Weiter abspielen");
}

function transitionLyricLine(text: string, animate: boolean): void {
  lyricTransitionToken += 1;
  const token = lyricTransitionToken;
  lyricLine.setAttribute("aria-label", text);

  if (!animate || reducedMotionQuery.matches) {
    lyricLine.classList.remove("is-resetting");
    lyricLineCurrent.textContent = text;
    lyricLineCurrent.classList.remove("is-leaving");
    lyricLineNext.textContent = "";
    lyricLineNext.classList.remove("is-entering");
    return;
  }

  if (lyricLineNext.textContent) lyricLineCurrent.textContent = lyricLineNext.textContent;
  lyricLine.classList.remove("is-resetting");
  lyricLineCurrent.classList.remove("is-leaving");
  lyricLineNext.classList.remove("is-entering");
  lyricLineNext.textContent = text;
  void lyricLineNext.offsetWidth;

  window.requestAnimationFrame(() => {
    if (token !== lyricTransitionToken) return;
    lyricLineCurrent.classList.add("is-leaving");
    lyricLineNext.classList.add("is-entering");
  });

  window.setTimeout(() => {
    if (token !== lyricTransitionToken) return;
    lyricLine.classList.add("is-resetting");
    lyricLineCurrent.textContent = text;
    lyricLineCurrent.classList.remove("is-leaving");
    lyricLineNext.textContent = "";
    lyricLineNext.classList.remove("is-entering");
    void lyricLineCurrent.offsetWidth;
    window.requestAnimationFrame(() => {
      lyricLine.classList.remove("is-resetting");
    });
  }, 1850);
}

function announceAct(chapterIndex: number): void {
  actAnnouncementToken += 1;
  const token = actAnnouncementToken;
  const numeral = ["I", "II", "III", "IV"][chapterIndex];
  actAnnouncement.textContent = `${numeral} · ${CHAPTER_STATES[chapterIndex]}`;
  actAnnouncement.classList.remove("is-announcing");
  void actAnnouncement.offsetWidth;
  actAnnouncement.classList.add("is-announcing");
  window.setTimeout(() => {
    if (token === actAnnouncementToken) actAnnouncement.classList.remove("is-announcing");
  }, 5200);
}

function updateCueState(time: number): void {
  const lineIndex = findCueIndex(LINES, time);
  if (lineIndex !== currentLineIndex) {
    const previousLineIndex = currentLineIndex;
    currentLineIndex = lineIndex;
    const line = getActiveLine(time);
    transitionLyricLine(line.text, started && previousLineIndex >= 0);
  }

  const chapterIndex = findCueIndex(CHAPTERS, time);
  if (chapterIndex !== currentChapterIndex) {
    const previousChapterIndex = currentChapterIndex;
    currentChapterIndex = chapterIndex;
    const chapter = getActiveChapter(time);
    if (started && previousChapterIndex >= 0) announceAct(chapterIndex);
    if (started) {
      sceneDescription.textContent = chapter.ariaDescription;
      canvas.setAttribute("aria-label", chapter.ariaDescription);
    }
    movementItems.forEach((item, index) => item.classList.toggle("is-active", index === chapterIndex));
    document.documentElement.style.setProperty("--chapter", String(chapterIndex));
  }
}

function updatePlayer(time: number): void {
  progressInput.max = String(duration);
  progressInput.value = String(Math.min(time, duration));
  progressInput.style.setProperty("--progress", `${(Math.min(time, duration) / duration) * 100}%`);
  currentTimeElement.textContent = formatTime(time);
  durationElement.textContent = formatTime(duration);
}

function showEnding(): void {
  if (ended) return;
  ended = true;
  ending.hidden = false;
  ending.inert = false;
  ending.setAttribute("aria-hidden", "false");
  window.requestAnimationFrame(() => experience.classList.add("is-ended"));
  scene.setInteractionEnabled(false);
  setPlayingState(false);
  status.textContent = "Das Werk ist zu Ende. Phöbus, der Liebende, ruht.";
}

function hideEnding(): void {
  ended = false;
  experience.classList.remove("is-ended");
  ending.setAttribute("aria-hidden", "true");
  ending.inert = true;
  ending.hidden = true;
  if (started) scene.setInteractionEnabled(true);
}

async function play(): Promise<void> {
  hideEnding();
  try {
    await audio.play();
    setPlayingState(true);
    status.textContent = "Wiedergabe läuft.";
  } catch {
    setPlayingState(false);
    if (audio.error) {
      status.textContent = "Die Aufnahme konnte nicht abgespielt werden.";
      experience.classList.add("has-audio-error");
    } else {
      status.textContent = "Die Wiedergabe wurde blockiert. Bitte den Abspielknopf erneut betätigen.";
    }
  }
}

function pause(): void {
  audio.pause();
  setPlayingState(false);
  status.textContent = "Wiedergabe pausiert.";
}

async function beginExperience(): Promise<void> {
  if (started) return;
  started = true;
  const chapter = getActiveChapter(audio.currentTime);
  sceneDescription.textContent = chapter.ariaDescription;
  canvas.setAttribute("aria-label", chapter.ariaDescription);
  for (const element of [lyric, movements, player, actAnnouncement]) {
    element.hidden = false;
    element.inert = false;
  }
  scene.setInteractionEnabled(true);
  announceAct(Math.max(0, currentChapterIndex));
  window.requestAnimationFrame(() => {
    experience.classList.remove("is-intro");
    experience.classList.add("is-started");
  });
  startButton.disabled = true;
  await play();
}

function restart(): void {
  audio.currentTime = 0;
  scene.clearInteractionEffects();
  hideEnding();
  updateCueState(0);
  updatePlayer(0);
  void play();
}

startButton.addEventListener("click", () => void beginExperience());

playButton.addEventListener("click", () => {
  if (audio.paused) void play();
  else pause();
});

restartButton.addEventListener("click", restart);

progressInput.addEventListener("input", () => {
  const newTime = Number(progressInput.value);
  audio.currentTime = Math.min(newTime, duration);
  scene.clearInteractionEffects();
  updateCueState(newTime);
  updatePlayer(newTime);
  hideEnding();
});

volumeInput.addEventListener("input", () => {
  audio.volume = Number(volumeInput.value);
  volumeInput.style.setProperty("--volume", `${Number(volumeInput.value) * 100}%`);
});

audio.addEventListener("loadedmetadata", () => {
  if (Number.isFinite(audio.duration) && audio.duration > 0) duration = audio.duration;
  updatePlayer(audio.currentTime);
});

audio.addEventListener("play", () => setPlayingState(true));
audio.addEventListener("pause", () => setPlayingState(false));
audio.addEventListener("ended", showEnding);
audio.addEventListener("error", () => {
  experience.classList.add("has-audio-error");
  status.textContent = "Die Audiodatei fehlt oder ist nicht lesbar.";
});

poemOpenButtons.forEach((button) => {
  button.addEventListener("click", () => {
    poemDialog.showModal();
  });
});

poemCloseButton.addEventListener("click", () => poemDialog.close());
poemDialog.addEventListener("click", (event) => {
  if (event.target === poemDialog) poemDialog.close();
});

introductionOpenButton.addEventListener("click", () => introductionDialog.showModal());
introductionCloseButton.addEventListener("click", () => introductionDialog.close());
introductionDialog.addEventListener("click", (event) => {
  if (event.target === introductionDialog) introductionDialog.close();
});

function pointerFromEvent(event: PointerEvent, isDown = pointer.isDown): PointerState {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: Math.min(bounds.width, Math.max(0, event.clientX - bounds.left)),
    y: Math.min(bounds.height, Math.max(0, event.clientY - bounds.top)),
    inside: true,
    isDown,
    inputType:
      event.pointerType === "touch" || event.pointerType === "pen" ? event.pointerType : "mouse",
  };
}

canvas.addEventListener("pointermove", (event) => {
  pointer = pointerFromEvent(event);
});

canvas.addEventListener("pointerdown", (event) => {
  pointer = pointerFromEvent(event, true);
  if (started && !ended) {
    scene.activate(pointer, pointer.inputType, audio.currentTime);
  }
});

canvas.addEventListener("pointerup", (event) => {
  pointer = pointerFromEvent(event, false);
});

canvas.addEventListener("pointercancel", () => {
  pointer = { ...pointer, inside: false, isDown: false };
});

canvas.addEventListener("pointerleave", () => {
  pointer = { ...pointer, inside: false, isDown: false };
});

window.addEventListener("keydown", (event) => {
  const target = event.target as HTMLElement | null;
  const editingControl = target?.matches("input, button, textarea, select");
  if (!started || editingControl || poemDialog.open || introductionDialog.open) return;
  if (event.code === "Space") {
    event.preventDefault();
    if (audio.paused) void play();
    else pause();
  }
  if (event.code === "ArrowLeft" || event.code === "ArrowRight") {
    event.preventDefault();
    const direction = event.code === "ArrowLeft" ? -1 : 1;
    audio.currentTime = Math.min(duration, Math.max(0, audio.currentTime + direction * 10));
  }
});

const resizeObserver = new ResizeObserver(() => scene.resize());
resizeObserver.observe(canvas);

function animate(): void {
  const time = audio.currentTime || 0;
  scene.render({
    time,
    duration,
    pointer,
    reducedMotion: reducedMotionQuery.matches,
    started,
    ambientTime: performance.now() / 1000,
  });
  if (started) {
    updateCueState(time);
    updatePlayer(time);
  }
  window.requestAnimationFrame(animate);
}

audio.volume = 0.8;
volumeInput.style.setProperty("--volume", "80%");
updateCueState(0);
updatePlayer(0);
setPlayingState(false);
ending.setAttribute("aria-hidden", "true");
scene.setInteractionEnabled(false);
window.requestAnimationFrame(animate);

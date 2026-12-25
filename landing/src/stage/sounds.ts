import { ref, readonly } from 'vue';
import bellUrl from './audio/bell.mp3?no-inline';
import clickUrl from './audio/click.mp3?no-inline';
import gulpUrl from './audio/gulp.mp3?no-inline';
import roseUrl from './audio/tiktools-rose.mp3?no-inline';
import followUrl from './audio/tiktools-follow.mp3?no-inline';
import chatUrl from './audio/tiktools-chat.mp3?no-inline';
import cartridgeUrl from './audio/tiktools-cartridge.mp3?no-inline';
import tvUrl from './audio/tiktools-tv.mp3?no-inline';
import pennyUrl from './audio/tt3-penny.mp3?no-inline';
import nickelUrl from './audio/tt3-nickel.mp3?no-inline';
import edgeUrl from './audio/tt3-edge.mp3?no-inline';
import silverUrl from './audio/tt3-silver.mp3?no-inline';
import heavyUrl from './audio/tt3-heavy.mp3?no-inline';
import toothUrl from './audio/tt3-tooth.mp3?no-inline';
import detentUrl from './audio/tt3-detent.mp3?no-inline';
import slideUrl from './audio/tt3-slide.mp3?no-inline';
import startUrl from './audio/tt3-start.mp3?no-inline';
import stopUrl from './audio/tt3-stop.mp3?no-inline';
import toggleUrl from './audio/tiktools-toggle.mp3?no-inline';
import woodUrl from './audio/tiktools-wood.mp3?no-inline';
import leverUrl from './audio/tiktools-lever.mp3?no-inline';
import cableUrl from './audio/tiktools-cable.mp3?no-inline';
import bounceUrl from './audio/tiktools-bounce.mp3?no-inline';
import motorUrl from './audio/tiktools-motor.mp3?no-inline';
import replayUrl from './audio/tiktools-replay.mp3?no-inline';

let speaker: AudioContext | undefined;
const audioConstructor = (): typeof AudioContext | undefined =>
  window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

export const supported = (): boolean => typeof window !== 'undefined' && Boolean(audioConstructor());
const buffers = new Map<string, AudioBuffer>();
type Scene = 'landing' | 'cabinet';
const active = new Map<AudioBufferSourceNode, Scene>();
const exclusive = new Map<string, AudioBufferSourceNode>();
const loading = new Map<string, Promise<void>>();
const coinUrls = [pennyUrl, nickelUrl, edgeUrl, silverUrl, heavyUrl];
let coinIndex = 0;
const effectUrls = [bellUrl, clickUrl, gulpUrl, roseUrl, followUrl, chatUrl, cartridgeUrl, tvUrl, ...coinUrls, toothUrl, detentUrl, slideUrl, startUrl, stopUrl, toggleUrl, woodUrl, leverUrl, cableUrl, bounceUrl, motorUrl, replayUrl];

async function load(audio: AudioContext, url: string): Promise<void> {
  if (buffers.has(url)) return;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);
  let bytes: ArrayBuffer;
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error('Could not load effect');
    bytes = await response.arrayBuffer();
  } finally {
    window.clearTimeout(timeout);
  }
  buffers.set(url, await audio.decodeAudioData(bytes));
}

export async function enable(): Promise<boolean> {
  try {
    const Context = audioConstructor();
    if (!Context) return false;
    if (!speaker || speaker.state === 'closed') {
      speaker = new Context();
      speaker.addEventListener('statechange', () => {
        if (speaker?.state !== 'running') stop();
      });
    }
    const audio = speaker;
    // Each optional clip is independent: a missing slow effect cannot disable audio.
    const resume = audio.resume();
    for (const url of effectUrls) {
      if (buffers.has(url) || loading.has(url)) continue;
      const pending = load(audio, url).catch(() => {}).finally(() => loading.delete(url));
      loading.set(url, pending);
    }
    await resume;
    return audio.state === 'running';
  } catch { return false; }
}

export function stop(scene?: Scene): void {
  for (const [source, owner] of active) {
    if (scene !== undefined && owner !== scene) continue;
    try { source.stop(); } catch { /* already ended */ }
    active.delete(source);
  }
  for (const [key, source] of exclusive) if (!active.has(source)) exclusive.delete(key);
}

function play(url: string, options: { overlap?: boolean; volume?: number; scene?: Scene } = {}): void {
  const buffer = buffers.get(url);
  if (!buffer || speaker?.state !== 'running' || !optedIn.value || document.hidden) return;
  const scene = options.scene ?? 'landing';
  const key = `${scene}:${url}`;
  if (!options.overlap) {
    const previous = exclusive.get(key);
    if (previous) { previous.stop(); active.delete(previous); }
  }
  const source = speaker.createBufferSource();
  source.buffer = buffer;
  const gain = speaker.createGain();
  gain.gain.value = options.volume ?? 1;
  source.connect(gain);
  gain.connect(speaker.destination);
  source.onended = () => {
    active.delete(source);
    if (exclusive.get(key) === source) exclusive.delete(key);
    source.disconnect();
    gain.disconnect();
  };
  active.set(source, scene);
  if (!options.overlap) exclusive.set(key, source);
  source.start(speaker.currentTime);
}

export const ring = () => play(bellUrl);
export const click = () => play(clickUrl);
export const gulp = () => play(gulpUrl);

export const rose = () => play(roseUrl);
export const follow = () => play(followUrl);
export const chat = () => play(chatUrl);
export const cartridge = () => play(cartridgeUrl);
export const television = () => play(tvUrl);
export const gears = () => play(startUrl);
export const gearTooth = () => play(toothUrl, { overlap: true, volume: .38 });
export const detent = () => play(detentUrl);
export const slide = () => play(slideUrl);
export const mechanismStart = () => play(startUrl);
export const mechanismStop = () => play(stopUrl);
// Simultaneous landings are separate voices; scale the mix, not the count.
export function coinContacts(count = 1): void {
  if (!optedIn.value || document.hidden || speaker?.state !== 'running') return;
  const ready = coinUrls.filter(url => buffers.has(url));
  if (!ready.length) return;
  const volume = .75 / Math.sqrt(Math.max(1, count));
  for (let i = 0; i < count; i++) play(ready[coinIndex++ % ready.length]!, { overlap: true, volume });
}
export const wood = () => play(woodUrl);
export const lever = () => play(leverUrl);
export const cable = () => play(cableUrl);
export const bounce = () => play(bounceUrl);
export const motor = () => play(motorUrl);
export const replay = () => play(replayUrl);
export const switchClick = () => play(toggleUrl);
// Cabinet playback must not interrupt another scene even if it uses the same clip.
export const cabinet = {
  stop: () => stop('cabinet'),
  detent: () => play(detentUrl, { scene: 'cabinet' }),
  wood: () => play(woodUrl, { scene: 'cabinet' }),
  motor: () => play(motorUrl, { scene: 'cabinet' }),
  switchClick: () => play(toggleUrl, { scene: 'cabinet' }),
};
export const alert = (kind: 'gift' | 'follow' | 'comment') => effect(kind === 'gift' ? rose : kind === 'follow' ? follow : chat);

// One opt-in preference shared by all landing components. No audio is loaded
// until the first explicit toggle, and leaving the page stops all effects.
const optedIn = ref(false);
const enabling = ref(false);
let generation = 0;
export const soundEnabled = readonly(optedIn);
export const soundEnabling = readonly(enabling);

export async function toggleSound(): Promise<void> {
  if (optedIn.value) {
    optedIn.value = false;
    stop();
    return;
  }
  if (enabling.value) return;
  enabling.value = true;
  const ticket = generation;
  try {
    const ready = await enable();
    if (generation === ticket) optedIn.value = ready;
  } finally { enabling.value = false; }
}

export function effect(play: () => void): void {
  if (!optedIn.value || document.hidden) return;
  try { play(); } catch { optedIn.value = false; stop(); }
}

export function quiet(): void {
  generation++;
  optedIn.value = false;
  stop();
}

// Mobile browsers can suspend or interrupt Web Audio independently of
// visibility. Retry in a user gesture if the browser blocked auto-resume.
function resumeSound(): void {
  if (!optedIn.value || document.hidden || !speaker || speaker.state === 'running') return;
  if (speaker.state === 'closed') {
    quiet();
    return;
  }
  void speaker.resume().catch(() => { /* retry on the next gesture */ });
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else resumeSound();
  });
  for (const event of ['pointerdown', 'touchend', 'keydown']) {
    document.addEventListener(event, resumeSound, { capture: true, passive: true });
  }
}

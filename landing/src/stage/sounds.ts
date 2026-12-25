import { ref, readonly } from 'vue';
import type { Cue } from './synthesis.ts';

let speaker: AudioContext | undefined;
const audioConstructor = (): typeof AudioContext | undefined =>
  window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

export const supported = (): boolean => typeof window !== 'undefined' && Boolean(audioConstructor());
let buffers: Map<Cue, AudioBuffer> | undefined;
type Scene = 'landing' | 'cabinet';
const active = new Map<AudioBufferSourceNode, Scene>();
const exclusive = new Map<string, AudioBufferSourceNode>();
const coins = ['penny', 'nickel', 'edge', 'silver', 'heavy'] as const;
let coinIndex = 0;

export async function enable(): Promise<boolean> {
  try {
    const Context = audioConstructor();
    if (!Context) return false;
    // Tone's context adapter checks for the unprefixed constructor first.
    window.AudioContext ??= Context;
    if (!speaker || speaker.state === 'closed') {
      speaker = new Context();
      speaker.addEventListener('statechange', () => {
        if (speaker?.state !== 'running') stop();
      });
    }
    const audio = speaker;
    // Unlock synchronously on mobile before loading the synthesis code.
    const [, bank] = await Promise.all([
      audio.resume(),
      buffers ?? import('./synthesis.ts').then(module => module.synthesize(audio)),
    ]);
    buffers = bank;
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

function play(cue: Cue, options: { overlap?: boolean; volume?: number; scene?: Scene } = {}): void {
  const buffer = buffers?.get(cue);
  if (!buffer || speaker?.state !== 'running' || !optedIn.value || document.hidden) return;
  const scene = options.scene ?? 'landing';
  const key = `${scene}:${cue}`;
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

export const ring = () => play('bell');
export const click = () => play('click');
export const gulp = () => play('gulp');

export const rose = () => play('rose');
export const follow = () => play('follow');
export const chat = () => play('chat');
export const cartridge = () => play('cartridge');
export const television = () => play('tv');
export const gears = () => play('start');
export const gearTooth = () => play('tooth', { overlap: true, volume: .38 });
export const detent = () => play('detent');
export const slide = () => play('slide');
export const mechanismStart = () => play('start');
export const mechanismStop = () => play('stop');
// Simultaneous landings are separate voices; scale the mix, not the count.
export function coinContacts(count = 1): void {
  if (!optedIn.value || document.hidden || speaker?.state !== 'running') return;
  const volume = .75 / Math.sqrt(Math.max(1, count));
  for (let i = 0; i < count; i++) play(coins[coinIndex++ % coins.length]!, { overlap: true, volume });
}
export const wood = () => play('wood');
export const lever = () => play('lever');
export const cable = () => play('cable');
export const bounce = () => play('bounce');
export const motor = () => play('motor');
export const replay = () => play('replay');
export const switchClick = () => play('toggle');
// Cabinet playback must not interrupt another scene even if it uses the same clip.
export const cabinet = {
  stop: () => stop('cabinet'),
  detent: () => play('detent', { scene: 'cabinet' }),
  wood: () => play('wood', { scene: 'cabinet' }),
  motor: () => play('motor', { scene: 'cabinet' }),
  switchClick: () => play('toggle', { scene: 'cabinet' }),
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

// Import the classes without Tone's default real-time transport. Playback
// uses the context already unlocked by the visitor's gesture.
import { Gain, OfflineContext, Oscillator } from 'tone/build/esm/classes.js';

type Wave = 'sine' | 'triangle' | 'square' | 'sawtooth';
function tone(hz: number, seconds: number, level: number, endHz = hz, wave: Wave = 'sine', delay = 0) {
  return { hz, seconds, level, endHz, wave, delay };
}

function coin(hz: number) {
  return [tone(hz, .18, .12), tone(hz * 2.37, .09, .045), tone(470, .03, .07, 170, 'triangle')];
}

const effects = {
  bell: [tone(830, .88, .18), tone(1664, .55, .085), tone(2237, .26, .05)],
  click: [tone(1230, .039, .15, 330, 'triangle')],
  gulp: [tone(300, .13, .23, 110), tone(125, .15, .21, 430, 'sine', .085)],
  rose: [tone(523, .28, .16), tone(659, .26, .14, 659, 'sine', .07), tone(784, .36, .13, 784, 'sine', .14)],
  follow: [tone(587, .2, .15, 740, 'triangle'), tone(880, .3, .15, 880, 'sine', .1)],
  chat: [tone(480, .1, .22, 690), tone(810, .13, .13, 810, 'sine', .07)],
  cartridge: [tone(210, .08, .22, 75, 'triangle'), tone(980, .06, .11, 510, 'triangle', .065)],
  tv: [tone(220, .15, .08, 1320, 'square'), tone(880, .23, .12, 880, 'sine', .1)],
  penny: coin(1430), nickel: coin(1720), edge: coin(2210), silver: coin(1975), heavy: coin(1120),
  tooth: [tone(1400, .032, .18, 520, 'triangle'), tone(260, .04, .12)],
  detent: [tone(820, .045, .17, 220, 'square')],
  slide: [tone(170, .28, .11, 490, 'sawtooth'), tone(245, .08, .19, 90, 'triangle', .2)],
  start: [tone(75, .32, .11, 260, 'sawtooth'), tone(190, .09, .19, 80)],
  stop: [tone(190, .17, .12, 60, 'triangle'), tone(670, .055, .11, 250, 'triangle', .11)],
  toggle: [tone(690, .045, .14, 310, 'triangle'), tone(1020, .03, .08, 630, 'triangle', .025)],
  wood: [tone(360, .095, .21, 190, 'triangle'), tone(730, .045, .09, 530)],
  lever: [tone(190, .14, .12, 72, 'square'), tone(460, .07, .11, 190, 'triangle', .09)],
  cable: [tone(150, .12, .19, 70), tone(1360, .046, .08, 460, 'triangle', .04)],
  bounce: [tone(380, .19, .2, 95, 'triangle')],
  motor: [tone(64, .48, .09, 210, 'sawtooth'), tone(95, .45, .12, 315, 'triangle')],
  replay: [tone(440, .18, .14, 660), tone(880, .21, .13, 880, 'triangle', .08)],
};

export type Cue = keyof typeof effects;

// Render one mono timeline once. A coin burst then needs only cheap buffer
// sources, with no synthesis or decoding on the animation path.
export async function synthesize(audio: AudioContext): Promise<Map<Cue, AudioBuffer>> {
  const rate = audio.sampleRate;
  let frames = 0;
  const spans = (Object.keys(effects) as Cue[]).map(cue => {
    const from = frames;
    const duration = Math.max(...effects[cue].map(part => part.delay + part.seconds));
    frames += Math.ceil(duration * rate) + 128;
    return { cue, from, to: frames };
  });
  const context = new OfflineContext(1, frames / rate, rate);
  const nodes: (Gain | Oscillator)[] = [];
  try {
    for (const { cue, from } of spans) {
      for (const part of effects[cue]) {
        const start = from / rate + part.delay;
        const end = start + part.seconds;
        const gain = new Gain({ context, gain: 0 }).toDestination();
        const oscillator = new Oscillator({ context, type: part.wave, frequency: part.hz });
        nodes.push(gain, oscillator);
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(part.level, start + .003);
        gain.gain.exponentialRampToValueAtTime(.0001, end);
        oscillator.frequency.setValueAtTime(part.hz, start);
        oscillator.frequency.exponentialRampToValueAtTime(part.endHz, end);
        oscillator.connect(gain).start(start).stop(end);
      }
    }
    const samples = (await context.render()).getChannelData(0);
    const buffers = new Map<Cue, AudioBuffer>();
    for (const { cue, from, to } of spans) {
      const buffer = audio.createBuffer(1, to - from, rate);
      buffer.getChannelData(0).set(samples.subarray(from, to));
      buffers.set(cue, buffer);
    }
    return buffers;
  } finally {
    for (const node of nodes) node.dispose();
    context.dispose();
  }
}

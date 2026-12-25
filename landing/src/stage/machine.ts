import { giftFacing, giftPose, type GiftKind } from './gifts.ts';
import { hex, studioLight } from './look.ts';
import {
  TAU, add, chain, clamp, damp, dot, euler, hinge, identity, mix, mixVec, outside, place, pose, smooth, still, through, times, turn, vec,
  type Affine, type Matrix, type Vec3,
} from './math.ts';
import type { ModelPack } from './models.ts';
import { dark } from './motion.ts';
import { recordPour, type Pour } from './pour.ts';
import type { Draw, Instance, Light, Picture, Shot } from './renderer.ts';
import type { Strike } from './sounds.ts';
import type { Progress, Scene, Size } from './studio.ts';

export interface Stop { target: Vec3; reach: number; azimuth: number; elevation: number; side: 1 | -1 }

export interface Outcome { bell: boolean; screen: boolean; coins: boolean; showAlert?: () => void }

/* Joints of the model, in its own millimeters. */
const horn = vec(-49.7, 242, 1.7);
const throat = vec(-44, 145, 0);
const crankHub = vec(98, 84, 0);
const bellTop = vec(44, 167, 14);
const strikerFoot = vec(78, 138.4, 14);
const televisionNeck = vec(72, 194.6, -6);
const televisionRight = vec(.96126, 0, .27564);
const screen = { center: vec(59.945, 226, 17.175), width: 50.6, height: 40 };
const label = { x: -121.6, y: 88, width: 40, height: 34 };
const gears = [
  { mesh: 'gear_big', pivot: vec(27.4, 82.8, 46.5), ratio: 1 },
  { mesh: 'gear_mid', pivot: vec(48.712, 106.469, 46.5), ratio: -1.6 },
  { mesh: 'gear_small', pivot: vec(55.927, 75.687, 46.5), ratio: -2 },
] as const;
const timer = { at: vec(82, 24, 80), facing: turn(vec(0, 1, 0), -.34), marks: 12 };
const bars = [-71.89, -59.7, -47.5, -35.3, -23.11].map((x, i) => ({ mesh: `bar_${i + 1}`, pivot: vec(x, 93.4, 52.8), phase: i * 1.7, rate: 1 + (i % 3) * .5 }));
const tray = { min: vec(-38, 12, 40), size: vec(76, 14, 48) };
/** The parts that make each sound. It is silent until one of them shows. */
const sources = { gears: ['gear_big', 'gear_mid', 'gear_small', 'crank'], bell: ['bell'], screen: ['tv_screen'], horn: ['horn'] } as const;
const petals = Array.from({ length: 15 }, (_, i) => {
  const angle = (137.5 * i - 60) * TAU / 360;
  const foot = mix(1.5, 5.8, i / 14);
  return {
    mesh: `petal_${i + 1}`,
    pivot: vec(foot * Math.cos(angle), mix(81.8, 71.7, i / 14), -foot * Math.sin(angle)),
    axis: vec(-Math.sin(angle), 0, -Math.cos(angle)),
    closed: -.46 * (.12 + .88 * (i / 14) ** 1.2),
    opens: 1 - i / 14,
  };
});

export const stops: Stop[] = [
  { target: vec(-40, 410, 0), reach: 82, azimuth: -.32, elevation: .1, side: 1 },
  { target: vec(-30, 276, 0), reach: 128, azimuth: -.3, elevation: .34, side: 1 },
  { target: vec(24, 88, 46), reach: 78, azimuth: -.3, elevation: .08, side: -1 },
  { target: vec(48, 162, 10), reach: 62, azimuth: .34, elevation: .16, side: -1 },
  { target: vec(66, 236, 0), reach: 82, azimuth: -.24, elevation: .03, side: -1 },
  { target: vec(4, 58, 50), reach: 88, azimuth: -.42, elevation: .36, side: -1 },
  { target: vec(2, 142, 0), reach: 182, azimuth: -.46, elevation: .2, side: 1 },
];

const FOV = .42;
const DROP_FROM = 1.14;
const TOOTH = .4;
const TOOTH_GAP = .05;
/** The striker needs this long to reach the bell. */
const STRIKE_TIME = .07;
const RING_FROM = 2.8;
const SHOW_FROM = 3.72;
const SHOW_UNTIL = 4.6;
const POUR_FROM = 4.72;
export const BENCH = stops.length - 1;
const SEATED = BENCH - .16;

type Since = number | null;

const decay = (since: Since, rate: number): number => (since === null ? 0 : Math.exp(-rate * since));
const swing = (since: Since, rate: number, speed: number): number => (since === null ? 0 : decay(since, rate) * Math.sin(since * speed));

/** Where between two frames a value passes each whole number, as shares of the frame. */
function crossings(from: number, to: number): number[] {
  const low = Math.floor(Math.min(from, to)) + 1;
  const high = Math.floor(Math.max(from, to));
  const shares = Array.from({ length: Math.min(12, Math.max(0, high - low + 1)) }, (_, i) => (low + i - from) / (to - from));
  return shares.sort((a, b) => a - b);
}

export class Machine implements Scene {
  target = -.5;
  screen: Picture | undefined;
  submittedScreen: Picture | undefined;
  label: Picture | undefined;
  rest = 0;
  /** How long before a visible event its cue is announced. */
  lead: () => number = () => 0;
  onSwallow: ((kind: GiftKind, at: Strike) => void) | undefined;
  onRing: ((at: Strike) => void) | undefined;
  onGears: (() => void) | undefined;
  onScreen: (() => void) | undefined;
  onPour: (() => void) | undefined;
  onContact: ((at: Strike) => void) | undefined;
  onTurn: ((speed: number) => void) | undefined;
  onMotion: ((cue: 'tooth' | 'detent' | 'slide' | 'seat' | 'start' | 'stop', at?: Strike) => void) | undefined;
  onNight: ((night: number) => void) | undefined;
  /** Part of the canvas inside the window, from 0 (top) to 1 (bottom). */
  window = { top: 0, bottom: 1 };
  private size: Size | undefined;
  private sight: Matrix | undefined;
  private seen = -.5;
  private sway = { x: 0, y: 0 };
  private look = { x: 0, y: 0 };
  private falling: { kind: GiftKind; since: number; from: Vec3; outcome: Outcome | null; submitted: boolean; heard?: boolean } | undefined;
  private readonly incoming: Array<{ kind: GiftKind; outcome: Outcome }> = [];
  private swallowed = false;
  private gulp: Since = null;
  private ring: Since = null;
  private rung = true;
  private show: Since = null;
  private submittedVisible = false;
  private turnedOn = false;
  private shown = 0;
  private spin = 0;
  private moving = false;
  private pace = 0;
  private poured = 0;
  private heard = 0;
  private knob = 0;
  private pourUntil = 0;
  private queue: Array<{ in: number; run: (calm: boolean) => void }> = [];
  private readonly recording = recordPour();
  private recorded: Pour | undefined;

  constructor(private readonly pack: ModelPack, private readonly gifts: ModelPack) {}

  /** Record the coin pour for a few milliseconds; true once it is ready. */
  prepare(milliseconds: number): boolean {
    const until = performance.now() + milliseconds;
    while (!this.recorded) {
      const { done, value } = this.recording.next();
      if (done) this.recorded = value;
      else if (performance.now() >= until) return false;
    }
    return true;
  }

  private get pour(): Pour {
    if (!this.recorded) this.prepare(Infinity);
    return this.recorded!;
  }

  lean(x: number, y: number): void {
    this.look = { x, y };
  }

  // The scroll target keeps changing while the renderer is asleep. Restore
  // the current illustration silently, preserving accepted bench work.
  enter(): void {
    this.jump();
    this.knob = this.rest;
    if (!this.falling?.submitted) this.falling = undefined;
    this.swallowed = this.seen > DROP_FROM;
    if (!this.submittedVisible) this.show = null;
    this.follow(this.seen, true);
    if (this.seen < BENCH - .5) {
      this.poured = this.heard = this.pourUntil;
      this.shown = Number(this.show !== null);
    }
  }

  resize(size: Size): void {
    this.size = size;
  }

  /** The view narrowed to what the visitor can see of the canvas; undefined when that is nothing. */
  private narrowed(): Matrix | undefined {
    const { width, height } = this.size!;
    const top = 1 - 2 * this.window.top;
    const bottom = 1 - 2 * this.window.bottom;
    if (top - bottom < .01) return undefined;
    const m = through(this.camera(width, height).shot, width / height);
    for (let column = 0; column < 4; column++) {
      m[column * 4 + 1] = (2 * m[column * 4 + 1]! - (top + bottom) * m[column * 4 + 3]!) / (top - bottom);
    }
    return m;
  }

  private shows(source: keyof typeof sources | 'tray' | 'timer'): boolean {
    if (!this.size?.width) return true;
    const sight = this.sight;
    if (!sight) return false;
    const inside = (at: Affine, min: Vec3, size: Vec3): boolean =>
      // Meshes are rounder than their boxes; ignore the empty corners.
      !outside(sight, at, add(min, times(size, .08)), times(size, .84));
    if (source === 'tray') return inside(still, tray.min, tray.size);
    if (source === 'timer') {
      const { min, size } = this.pack.meshes.get('timer')!;
      return inside(this.timerAt(), min, size);
    }
    return sources[source].some((name) => {
      const { min, size } = this.pack.meshes.get(name)!;
      return inside(still, min, size);
    });
  }

  private timerAt(): Affine {
    const landing = smooth(BENCH - .6, SEATED, this.seen);
    return pose(add(timer.at, vec(0, (1 - landing) * 280, 0)), timer.facing);
  }

  leave(): void {
    this.onTurn?.(0);
  }

  jump(): void {
    this.seen = this.target;
    this.moving = false;
  }

  /** Keep accepted submissions in order; illustrative drops never replace work. */
  throw(kind: GiftKind, outcome: Outcome | null): boolean {
    if (!outcome) return true;
    if (this.incoming.length >= 16) return false;
    this.incoming.push({ kind, outcome: { ...outcome } });
    return true;
  }

  private after(seconds: number, run: (calm: boolean) => void): void {
    this.queue.push({ in: seconds, run });
  }

  private strike(audible = true): void {
    this.ring = 0;
    this.rung = !audible;
  }

  private pourBatch(): void {
    const { batches } = this.pour;
    const next = batches.find((end) => end > this.poured + .01);
    if (next === undefined) this.poured = this.heard = 0;
    this.pourUntil = next ?? batches[0]!;
    this.onPour?.();
  }

  private swallow(outcome: Outcome | null, calm: boolean): void {
    this.gulp = 0;
    if (!outcome) return;
    this.pace = 15;
    if (!calm && this.shows('gears')) this.onGears?.();
    if (outcome.bell) this.after(.55, runCalm => this.strike(!calm && !runCalm));
    if (outcome.screen) this.after(.7, runCalm => { this.submittedScreen = undefined; outcome.showAlert?.(); this.submittedVisible = true; this.show = 0; if (!calm && !runCalm && this.shows('screen')) this.onScreen?.(); });
    if (outcome.coins) this.after(.85, () => this.pourBatch());
  }

  update(dt: number, calm: boolean): Progress {
    const before = this.seen;
    const beforeCrank = before * TAU * .85 + this.spin;
    const beforeKnob = this.knob;
    this.seen = calm ? this.target : damp(this.seen, this.target, 8, dt);
    if (Math.abs(this.seen - this.target) < 5e-4) this.seen = this.target;
    this.sway.x = calm ? this.look.x : damp(this.sway.x, this.look.x, 5, dt);
    this.sway.y = calm ? this.look.y : damp(this.sway.y, this.look.y, 5, dt);
    let busy = this.seen !== this.target || this.seen !== before || Math.abs(this.sway.x - this.look.x) + Math.abs(this.sway.y - this.look.y) > .002;
    this.follow(this.seen, calm);
    this.sight = this.size?.width && !calm ? this.narrowed() : undefined;

    const step = calm ? 10 : dt;
    const lead = this.lead();
    for (const wait of this.queue) wait.in -= step;
    const due = this.queue.filter((wait) => wait.in <= 0);
    this.queue = this.queue.filter((wait) => wait.in > 0);
    for (const { run } of due) run(calm);
    if (!this.falling && this.queue.length === 0 && this.incoming.length) {
      const next = this.incoming.shift()!;
      this.falling = { ...next, since: 0, from: vec(horn.x, 520, 30), submitted: true };
    }
    if (this.falling) {
      this.falling.since += step;
      const { since, kind, outcome } = this.falling;
      if (!this.falling.heard && since + lead > FALL_TIME) {
        this.falling.heard = true;
        if (!calm && this.shows('horn')) this.onSwallow?.(kind, { in: Math.max(0, FALL_TIME - since) });
      }
      if (since > FALL_TIME) {
        this.falling = undefined;
        this.swallow(outcome, calm);
      }
    }
    if (this.gulp !== null) this.gulp += step;
    if (this.ring !== null) {
      this.ring += step;
      if (!this.rung && this.ring + lead >= STRIKE_TIME) {
        this.rung = true;
        if (!calm && this.shows('bell')) this.onRing?.({ in: Math.max(0, STRIKE_TIME - this.ring) });
      }
    }
    if (this.turnedOn && this.shows('screen')) this.onScreen?.();
    this.turnedOn = false;
    if (this.show !== null) this.show += dt;
    const lit = this.show !== null && (this.seen < BENCH - .5 || this.show < 5);
    if (!lit) { this.show = null; this.submittedVisible = false; }
    this.shown = calm ? Number(lit) : damp(this.shown, Number(lit), 9, dt);
    const oldPace = this.pace;
    this.pace = calm ? 0 : oldPace * Math.exp(-1.7 * dt);
    if (!calm) this.spin += (oldPace - this.pace) / 1.7;
    this.poured = Math.min(this.pourUntil, this.poured + step);
    // The pour is recorded, so its contacts are known before they are drawn.
    const audible = calm ? this.poured : Math.min(this.pourUntil, this.poured + lead);
    if (!calm && audible > this.heard && this.shows('tray')) {
      this.pour.contacts.forEach((time, voice) => {
        if (time > this.heard && time <= audible) this.onContact?.({ in: Math.max(0, time - this.poured), voice, pan: (voice % 4 - 1.5) * .12 });
      });
    }
    this.heard = Math.max(this.heard, audible);
    this.knob = calm ? this.rest : damp(this.knob, this.rest, 16, dt);
    this.onNight?.(this.night);

    // Drive the Foley from actual rendered gear rotation, not scroll events.
    if (!calm && dt > 0) {
      const crank = this.seen * TAU * .85 + this.spin;
      const speed = Math.abs(crank - beforeCrank) / dt;
      const moving = speed > (this.moving ? .12 : .3);
      const inSight = moving || this.moving ? this.shows('gears') : false;
      if (inSight && moving && !this.moving && this.pace < .1) this.onMotion?.('start');
      if (inSight && !moving && this.moving) this.onMotion?.('stop');
      if (inSight && moving) {
        // Fast gears sound every second or fourth tooth: an even rhythm, not a random one.
        const pitch = TOOTH * 2 ** Math.max(0, Math.ceil(Math.log2(TOOTH_GAP * speed / TOOTH)));
        const strength = clamp(.3 + speed / 24, .3, .8);
        for (const share of crossings(beforeCrank / pitch, crank / pitch)) this.onMotion?.('tooth', { in: share * dt, strength });
      }
      this.onTurn?.(inSight && moving ? speed : 0);
      if (this.seen > BENCH - .6 && this.shows('timer')) {
        for (const share of crossings(beforeKnob + .5, this.knob + .5)) this.onMotion?.('detent', { in: share * dt });
      }
      if (before < BENCH - .6 && this.seen >= BENCH - .6 && this.shows('tray')) this.onMotion?.('slide');
      if (before < SEATED && this.seen >= SEATED && this.shows('timer')) this.onMotion?.('seat');
      this.moving = moving;
    } else if (calm) {
      this.moving = false;
      this.onTurn?.(0);
    }

    busy ||= Math.abs(this.knob - this.rest) > .01 || this.queue.length > 0 || this.incoming.length > 0 || this.falling !== undefined || this.pace > .04 || this.poured < this.pourUntil
      || (this.gulp !== null && this.gulp < 1.4) || (this.ring !== null && this.ring < 2.4)
      || (this.show !== null && this.show < 6) || Math.abs(this.shown - Number(lit)) > .004;
    return busy ? 'move' : 'rest';
  }

  private follow(at: number, calm: boolean): void {
    if (at < DROP_FROM - .12) {
      this.swallowed = false;
      if (!this.falling?.submitted) this.falling = undefined;
    } else if (at > DROP_FROM && !this.swallowed) {
      this.swallowed = true;
      if (!calm && at < 2 && !this.falling && !this.incoming.length) this.falling = { kind: 'rose', since: 0, from: this.hover(at).position, outcome: null, submitted: false };
    }
    if (at > BENCH - .5) return;
    this.submittedVisible = false;
    // Keep the current cue across small reversals (e.g. a mobile toolbar
    // resizing the viewport near the bell/TV boundary).
    const margin = .08;
    if (at < RING_FROM - .3 || at > SHOW_FROM + margin) this.ring = null;
    else if (at > RING_FROM && at <= SHOW_FROM && this.show === null && this.ring === null) this.strike(!calm);
    const lit = at > SHOW_FROM && at < SHOW_UNTIL;
    if (lit) {
      if (this.show === null) { this.show = 0; if (!calm) this.turnedOn = true; }
    } else if (at < SHOW_FROM - margin || at > SHOW_UNTIL + margin) this.show = null;
    if (at < POUR_FROM - .3) this.poured = this.pourUntil = this.heard = 0;
    else if (at > POUR_FROM && this.pourUntil === 0) {
      this.pourUntil = this.pour.batches[1]!;
    }
  }

  private get night(): number {
    return smooth(3.42, 3.8, this.seen) * (1 - smooth(4.42, 4.74, this.seen));
  }

  private hover(at: number): { position: Vec3; tilt: number } {
    const t = smooth(.3, 1, at);
    return { position: vec(mix(-40, horn.x, t), mix(414, 336, t), 0), tilt: mix(-.16, .05, t) };
  }

  private rose(at: number): Affine | undefined {
    if (this.swallowed) return undefined;
    const { position, tilt } = this.hover(at);
    return giftPose('rose', position, chain(euler(.1, at * 1.5 + .5, 0), turn(vec(0, 0, 1), tilt)), 1 / 1.05);
  }

  private bloom(at: Affine, open: number): Draw[] {
    const { pack } = this;
    return [
      { pack, mesh: pack.meshes.get('rose_base')!, instances: [{ at }], casts: false },
      ...petals.map(({ mesh, pivot, axis, closed, opens }): Draw => {
        const shut = 1 - smooth(opens * .45, .55 + opens * .45, open);
        return { pack, mesh: pack.meshes.get(mesh)!, instances: [{ at: place(at, hinge(pivot, turn(axis, closed * shut))) }], casts: false };
      }),
    ];
  }

  private fall(): { kind: GiftKind; instance: Instance } | undefined {
    if (!this.falling) return undefined;
    const { kind, since, from } = this.falling;
    const t = clamp(since / FALL_TIME);
    const inside = smooth(.55, 1, t);
    const position = vec(mix(from.x, horn.x, smooth(0, .6, t)), mix(from.y, throat.y + 30, t * t), mix(from.z, 0, smooth(0, .6, t)));
    const scale = mix(1, .3, inside) / (kind === 'rose' ? 1.05 : 1.3);
    return { kind, instance: { at: giftPose(kind, position, chain(turn(vec(0, 1, 0), t * 5), giftFacing(kind)), scale) } };
  }

  shoot({ width, height }: Size): { shot: Shot; draws: Draw[] } {
    const { pack, gifts, seen, gulp, ring, show } = this;
    const draws: Draw[] = [];
    const wobble = swing(gulp, 4.5, 19) * .05;
    const base = hinge(vec(), identity, vec(1 + wobble * .4, 1 - wobble * .5, 1 + wobble * .4));
    const put = (name: string, at: Affine = still, extra: Partial<Draw & Instance> = {}): void => {
      const { tint, glow, ...rest } = extra;
      draws.push({ pack, mesh: pack.meshes.get(name)!, instances: [{ at: place(base, at), tint, glow }], ...rest });
    };
    const crank = seen * TAU * .85 + this.spin;
    put('frame');
    put('horn', hinge(throat, identity, vec(1 + wobble * 2.6, 1 - wobble * 2.2, 1 + wobble * 2.6)));
    for (const { mesh, pivot, ratio } of gears) put(mesh, hinge(pivot, turn(vec(0, 0, 1), crank * ratio)));
    for (const { mesh, pivot, phase, rate } of bars) {
      put(mesh, hinge(pivot, identity, vec(1, .82 + .3 * Math.sin(crank * rate + phase), 1)));
    }
    put('crank', hinge(crankHub, turn(vec(1, 0, 0), crank)));
    put('lamp', still, { glow: .1 + 2.4 * Math.max(decay(gulp, 2.6), this.shown * .8) });
    put('bell', hinge(bellTop, chain(turn(vec(0, 0, 1), swing(ring, 1.7, 26) * .09), turn(vec(1, 0, 0), swing(ring, 1.7, 21) * .06))));
    const reach = ring === null ? 0 : ring < .07 ? smooth(0, .07, ring) : Math.exp(-(ring - .07) * 7) * Math.cos((ring - .07) * 30);
    put('striker', hinge(strikerFoot, turn(vec(0, 0, 1), .227 * reach)));
    const nod = hinge(televisionNeck, chain(turn(vec(0, 0, 1), swing(show, 3.2, 15) * .07 - wobble * .5), turn(televisionRight, swing(show, 3, 12) * .05)));
    put('tv', nod);
    const flicker = show !== null && show < .4 ? .6 + .4 * Math.sin(show * 90) : 1;
    put('tv_screen', nod, { picture: this.shown > .01 ? (this.submittedVisible ? this.submittedScreen : this.screen) : undefined, glow: this.shown * flicker * 1.15 });
    put('cartridge');
    put('cartridge_label', still, { picture: this.label });
    const landing = smooth(BENCH - .6, SEATED, seen);
    if (landing > 0) {
      const at = this.timerAt();
      const knob = pose(vec(), turn(vec(0, 0, 1), -TAU * this.knob / timer.marks));
      draws.push({ pack, mesh: pack.meshes.get('timer')!, instances: [{ at }] });
      draws.push({ pack, mesh: pack.meshes.get('timer_knob')!, instances: [{ at: place(at, knob) }] });
    }

    const flower = seen < 2 ? this.rose(seen) : undefined;
    const drop = this.fall();
    if (flower) draws.push(...this.bloom(flower, smooth(-.7, .12, seen)));
    if (drop) draws.push({ pack: gifts, mesh: gifts.meshes.get(drop.kind)!, instances: [drop.instance] });
    if (this.poured > 0) draws.push({ pack: gifts, mesh: gifts.meshes.get('coin')!, instances: this.pour.at(this.poured) });
    put('glass', still, { glass: true });

    const camera = this.camera(width, height);
    return {
      draws,
      shot: {
        camera: camera.shot,
        light: this.light(),
        ground: { y: 0, center: vec(0, 0, 20), radius: 560, color: hex('#7d1236'), strength: mix(.5, .7, this.night), foot: [86, 40, 34, .5] },
        focus: { center: camera.target, radius: Math.max(210, camera.reach * 1.75) },
      },
    };
  }

  private light(): Light {
    const { night } = this;
    const day = studioLight(hex('#ffb3c0'), dark.value, { softness: 5 });
    return {
      ...day,
      keyColor: times(day.keyColor, mix(1, .1, night)),
      sky: mixVec(day.sky, vec(.06, .05, .14), night),
      floor: mixVec(day.floor, vec(.1, .02, .06), night),
      boxes: times(day.boxes, mix(1, .28, night)),
      lantern: {
        at: add(screen.center, vec(-14, -4, 49)), color: times(vec(1.5, .5, .95), this.shown * mix(1, 4.2, night)), reach: 80,
      },
    };
  }

  private camera(width: number, height: number): { shot: Shot['camera']; target: Vec3; reach: number } {
    const at = clamp(this.seen, 0, BENCH);
    const from = stops[Math.min(Math.floor(at), BENCH - 1)]!;
    const to = stops[Math.min(Math.floor(at), BENCH - 1) + 1]!;
    const t = smooth(.2, .82, at - Math.min(Math.floor(at), BENCH - 1));
    const target = mixVec(from.target, to.target, t);
    const reach = Math.exp(mix(Math.log(from.reach), Math.log(to.reach), t)) * (1 + .3 * Math.sin(t * Math.PI));
    const azimuth = mix(from.azimuth, to.azimuth, t) + this.sway.x * .09;
    const elevation = clamp(mix(from.elevation, to.elevation, t) + this.sway.y * .05, .02, 1.2);
    const wide = width >= 900;
    const radius = wide ? Math.min(width * .29, height * .42) : Math.min(width * .46, height * .44);
    const distance = reach * height / 2 / (radius * Math.tan(FOV / 2));
    const eye = add(target, vec(
      Math.sin(azimuth) * Math.cos(elevation) * distance, Math.sin(elevation) * distance, Math.cos(azimuth) * Math.cos(elevation) * distance,
    ));
    return {
      target,
      reach,
      shot: {
        eye, target, fov: FOV, near: distance * .3, far: distance + 900,
        shift: { x: wide ? .19 * mix(from.side, to.side, t) : 0, y: 0 },
      },
    };
  }

  static readonly screenMap: Pick<Picture, 'across' | 'upward'> = {
    across: [televisionRight.x / screen.width, 0, televisionRight.z / screen.width, .5 - dot(televisionRight, screen.center) / screen.width],
    upward: [0, 1 / screen.height, 0, .5 - screen.center.y / screen.height],
  };

  static readonly labelMap: Pick<Picture, 'across' | 'upward'> = {
    across: [1 / label.width, 0, 0, .5 - label.x / label.width], upward: [0, 1 / label.height, 0, .5 - label.y / label.height],
  };
}

const FALL_TIME = .62;

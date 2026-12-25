import { describe, expect, test } from 'bun:test';
import { Body, shapeOf, World } from '../../landing/src/stage/physics.ts';
import { vec } from '../../landing/src/stage/math.ts';

describe('gift physics', () => {
  test('held body remains active beyond the normal rest limit', () => {
    const world = new World();
    const body = new Body(shapeOf([{ x: 0, y: 0, z: 0, r: 5 }]), vec(0, 20, 0));
    world.bodies.push(body);
    body.held = true;
    for (let i = 0; i < 400; i++) world.step(1 / 60);
    expect(world.asleep).toBe(false);
    body.held = false;
    world.wake();
    for (let i = 0; i < 400; i++) world.step(1 / 60);
    expect(world.asleep).toBe(true);
  });
});

// The simulation's math is independent of DOM media-query observers.
import { mock } from 'bun:test';
mock.module('../../landing/src/stage/motion.ts', () => ({ dark: { value: false } }));
const { Machine, BENCH } = await import('../../landing/src/stage/machine.ts');
const { Pit } = await import('../../landing/src/stage/pit.ts');
const pack = { meshes: new Map(), vertices: new ArrayBuffer(0), indices: new Uint32Array() };

test('rapid accepted gifts retain their actions in order, even while scrolling away', () => {
  const machine = new Machine(pack, pack);
  machine.target = BENCH;
  machine.jump();
  const events: string[] = [];
  machine.onSwallow = (kind) => events.push(kind);
  machine.onRing = () => events.push('bell');
  machine.onPour = () => events.push('coins');
  expect(machine.throw('rose', { bell: true, screen: true, coins: true, showAlert: () => events.push('rose alert') })).toBe(true);
  expect(machine.throw('heart', { bell: true, screen: true, coins: true, showAlert: () => events.push('heart alert') })).toBe(true);
  for (let i = 0; i < 150; i++) {
    // Jump out of the bench and back while the first gift is falling.
    if (i === 1) { machine.target = -1; machine.jump(); }
    if (i === 3) { machine.target = BENCH; machine.jump(); }
    machine.update(.025, false);
  }
  expect(events.filter((e) => e === 'rose' || e === 'heart')).toEqual(['rose', 'heart']);
  expect(events.filter((e) => e === 'bell')).toHaveLength(2);
  expect(events.filter((e) => e === 'coins')).toHaveLength(2);
  expect(events.filter((e) => e.endsWith(' alert'))).toEqual(['rose alert', 'heart alert']);
});

test('only accepted events enter the bounded machine queue', () => {
  const machine = new Machine(pack, pack);
  for (let i = 0; i < 16; i++) expect(machine.throw('rose', { bell: true, screen: false, coins: false })).toBe(true);
  expect(machine.throw('heart', null)).toBe(true);
  expect(machine.throw('heart', { bell: true, screen: false, coins: false })).toBe(false);
});

test('a single zero-delay gift moves and eventually settles', () => {
  const pit = new Pit(pack, { limit: 8, floorColor: () => vec() });
  pit.arrange({ width: 300, height: 240 }, { boxes: [], floor: 0, size: 1 });
  pit.rain(['rose'], .5);
  let state = pit.update(1 / 60, false);
  for (let i = 0; i < 700 && state !== 'rest'; i++) state = pit.update(1 / 60, false);
  expect(pit.count).toBe(1);
  expect(state).toBe('rest');
});

test('pausing while holding a gift releases it and allows the scene to settle', () => {
  const pit = new Pit(pack, { limit: 8, floorColor: () => vec() });
  pit.arrange({ width: 300, height: 240 }, { boxes: [], floor: 0, size: 1 });
  pit.rain(['rose'], 0);
  for (let i = 0; i < 400; i++) pit.update(1 / 60, false);
  let grabbed = false;
  for (let y = 0; y < 240 && !grabbed; y += 4)
    for (let x = 0; x < 300 && !grabbed; x += 4) grabbed = pit.grab(x, y);
  expect(grabbed).toBe(true);
  let state = pit.update(1 / 60, true);
  for (let i = 0; i < 90 && state !== 'rest'; i++) state = pit.update(1 / 60, true);
  expect(state).toBe('rest');
});

test('coin stack edits preserve pending and outgoing coins in deterministic order', async () => {
  const { CoinStacks } = await import('../../landing/src/stage/coins.ts');
  const { createHash } = await import('node:crypto');
  const coins = new CoinStacks(pack);
  const checkpoints = [];
  const size = { width: 390, height: 220 };
  for (const [stacks, levels, frames] of [[10, 2, 8], [10, 10, 10], [3, 1, 4], [10, 6, 5], [4, 0, 30], [10, 5, 50]] as const) {
    coins.set(stacks, levels);
    for (let i = 0; i < frames; i++) coins.update(1 / 60, false);
    checkpoints.push(coins.shoot(size).draws[0]!.instances);
  }
  expect(createHash('sha256').update(JSON.stringify(checkpoints)).digest('hex')).toBe('3213680ebc8b26b16202c425c327b386072a75472112cf02e5c71ef76d57d8e3');
});

test('each newly added audible coin contacts once, never on initial population or removal', async () => {
  const { CoinStacks } = await import('../../landing/src/stage/coins.ts');
  const scene = new CoinStacks(pack);
  let count = 0;
  scene.onContacts = contacts => { count += contacts; };
  scene.set(2, 2);
  for (let i = 0; i < 100; i++) scene.update(1 / 60, false);
  expect(count).toBe(0);
  scene.set(3, 3, true);
  for (let i = 0; i < 100; i++) scene.update(1 / 60, false);
  expect(count).toBe(5);
  scene.set(1, 1, true);
  for (let i = 0; i < 100; i++) scene.update(1 / 60, false);
  expect(count).toBe(5);
  scene.set(3, 3, true);
  scene.update(1 / 60, true);
  for (let i = 0; i < 100; i++) scene.update(1 / 60, false);
  expect(count).toBe(5);
});

test('machine pour precomputes one actual contact per coin in each batch', async () => {
  const { pourCoins } = await import('../../landing/src/stage/pour.ts');
  const pour = pourCoins();
  expect(pour.contacts).toHaveLength(12);
  expect(pour.contacts).toEqual([...pour.contacts].sort((a, b) => a - b));
  let previous = 0;
  for (const end of pour.batches) {
    const contacts = pour.contacts.filter(time => time > previous && time <= end);
    expect(contacts).toHaveLength(4);
    for (const time of contacts) expect(pour.at(time).length).toBeGreaterThan(0);
    previous = end;
  }
});

test('scroll motion cues follow actual rotation and never catch up after a calm jump', () => {
  const machine = new Machine(pack, pack);
  const cues: string[] = [];
  machine.onMotion = cue => cues.push(cue);
  machine.target = 2;
  for (let i = 0; i < 200; i++) machine.update(1 / 60, false);
  expect(cues.filter(cue => cue === 'start')).toHaveLength(1);
  expect(cues.filter(cue => cue === 'stop')).toHaveLength(1);
  expect(cues.filter(cue => cue === 'tooth').length).toBeGreaterThan(0);
  cues.length = 0;
  machine.target = BENCH;
  machine.update(1 / 60, true);
  for (let i = 0; i < 180; i++) machine.update(1 / 60, false);
  expect(cues).toEqual([]);
});

test('calm updates settle accepted outcomes without replaying automatic sound', () => {
  const machine = new Machine(pack, pack);
  machine.target = BENCH;
  machine.jump();
  const audio: string[] = [];
  const applied: string[] = [];
  machine.onSwallow = () => audio.push('gulp');
  machine.onGears = () => audio.push('gears');
  machine.onRing = () => audio.push('bell');
  machine.onScreen = () => audio.push('screen');
  machine.onContacts = () => audio.push('coins');
  machine.onPour = () => applied.push('pour');
  expect(machine.throw('rose', { bell: true, screen: true, coins: true, showAlert: () => applied.push('alert') })).toBe(true);
  for (let i = 0; i < 100 && audio.length === 0; i++) machine.update(.025, false);
  expect(audio).toEqual(['gulp', 'gears']);
  audio.length = 0;
  for (let i = 0; i < 5; i++) machine.update(.025, true);
  expect(applied).toEqual(['alert', 'pour']);
  for (let i = 0; i < 200; i++) machine.update(.025, false);
  expect(audio).toEqual([]);
});

test('calm scroll completion does not sound the illustrative rose', () => {
  const machine = new Machine(pack, pack);
  let gulps = 0;
  machine.onSwallow = () => gulps++;
  machine.target = 1.5;
  for (let i = 0; i < 100; i++) {
    machine.update(.01, false);
    if (machine['falling']) break;
  }
  expect(machine['falling']).toBeDefined();
  machine.update(.01, true);
  expect(gulps).toBe(0);
  machine.update(.01, false);
  expect(gulps).toBe(0);
});

test('timer detents require the visible timer and never replay hidden crossings', () => {
  const machine = new Machine(pack, pack);
  const cues: string[] = [];
  machine.onMotion = cue => cues.push(cue);
  machine.rest = 3;
  for (let i = 0; i < 180; i++) machine.update(1 / 60, false);
  expect(cues).not.toContain('detent');
  machine.target = BENCH;
  machine.jump();
  for (let i = 0; i < 180; i++) machine.update(1 / 60, false);
  expect(cues).not.toContain('detent');
  machine.rest = 0;
  for (let i = 0; i < 180; i++) machine.update(1 / 60, false);
  expect(cues).toContain('detent');
});


test('a submitted gift completed during calm cannot emit deferred bell or screen cues on resume', () => {
  const machine = new Machine(pack, pack);
  machine.target = BENCH;
  machine.jump();
  const audio: string[] = [];
  const applied: string[] = [];
  machine.onRing = () => audio.push('bell');
  machine.onScreen = () => audio.push('screen');
  machine.onGears = () => audio.push('gears');
  machine.onSwallow = () => audio.push('gulp');
  expect(machine.throw('rose', { bell: true, screen: true, coins: false, showAlert: () => applied.push('rose') })).toBe(true);
  machine.update(.025, true);
  for (let i = 0; i < 100; i++) machine.update(.025, false);
  expect(applied).toEqual(['rose']);
  expect(audio).toEqual([]);
  expect(machine.throw('heart', { bell: true, screen: true, coins: false, showAlert: () => applied.push('heart') })).toBe(true);
  for (let i = 0; i < 150; i++) machine.update(.025, false);
  expect(applied).toEqual(['rose', 'heart']);
  expect(audio).toEqual(['gulp', 'gears', 'bell', 'screen']);
});

test('reentering the story restores the current step without playing skipped cues', () => {
  const machine = new Machine(pack, pack);
  const cues: string[] = [];
  machine.onMotion = cue => cues.push(cue);
  machine.onSwallow = () => cues.push('gulp');
  machine.onRing = () => cues.push('bell');
  machine.onScreen = () => cues.push('screen');
  machine.onContacts = () => cues.push('coin');
  machine.rest = 3;
  for (const target of [3, 0, 4, 5, BENCH, 0]) {
    machine.target = target;
    machine.enter();
    for (let frame = 0; frame < 180; frame++) machine.update(1 / 60, false);
  }
  expect(cues).toEqual([]);
  machine.target = 3;
  expect(machine.update(0, false)).toBe('move');
  for (let frame = 0; frame < 180; frame++) machine.update(1 / 60, false);
  expect(cues).toContain('bell');
});

test('small scroll reversals do not retrigger the bell and TV at different refresh rates', () => {
  for (const fps of [30, 60, 120]) {
    const machine = new Machine(pack, pack);
    const cues: string[] = [];
    machine.onRing = () => cues.push('bell');
    machine.onScreen = () => cues.push('screen');
    for (const target of [3, 3.74, 3.7, 3.74, 3.7, 4, 3, 4]) {
      machine.target = target;
      for (let frame = 0; frame < fps * 2; frame++) machine.update(1 / fps, false);
    }
    expect(cues).toEqual(['bell', 'screen', 'bell', 'screen']);
  }
});

import { giftPose } from './gifts.ts';
import { hex, studioLight } from './look.ts';
import { TAU, add, clamp, random, turn, vec } from './math.ts';
import type { ModelPack } from './models.ts';
import { dark } from './motion.ts';
import type { Draw, Shot } from './renderer.ts';
import type { Progress, Scene, Size } from './studio.ts';

interface Coin {
  stack: number;
  level: number;
  wait: number;
  height: number;
  speed: number;
  resting: boolean;
  leaving: number;
  contacted: boolean;
  audible: boolean;
  twist: number;
  x: number;
  z: number;
}

const THICKNESS = 6.38;
const GRAVITY = 1500;
const DROP = 175;
const EXIT = .22;
const FOV = .44;
const target = vec(0, 47, 0);

export class CoinStacks implements Scene {
  private coins: Coin[] = [];
  onContacts: ((count: number) => void) | undefined;
  private readonly next = random(11);

  constructor(private readonly pack: ModelPack, private readonly compact: () => boolean = () => false) {}

  set(stacks: number, levels: number, audible = false): void {
    const present = new Set<number>();
    const falling = new Map<number, number>();
    for (const coin of this.coins) {
      if (!coin.leaving && (coin.stack >= stacks || coin.level >= levels)) coin.leaving = 1e-3;
      if (!coin.leaving) present.add(coin.stack * levels + coin.level);
      if (!coin.resting) falling.set(coin.stack, (falling.get(coin.stack) ?? 0) + 1);
    }
    const { next } = this;
    for (let stack = 0; stack < stacks; stack++) {
      for (let level = 0; level < levels; level++) {
        if (present.has(stack * levels + level)) continue;
        const fresh = falling.get(stack) ?? 0;
        falling.set(stack, fresh + 1);
        this.coins.push({
          stack, level, wait: stack * .035 + fresh * .075, height: level * THICKNESS + DROP, speed: 0, resting: false, leaving: 0, contacted: false, audible,
          twist: next() * TAU, x: (next() - .5) * 1.7, z: (next() - .5) * 1.7,
        });
      }
    }
  }

  leave(): void { this.silence(); }

  silence(): void { for (const coin of this.coins) coin.audible = false; }

  update(dt: number, calm: boolean): Progress {
    let busy = false;
    let contacts = 0;
    for (const coin of this.coins) {
      if (coin.leaving) {
        coin.leaving += calm ? 1 : dt;
        busy = true;
      } else if (!coin.resting) {
        busy = true;
        const floor = coin.level * THICKNESS;
        if (calm) Object.assign(coin, { height: floor, resting: true, wait: 0 });
        else if (coin.wait > 0) coin.wait -= dt;
        else {
          coin.speed -= GRAVITY * dt;
          coin.height += coin.speed * dt;
          if (coin.height > floor) continue;
          if (!coin.contacted && coin.audible) contacts++;
          coin.contacted = true;
          coin.height = floor;
          coin.speed = coin.speed < -120 ? coin.speed * -.24 : 0;
          coin.resting = coin.speed === 0;
        }
      }
    }
    if (contacts) this.onContacts?.(contacts);
    this.coins = this.coins.filter(({ leaving }) => leaving < EXIT);
    return busy ? 'move' : 'rest';
  }

  shoot({ width, height }: Size): { shot: Shot; draws: Draw[] } {
    const { pack } = this;
    const aspect = width / height;
    // A portrait or narrow stage still needs to fit all five columns.
    // Preserve the desktop camera for wider stages.
    const compact = this.compact();
    const reach = compact ? Math.max(80, 105 / Math.max(aspect, .1)) : aspect > 1.2 ? 88 * 1.65 / aspect : 104;
    const distance = Math.max(reach, 74) / Math.tan(FOV / 2);
    const eye = add(target, vec(-.34 * distance, .6 * distance, .74 * distance));
    return {
      draws: [{
        pack,
        mesh: pack.meshes.get('coin')!,
        instances: this.coins.filter(({ wait }) => wait <= 0).map(({ stack, height: y, leaving, twist, x, z }) => {
          const back = stack >= 5;
          const at = vec((stack % 5 - 2) * 39 + (back ? 14 : -6) + x, y + THICKNESS / 2 + leaving * 160, (back ? -26 : 20) + z);
          return { at: giftPose('coin', at, turn(vec(0, 1, 0), twist), (1 - clamp(leaving / EXIT)) / 1.7) };
        }),
      }],
      shot: {
        camera: { eye, target, fov: FOV, near: distance * .4, far: distance * 2.4, shift: compact ? { x: 0, y: .12 } : undefined },
        light: studioLight(hex('#ffe2ac'), dark.value, { softness: 3.2 }),
        ground: { y: 0, center: vec(), radius: 420, color: hex('#04403f'), strength: dark.value ? .7 : .55 },
        focus: { center: target, radius: 150 },
      },
    };
  }
}

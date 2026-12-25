import { watch } from 'vue';
import type { ModelPack } from './models.ts';
import { loadPack } from './model-loader.ts';
import { calm, dark } from './motion.ts';
import { Renderer, type Draw, type Shot } from './renderer.ts';
import giftsUrl from './models/gifts.bin?url';
import machineUrl from './models/machine.bin?url';
import shelfUrl from './models/shelf.bin?url';

export interface Size { width: number; height: number }

export type Progress = 'move' | 'work' | 'rest';

export interface Scene {
  update(dt: number, calm: boolean): Progress;
  shoot(size: Size): { shot: Shot; draws: Draw[] };
  enter?(): void;
  leave?(): void;
  resize?(size: Size): void;
}

const packUrls = { gifts: giftsUrl, machine: machineUrl, shelf: shelfUrl };
export type PackName = keyof typeof packUrls;

interface Slot {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  scene: Scene;
  size: Size;
  quality: number;
  motionQuality: number;
  slow: number;
  trial: number;
  visible: boolean;
  dirty: boolean;
  onFailure: () => void;
}

export interface Stage {
  wake(): void;
  dispose(): void;
}

const MAX_RATIO = 2;
const SLOW_FRAME = 1 / 42;
const TRIAL_FRAMES = 45;

export class Studio {
  readonly renderer: Renderer;
  private readonly packs = new Map<PackName, Promise<ModelPack>>();
  private readonly slots = new Map<Element, Slot>();
  private frame = 0;
  private last = 0;
  private readonly views = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      const slot = this.slots.get(target);
      if (!slot || slot.visible === isIntersecting) continue;
      slot.visible = isIntersecting;
      this.trySlot(slot, () => {
        if (isIntersecting) {
          this.fit(slot);
          slot.scene.enter?.();
        } else {
          slot.scene.leave?.();
          slot.canvas.width = slot.canvas.height = 1;
        }
      });
    }
    this.wake();
  }, { rootMargin: '12% 0%' });
  private readonly sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const slot = this.slots.get(target);
      if (slot?.visible) this.trySlot(slot, () => this.fit(slot));
    }
    this.wake();
  });

  constructor(onLost: () => void) {
    this.renderer = new Renderer({ detailed: matchMedia('(min-width: 760px)').matches, onLost });
    watch([calm, dark], () => this.repaint());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        cancelAnimationFrame(this.frame);
        this.frame = 0;
      } else {
        this.repaint();
      }
    });
  }

  pack(name: PackName): Promise<ModelPack> {
    let pack = this.packs.get(name);
    if (!pack) this.packs.set(name, pack = loadPack(packUrls[name]));
    return pack;
  }

  mount(canvas: HTMLCanvasElement, scene: Scene, onFailure: () => void): Stage {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas is not available');
    const slot: Slot = {
      canvas, context, scene, size: { width: 0, height: 0 }, quality: 1,
      motionQuality: 1, slow: 0, trial: 0, visible: false, dirty: true, onFailure,
    };
    this.slots.set(canvas, slot);
    try { this.fit(slot); }
    catch (error) { this.unmount(slot); throw error; }
    this.sizes.observe(canvas);
    this.views.observe(canvas);
    return {
      wake: () => {
        if (this.slots.get(canvas) !== slot) return;
        slot.dirty = true;
        if (slot.visible) this.wake();
      },
      dispose: () => this.unmount(slot),
    };
  }

  private unmount(slot: Slot): void {
    if (this.slots.get(slot.canvas) !== slot) return;
    this.slots.delete(slot.canvas);
    this.sizes.unobserve(slot.canvas);
    this.views.unobserve(slot.canvas);
  }

  private trySlot(slot: Slot, run: () => void): void {
    try { run(); }
    catch {
      this.unmount(slot);
      slot.onFailure();
    }
  }

  repaint(): void {
    for (const slot of this.slots.values()) slot.dirty = true;
    this.wake();
  }

  private fit(slot: Slot): void {
    const { canvas, size } = slot;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    // Bound software rasterization even on a large high-DPI display.
    const limit = this.renderer.lightweight ? Math.min(1, 800 / Math.max(width, height)) : MAX_RATIO;
    const ratio = Math.min(devicePixelRatio, limit) * slot.quality;
    const pixelsWide = Math.max(1, Math.round(width * ratio));
    const pixelsHigh = Math.max(1, Math.round(height * ratio));
    // Setting either dimension clears the canvas, even if unchanged.
    if (canvas.width !== pixelsWide) canvas.width = pixelsWide;
    if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
    slot.dirty = true;
    if (width === size.width && height === size.height) return;
    slot.size = { width, height };
    slot.scene.resize?.(slot.size);
  }

  private wake(): void {
    if (this.frame || document.hidden) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number): void => {
    this.frame = 0;
    // A fresh rAF timestamp can precede the performance.now() in wake().
    const elapsed = Math.max(0, (now - this.last) / 1000);
    this.last = now;
    let busy = false;
    for (const slot of this.slots.values()) {
      if (!slot.visible || !slot.size.width) continue;
      this.trySlot(slot, () => {
        const progress = slot.scene.update(Math.min(elapsed, .05), calm.value);
        if (progress === 'move') this.pace(slot, elapsed);
        const quality = progress === 'move' ? slot.motionQuality : 1;
        if (quality !== slot.quality) {
          slot.quality = quality;
          this.fit(slot);
        }
        if (progress === 'move') slot.dirty = true;
        if (slot.dirty && progress !== 'work') this.paint(slot);
        busy ||= progress !== 'rest';
      });
    }
    if (!busy || document.hidden) return;
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  };

  private paint(slot: Slot): void {
    const { canvas: { width, height }, context, scene, size } = slot;
    const { shot, draws } = scene.shoot(size);
    this.renderer.render(shot, draws, width, height);
    this.renderer.present(context, width, height);
    slot.dirty = false;
  }

  private pace(slot: Slot, elapsed: number): void {
    if (!elapsed || elapsed > .2) return;
    slot.trial++;
    if (elapsed > SLOW_FRAME) slot.slow++;
    if (slot.trial < TRIAL_FRAMES) return;
    // Separate thresholds prevent frequent buffer reallocations near the limit.
    if (slot.slow > TRIAL_FRAMES * .7) slot.motionQuality = Math.max(.5, slot.motionQuality - .25);
    else if (slot.slow < TRIAL_FRAMES * .1) slot.motionQuality = Math.min(1, slot.motionQuality + .25);
    slot.trial = 0;
    slot.slow = 0;
  }
}

let opening: Promise<Studio | null> | undefined;

export function openStudio(onLost: () => void): Promise<Studio | null> {
  opening ??= (async () => {
    const saving = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (saving || !('DecompressionStream' in window)) return null;
    try {
      const studio = new Studio(onLost);
      if (studio.renderer.lightweight) await studio.renderer.compile();
      else await Promise.all([studio.renderer.compile(), studio.pack('gifts')]);
      return studio;
    } catch {
      return null;
    }
  })();
  return opening;
}

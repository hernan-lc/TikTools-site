import { computed, ref, watch, type Ref } from 'vue';
import type { ModelPack } from './models.ts';
import type { PackName, Scene, Stage, Studio } from './studio.ts';

export interface Opening {
  studio: Studio;
  packs: ModelPack[];
  canvas: HTMLCanvasElement;
  signal: AbortSignal;
  mount(scene: Scene): Stage;
}

const unavailable = ref(false);
const lightweight = ref(false);

export function useStage(
  canvas: Readonly<Ref<HTMLCanvasElement | null>>, names: PackName[], open: (opening: Opening) => void | Promise<void>, margin = '100% 0%',
) {
  const missing = ref(false);
  const isStory = names.includes('machine');
  const flat = computed(() => unavailable.value || missing.value || (lightweight.value && !isStory));

  async function start(element: HTMLCanvasElement, signal: AbortSignal): Promise<void> {
    const [{ openStudio }] = await Promise.all([import('./studio.ts'), document.fonts.ready]);
    const studio = await openStudio(() => { unavailable.value = true; });
    if (!studio) {
      unavailable.value = true;
      return;
    }
    // Reserve the software rendering budget for the scroll-driven story.
    lightweight.value = studio.renderer.lightweight;
    if (flat.value || signal.aborted) return;
    const packs = await Promise.all(names.map((name) => studio.pack(name))).catch(() => null);
    if (signal.aborted) return;
    if (!packs) {
      missing.value = true;
      return;
    }
    await open({
      studio, packs, signal, canvas: element,
      mount: (scene) => {
        const stage = studio.mount(element, scene, () => { missing.value = true; });
        signal.addEventListener('abort', () => stage.dispose());
        return stage;
      },
    });
  }

  watch(canvas, (element, _, onCleanup) => {
    if (!element || flat.value) return;
    const visit = new AbortController();
    const near = new IntersectionObserver((entries) => {
      if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
      near.disconnect();
      void start(element, visit.signal).catch(() => {
        if (!visit.signal.aborted) {
          missing.value = true;
          visit.abort();
        }
      });
    }, { rootMargin: margin });
    near.observe(element);
    onCleanup(() => {
      near.disconnect();
      visit.abort();
    });
  }, { flush: 'post', immediate: true });

  return { flat };
}

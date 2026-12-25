<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, useTemplateRef, watch } from 'vue';
import type { AlertDraft } from './alert-draft.ts';
import { alertKinds, type AlertKind } from './content.ts';
import { giftPictures } from './gift-pictures.ts';
import type { StoryContent } from './story-content.ts';
import { reduced } from './stage/motion.ts';
import type { Machine, Outcome } from './stage/machine.ts';
import type { GiftKind } from './stage/gifts.ts';
import type { Stage } from './stage/studio.ts';
import { useStage } from './stage/use-stage.ts';
import * as sound from './stage/sounds.ts';

const pictures = import.meta.glob<string>('./pictures/story/*.webp', { eager: true, import: 'default' });
const stills = ['rose', 'horn', 'gears', 'bell', 'television', 'tray', 'machine'].map((name) => pictures[`./pictures/story/${name}.webp`]);

const props = defineProps<{
  content: StoryContent;
  locale: string;
  draft: AlertDraft;
  guide: (path: string) => string;
}>();

const section = useTemplateRef('section');
const canvas = useTemplateRef('canvas');
const active = ref(0);
const night = ref(0);
const giftOf: Record<AlertKind, GiftKind> = { gift: 'rose', follow: 'heart', comment: 'bubble' };
const tones: Record<AlertKind, [string, string]> = { gift: ['#ff3f6b', '#5b1aa8'], follow: ['#ff7a45', '#c9155f'], comment: ['#16c7c1', '#1b4fae'] };

const rule = reactive({ event: 'gift' as AlertKind, bell: true, screen: true, coins: true, wait: 3 });
const waits = [0, 3, 10];
const rest = ref(0);
const points = ref(0);
const outcome = ref<'ready' | 'ran' | 'idle' | 'resting' | 'busy'>('ready');
const completed = ref<{ event: AlertKind; name: string; actions: Outcome; points: number }>();
let alertFor: ((event: AlertKind) => () => void) | undefined;
const loud = sound.soundEnabled;
const enablingSound = sound.soundEnabling;
const status = computed(() => {
  const { status: copy, results } = props.content.bench;
  if (outcome.value === 'resting') return copy.resting.replace('{seconds}', String(rest.value));
  if (outcome.value !== 'ran') return copy[outcome.value];
  const submitted = completed.value!;
  const done = [submitted.actions.bell && results.bell, submitted.actions.screen && results.screen, submitted.actions.coins && results.coins.replace('{points}', String(submitted.points))]
    .filter((result): result is string => Boolean(result));
  const arrived = props.content.bench.arrived[submitted.event].replace('{name}', () => submitted.name);
  const list = new Intl.ListFormat(props.locale, { type: 'conjunction' }).format(done);
  return props.content.bench.report.replace(/\{arrived\}|\{results\}/g, (token) => token === '{arrived}' ? arrived : list);
});

const idle = (run: () => void): void => {
  if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 60 });
  else setTimeout(run, 16);
};

let machine: Machine | undefined;
let stage: Stage | undefined;
let countdown: ReturnType<typeof setInterval> | undefined;
let cooldownUntil = 0;
let repaint: (() => Promise<void>) | undefined;

const { flat: unavailable } = useStage(canvas, ['machine', 'gifts'], async ({ studio, packs, signal, mount }) => {
  const [{ Machine }, pictures] = await Promise.all([import('./stage/machine.ts'), import('./stage/pictures.ts')]);
  if (signal.aborted) return;
  const toy = new Machine(packs[0]!, packs[1]!);
  toy.label = { texture: studio.renderer.picture(pictures.cartridgeLabel('brand', '#ffbf3a', 'TikTools')), ...Machine.labelMap };
  let screen: WebGLTexture | undefined;
  let repaintVersion = 0;
  let submittedScreen: WebGLTexture | undefined;
  signal.addEventListener('abort', () => {
    studio.renderer.deletePicture(toy.label?.texture);
    studio.renderer.deletePicture(screen);
    studio.renderer.deletePicture(submittedScreen);
  }, { once: true });
  const icons = {} as Partial<Record<AlertKind, HTMLImageElement>>;
  for (const event of alertKinds) {
    const icon = new Image();
    icon.src = giftPictures[event];
    icons[event] = icon;
    void icon.decode().catch(() => {});
  }
  alertFor = (event) => {
    const { name, messages, defaults, roses } = props.draft;
    const message = messages[event].trim() || defaults[event];
    return () => {
      if (signal.aborted) return;
      const icon = icons[event];
      if (!icon?.complete || !icon.naturalWidth) return;
      submittedScreen = studio.renderer.picture(pictures.broadcast({
        name, message, count: event === 'gift' ? roses : undefined, icon, tone: tones[event],
      }), submittedScreen);
      toy.submittedScreen = { texture: submittedScreen, ...Machine.screenMap };
    };
  };
  repaint = async () => {
    const version = ++repaintVersion;
    const { event } = rule;
    const { name, messages, defaults, roses } = props.draft;
    const message = messages[event].trim() || defaults[event];
    const icon = new Image();
    icon.src = giftPictures[event];
    try { await icon.decode(); } catch { return; }
    if (signal.aborted || version !== repaintVersion) return;
    screen = studio.renderer.picture(pictures.broadcast({
      name, message, count: event === 'gift' ? roses : undefined, icon, tone: tones[event],
    }), screen);
    toy.screen = { texture: screen, ...Machine.screenMap };
    stage?.wake();
  };
  await repaint();
  if (signal.aborted) return;
  toy.onNight = (value) => { night.value = Math.round(value * 100) / 100; };
  toy.lead = sound.lead;
  toy.onRing = at => playEffect(() => sound.ring(at));
  toy.onGears = () => playEffect(sound.gears);
  toy.onScreen = () => playEffect(sound.television);
  toy.onContact = at => playEffect(() => sound.coinContact(at));
  toy.onTurn = speed => playEffect(() => sound.machinery(speed));
  const motionCues = {
    tooth: sound.gearTooth, detent: sound.detent, slide: sound.slide, seat: sound.seat,
    start: sound.mechanismStart, stop: sound.mechanismStop,
  };
  toy.onMotion = (cue, at) => playEffect(() => motionCues[cue](at));
  toy.onSwallow = (_kind, at) => playEffect(() => sound.gulp(at));
  machine = toy;
  stage = mount(toy);
  const prepare = (): void => { if (!signal.aborted && !toy.prepare(6)) idle(prepare); };
  idle(prepare);
  signal.addEventListener('abort', () => {
    machine = undefined;
    stage = undefined;
    repaint = undefined;
    alertFor = undefined;
  }, { once: true });
  wind();
  measureStory();
  follow();
}, '120% 0%');
const flat = computed(() => unavailable.value || reduced.value);

let followFrame = 0;
let centers: number[] = [];
let measuredSteps: HTMLElement[] = [];
let covered = 0;

// Step centers are invariant under scrolling. Refresh them after layout
// changes; during scroll only read the section's position.
function measureStory(): void {
  const root = section.value;
  if (!root) return;
  measuredSteps = [...root.querySelectorAll<HTMLElement>('.story-step')];
  const origin = root.getBoundingClientRect().top;
  centers = measuredSteps.map(step => {
    const { top, height } = step.getBoundingClientRect();
    return top + height / 2 - origin;
  });
  covered = innerWidth < 900 && !flat.value ? canvas.value?.clientHeight ?? 0 : 0;
}

function follow(): void {
  const root = section.value;
  if (!root || !centers.length) return;
  const middle = (covered + innerHeight) / 2 - root.getBoundingClientRect().top;
  const next = centers.findIndex(center => center > middle);
  const at = next === 0 ? (middle - centers[0]!) / innerHeight
    : next < 0 ? centers.length - 1
    : next - (centers[next]! - middle) / (centers[next]! - centers[next - 1]!);
  active.value = Math.max(0, Math.round(at));
  if (!machine) return;
  const frame = canvas.value!.getBoundingClientRect();
  machine.window = {
    top: Math.min(1, Math.max(0, -frame.top / frame.height)), bottom: Math.min(1, Math.max(0, (innerHeight - frame.top) / frame.height)),
  };
  const target = Math.max(-1, at);
  if (machine.target === target) return;
  machine.target = target;
  stage?.wake();
}

function scheduleFollow(): void {
  if (followFrame) return;
  followFrame = requestAnimationFrame(() => {
    followFrame = 0;
    follow();
  });
}

let geometry: ResizeObserver | undefined;
function refreshGeometry(): void {
  measureStory();
  scheduleFollow();
}

function wind(): void {
  if (!machine) return;
  machine.rest = rest.value || rule.wait;
  stage?.wake();
}

function lean(event: PointerEvent): void {
  if (!machine || event.pointerType === 'touch' || flat.value) return;
  machine.lean(event.clientX / innerWidth * 2 - 1, event.clientY / innerHeight * 2 - 1);
  stage?.wake();
}

function tickCooldown(): void {
  rest.value = Math.max(0, Math.ceil((cooldownUntil - performance.now()) / 1000));
  if (rest.value > 0) return;
  clearInterval(countdown);
  if (outcome.value === 'resting') outcome.value = 'ready';
}

function playEffect(effect: () => void): void {
  sound.effect(effect);
}

function send(): void {
  playEffect(sound.wood);
  tickCooldown();
  const act: Outcome | null = rest.value > 0 ? null : { bell: rule.bell, screen: rule.screen, coins: rule.coins };
  if (!act) {
    outcome.value = 'resting';
    return;
  }
  if (act.screen && alertFor) act.showAlert = alertFor(rule.event);
  if ((act.bell || act.screen || act.coins) && machine && !flat.value && !machine.throw(giftOf[rule.event], act)) {
    outcome.value = 'busy';
    return;
  }
  stage?.wake();
  // Flat rendering is a visual fallback, not a silent simulation. Only
  // accepted actions play, after the visitor explicitly enables sound.
  if ((!machine || flat.value) && (act.bell || act.screen || act.coins)) {
    playEffect(sound.gulp);
    playEffect(sound.gears);
    // Keep the order and pace of the animated machine.
    if (act.bell) playEffect(() => sound.ring({ in: .62 }));
    if (act.screen) playEffect(() => sound.television({ in: .7 }));
    if (act.coins) playEffect(() => sound.coinContacts(10, 1));
  }
  if (act.coins) points.value += 10;
  completed.value = { event: rule.event, name: props.draft.name, actions: { bell: act.bell, screen: act.screen, coins: act.coins }, points: points.value };
  outcome.value = act.bell || act.screen || act.coins ? 'ran' : 'idle';
  cooldownUntil = performance.now() + rule.wait * 1000;
  rest.value = rule.wait;
  clearInterval(countdown);
  if (rule.wait) countdown = setInterval(tickCooldown, 250);
}

const toggleSound = sound.toggleSound;

const listening = new AbortController();
onMounted(() => {
  const { signal } = listening;
  measureStory();
  geometry = new ResizeObserver(refreshGeometry);
  geometry.observe(section.value!);
  for (const step of measuredSteps) geometry.observe(step);
  addEventListener('scroll', scheduleFollow, { signal, passive: true });
  addEventListener('resize', refreshGeometry, { signal, passive: true });
  section.value!.addEventListener('pointermove', lean, { signal, passive: true });
  follow();
});
onUnmounted(() => {
  listening.abort();
  geometry?.disconnect();
  cancelAnimationFrame(followFrame);
  clearInterval(countdown);
});
watch(() => [rule.event, props.draft.name, props.draft.messages, props.draft.roses], () => void repaint?.(), { deep: true });
watch(flat, () => void nextTick(refreshGeometry));
watch([rest, () => rule.wait], wind);
</script>

<template>
  <section ref="section" class="story" :data-mode="flat ? 'flat' : 'live'" :data-night="night > .5 || undefined" :style="{ '--night': night }">
    <div v-if="!flat" class="story-stage" aria-hidden="true"><canvas ref="canvas"></canvas></div>
    <div class="story-steps">
      <article class="story-step" :data-active="active === 0 || undefined">
        <div class="story-text">
          <h2>{{ content.title }}</h2>
          <p>{{ content.lead }}</p>
          <a class="story-skip" href="#demo">{{ content.skip }}</a>
        </div>
        <img v-if="flat" class="story-still" :src="stills[0]" alt="" width="1000" height="1000" loading="lazy" />
      </article>
      <article v-for="(stop, index) in content.stops" :key="stop.title" class="story-step" :data-side="index > 0 ? 'end' : undefined" :data-active="active === index + 1 || undefined">
        <div class="story-text">
          <h3>{{ stop.title }}</h3>
          <p>{{ stop.text }}</p>
          <a :href="guide(stop.guide)">{{ stop.link }}</a>
        </div>
        <img v-if="flat" class="story-still" :src="stills[index + 1]" alt="" width="1000" height="1000" loading="lazy" />
      </article>
      <article class="story-step story-bench" :data-active="active === content.stops.length + 1 || undefined">
        <form class="bench" @submit.prevent="send">
          <h3>{{ content.bench.title }}</h3>
          <fieldset>
            <legend>{{ content.bench.when }}</legend>
            <div class="bench-events">
              <label v-for="kind in alertKinds" :key="kind">
                <input v-model="rule.event" type="radio" name="event" :value="kind" @change="sound.effect(sound.wood)" />
                <img :src="giftPictures[kind]" alt="" width="256" height="256" />{{ content.bench.events[kind] }}
              </label>
            </div>
          </fieldset>
          <fieldset>
            <legend>{{ content.bench.then }}</legend>
            <label v-for="action in (['bell', 'screen', 'coins'] as const)" :key="action" class="bench-switch">
              <input v-model="rule[action]" type="checkbox" role="switch" @change="sound.effect(sound.switchClick)" />{{ content.bench.actions[action] }}
            </label>
          </fieldset>
          <fieldset>
            <legend>{{ content.bench.wait }}</legend>
            <div class="bench-waits">
              <label v-for="seconds in waits" :key="seconds"><input v-model="rule.wait" type="radio" name="wait" :value="seconds" @change="sound.effect(sound.lever)" />{{ seconds }} s</label>
            </div>
          </fieldset>
          <div class="bench-go">
            <button type="submit">{{ content.bench.throw[rule.event] }}</button>
            <button type="button" v-if="sound.supported()" class="bench-sound" :aria-pressed="loud" :disabled="enablingSound" @click="toggleSound">{{ content.bench.sound }}</button>
          </div>
          <output aria-live="polite">{{ status }}</output>
        </form>
        <img v-if="flat" class="story-still" :src="stills[content.stops.length + 1]" alt="" width="1000" height="1000" loading="lazy" />
      </article>
    </div>
  </section>
</template>

<style scoped src="./story.css"></style>

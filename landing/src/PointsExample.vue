<script setup lang="ts">
import { computed, ref, useTemplateRef, watch, nextTick } from 'vue';
import coinPicture from './pictures/coin.webp';
import type { LandingContent } from './content.ts';
import type { SectionsContent } from './sections-content.ts';
import type { CoinStacks } from './stage/coins.ts';
import type { Stage } from './stage/studio.ts';
import * as sound from './stage/sounds.ts';
import { calm } from './stage/motion.ts';
import { useStage } from './stage/use-stage.ts';

const props = defineProps<{ viewer: string; content: LandingContent; sections: SectionsContent; guide: string }>();

const POINTS_PER_LEVEL = 25;
const rate = ref(2);
const messages = ref(10);
const total = computed(() => rate.value * messages.value);
const level = computed(() => props.sections.level.replace('{level}', String(1 + Math.floor(total.value / POINTS_PER_LEVEL))));

const canvas = useTemplateRef('canvas');
let stacks: CoinStacks | undefined;
let stage: Stage | undefined;

const { flat } = useStage(canvas, ['gifts'], async ({ packs, signal, mount }) => {
  const { CoinStacks } = await import('./stage/coins.ts');
  if (signal.aborted) return;
  const compact = matchMedia('(max-width: 759px)');
  stacks = new CoinStacks(packs[0]!, () => compact.matches);
  stacks.lead = sound.lead;
  stacks.onContact = at => { if (inWindow()) sound.effect(() => sound.coinContact(at)); };
  stage = mount(stacks);
  stacks.set(messages.value, rate.value);
  stage.wake();
  signal.addEventListener('abort', () => { stacks = undefined; stage = undefined; }, { once: true });
}, '-12% 0%');

function inWindow(): boolean {
  const frame = canvas.value?.getBoundingClientRect();
  return Boolean(frame && frame.bottom > 0 && frame.top < innerHeight);
}

watch(sound.soundEnabled, enabled => { if (!enabled) stacks?.silence(); });

watch([messages, rate], async ([nextStacks, nextRate], [oldStacks, oldRate]) => {
  if (stacks && !flat.value && !calm.value) {
    stacks.set(nextStacks, nextRate, sound.soundEnabled.value && !document.hidden);
    stage?.wake();
    return;
  }
  stacks?.set(nextStacks, nextRate);
  stage?.wake();
  // The static/reduced-motion view updates in one paint. Count new physical
  // positions rather than net points (a reshape may add and remove coins).
  const count = nextStacks * nextRate - Math.min(nextStacks, oldStacks) * Math.min(nextRate, oldRate);
  if (count > 0 && (flat.value || stacks)) {
    await nextTick();
    sound.coinContacts(count);
  }
});
</script>

<template>
  <section class="points point-example">
    <div class="points-inside">
      <div class="points-copy">
        <h2>{{ content.pointsTitle }}</h2>
        <p>{{ content.pointsText }}</p>
      </div>
      <div class="points-sample">
        <div class="coins-stage" aria-hidden="true">
          <canvas v-if="!flat" ref="canvas"></canvas>
          <div v-else class="flat-stacks">
            <i v-for="message in messages" :key="message" :data-empty="rate === 0 || undefined" :style="{ '--coins': rate, '--coin-face': `url(${coinPicture})` }"></i>
          </div>
        </div>
        <div class="score">
          <bdi>{{ viewer }}</bdi>
          <output>{{ total }} {{ total === 1 ? content.point : content.points }}</output>
          <div class="score-level">
            <span>{{ level }}</span>
            <svg viewBox="0 0 400 18" aria-hidden="true">
              <path class="track" d="M9 9H391" />
              <path class="earned" d="M9 9H391" pathLength="100" stroke-dasharray="100" :stroke-dashoffset="100 - total" />
              <path class="ticks" d="M104.5 3v12M200 3v12M295.5 3v12" />
            </svg>
          </div>
        </div>
      </div>
      <div class="points-controls">
        <label>{{ content.rate }}
          <span aria-hidden="true">{{ rate }}</span>
          <input v-model.number="rate" class="fader" type="range" :aria-label="content.rate" min="0" max="10" :style="{ '--at': rate / 10 }" />
        </label>
        <label>{{ content.messages }}
          <span aria-hidden="true">{{ messages }}</span>
          <input v-model.number="messages" class="fader" type="range" :aria-label="content.messages" min="1" max="10"
            :style="{ '--at': (messages - 1) / 9 }" />
        </label>
        <p>{{ sections.levelNote }}</p>
        <a :href="guide">{{ content.pointGuide }}</a>
      </div>
    </div>
  </section>
</template>

<style scoped>
.points {
  --set: #11b5b1; --set-ink: #04211f; --set-soft: #053f3d; --groove: #04211f; --level: #ffd25e;
  background: radial-gradient(ellipse 60% 74% at 34% 72%, color-mix(in oklab, var(--set), white 34%), transparent), var(--set);
  color: var(--set-ink); overflow: clip;
}
.points-inside {
  display: grid; grid-template: "sample copy" auto "sample controls" 1fr / minmax(0, 7fr) minmax(0, 5fr); gap: 0 5%;
  width: var(--page-width); margin-inline: auto;
}
.points-copy { grid-area: copy; padding-top: clamp(48px, 7vw, 112px); }
.points p { color: var(--set-soft); font-size: clamp(16px, 1.25vw, 19px); line-height: 1.52; text-wrap: pretty; }
.points-copy p { margin-top: 16px; }
.points-sample { grid-area: sample; position: relative; min-width: 0; min-height: clamp(480px, 52vw, 740px); }
.coins-stage { position: absolute; inset: 0; }
.points-sample canvas { position: absolute; inset: 0 -10% 0 -18%; width: 128%; height: 100%; }
.score { position: relative; z-index: 1; display: grid; justify-items: start; gap: 2px; padding-top: clamp(48px, 7vw, 112px); }
.score bdi { max-width: 100%; overflow: hidden; text-overflow: ellipsis; font-size: clamp(18px, 1.7vw, 25px); font-weight: 660; line-height: 1.2; }
.score output { font-size: clamp(50px, 7.4vw, 116px); font-weight: 780; letter-spacing: -.055em; line-height: .94; font-variant-numeric: tabular-nums; white-space: nowrap; }
.score-level { display: flex; align-items: center; gap: 14px; margin-top: 14px; font-size: clamp(16px, 1.35vw, 20px); font-weight: 680; }
.score-level svg { width: clamp(170px, 21vw, 300px); height: auto; }
.score-level path { fill: none; stroke-width: 14; stroke-linecap: round; }
.score-level .track { stroke: #04211f3d; }
.score-level .earned { stroke: #ffd25e; }
.score-level .ticks { stroke: var(--set-ink); stroke-width: 2.5; stroke-linecap: butt; opacity: .55; }
.points-controls { grid-area: controls; display: grid; align-content: start; justify-items: start; gap: 22px; margin-top: 30px; padding-bottom: clamp(48px, 7vw, 112px); }
.points-controls label { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 6px; width: 100%; font-size: 17px; font-weight: 640; }
.points-controls label span { font-size: 26px; font-weight: 760; font-variant-numeric: tabular-nums; line-height: 1; }
.points-controls input { grid-column: 1 / -1; }
.points-controls a { display: inline-flex; align-items: center; min-height: 44px; margin-top: -10px; font-weight: 660; text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 5px; }
.points-controls a:hover { text-decoration-thickness: 4px; }
.flat-stacks { position: absolute; inset: auto 0 9%; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); align-items: end; gap: 26px 10px; }
.flat-stacks i {
  --edge: 13px;
  position: relative; height: calc(var(--coins) * var(--edge)); border-radius: 0 0 50% 50% / 0 0 18px 18px;
  background: repeating-linear-gradient(to top, #b97a12 0 2px, #ffcf5a 3px 8px, #f0a92c 9px 11px, #b97a12 12px 13px);
}
.flat-stacks i::before {
  content: ""; position: absolute; inset: -17px 0 auto; height: 34px; border-radius: 50%;
  background: radial-gradient(ellipse, #ffd874 52%, #f2ac30 54% 60%, #ffe29a 62% 92%, #c98a1c); opacity: min(1, var(--coins));
}
@media (max-width: 759px) {
  .points-inside { grid-template: "copy" "sample" "controls" / minmax(0, 1fr); }
  .points-sample { display: flex; flex-direction: column-reverse; min-height: 0; gap: 10px; }
  .coins-stage { position: relative; inset: auto; height: clamp(190px, 53vw, 280px); }
  .points-sample canvas { inset: 0; width: 100%; height: 100%; }
  .flat-stacks { inset: 0 4% 0; place-content: center; gap: 16px 9px; padding-top: 16px; }
  .flat-stacks i {
    --edge: clamp(4px, 1.35vw, 7px);
    border-radius: 0 0 50% 50% / 0 0 9px 9px;
    background: repeating-linear-gradient(to top, #956416 0 10%, #e9ae41 15% 26%, #ffd578 38% 63%, #bc7d20 80% 100%);
    background-size: 100% var(--edge);
    width: 90%; justify-self: center;
    filter: drop-shadow(0 3px 2px #043a3544);
  }
  .flat-stacks i[data-empty] { filter: none; }
  .flat-stacks i::before {
    inset: -11px 0 auto; height: 23px;
    background: var(--coin-face) center / 100% 100% no-repeat;
    border-radius: 50%;
  }
  .score-level { gap: 8px; width: 100%; }
  .score-level svg { flex: 1; min-width: 0; max-width: 300px; }
  .score { padding-top: 26px; }
  .score output { max-width: 100%; font-size: clamp(37px, 13vw, 76px); white-space: normal; overflow-wrap: anywhere; }
  .points-controls { margin-top: 0; }
}
@media (prefers-reduced-motion: no-preference) {
  .score-level .earned { transition: stroke-dashoffset .4s ease-out; }
}
html.dark .points { --groove: #7fb9b5; --set: #07393b; --set-ink: #e9fffb; --set-soft: #a5dcd8; }
html.dark .points { background: radial-gradient(ellipse 60% 74% at 34% 72%, #0f5f60, transparent), var(--set); }
html.dark .points .track { stroke: #ffffff30; }
</style>

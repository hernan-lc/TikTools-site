import { expect, test, type Page } from '@playwright/test';
import { docLocales, trackPageErrors, viewport } from './support/index.ts';
import { cartridgeIds, sectionsContent } from '../../landing/src/sections-content.ts';
import { providerContent, providers } from '../../landing/src/providers-content.ts';
import { storyContent } from '../../landing/src/story-content.ts';

/** Six stops of the story and the bench at its end. */
const STORY_STEPS = 7;
/** Painted pixels below this share mean that a scene came out empty. */
const MIN_PAINTED_SHARE = .02;
/** Shader compilation without a graphics card. */
const SOFTWARE_RENDER_TIMEOUT = 20_000;

const copy = storyContent.es;

/** The landing keeps its pictures on a software renderer, which is all a test browser has. */
async function pretendGraphicsCard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const { getParameter } = WebGL2RenderingContext.prototype;
    WebGL2RenderingContext.prototype.getParameter = function (name) {
      const value = getParameter.call(this, name);
      return typeof value === 'string' ? 'Graphics card' : value;
    };
  });
}

function trackModels(page: Page): string[] {
  const models: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('.bin')) models.push(request.url());
  });
  return models;
}

const paintedShare = (page: Page, canvas: string): Promise<number> =>
  page.locator(canvas).evaluate((node) => {
    if (!(node instanceof HTMLCanvasElement) || node.width < 2) return 0;
    const pixels = node.getContext('2d')?.getImageData(0, 0, node.width, node.height).data ?? [];
    let painted = 0;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i]! > 200) painted++;
    return painted / (node.width * node.height);
  });

test('without WebGL 2 every toy is a picture and no model is downloaded', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, options?: unknown) {
      return kind === 'webgl2' ? null : original.call(this, kind, options);
    } as typeof original;
  });
  const errors = trackPageErrors(page);
  const models = trackModels(page);
  await page.goto('landing/es/');
  await expect(page.locator('.landing-hero .heap')).toBeVisible();
  const stills = page.locator('.story-still');
  await expect(stills).toHaveCount(STORY_STEPS);
  const pictures = [...await stills.all(), ...await page.getByRole('tab').locator('img').all(), page.locator('.landing-cta .heap')];
  for (const picture of pictures) {
    await picture.scrollIntoViewIfNeeded();
    await expect.poll(() => picture.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
  }
  await expect(page.locator('.flat-stacks i')).toHaveCount(10);
  await expect(page.locator('.gift-pit.loose img')).toHaveCount(5);
  await expect(page.locator('main canvas')).toHaveCount(1);
  expect(models).toEqual([]);
  expect(errors).toEqual([]);
});

test('with a graphics card the gifts, coins and cartridges are drawn in 3D', async ({ page }) => {
  test.slow();
  const errors = trackPageErrors(page);
  const workers: string[] = [];
  page.on('worker', worker => workers.push(worker.url()));
  await pretendGraphicsCard(page);
  await page.setViewportSize({ width: 760, height: 600 });
  await page.goto('landing/es/');
  for (const scene of ['.landing-hero > .gift-pit', '.points-sample canvas', '.shelf canvas']) {
    await page.locator(scene).scrollIntoViewIfNeeded();
    await expect.poll(() => paintedShare(page, scene), { message: `${scene} must not stay empty`, timeout: SOFTWARE_RENDER_TIMEOUT })
      .toBeGreaterThan(MIN_PAINTED_SHARE);
  }
  await expect(page.locator('.heap, .flat-stacks')).toHaveCount(0);
  expect(workers.some(url => url.includes('model-worker'))).toBe(true);
  expect(errors).toEqual([]);
});

test('a rule built on the bench runs its actions and then rests', async ({ page }) => {
  await page.goto('landing/es/');
  const bench = page.locator('.bench');
  const status = bench.locator('output');
  const { bench: words } = copy;
  await expect(status).toHaveText(words.status.ready);
  await bench.getByText(words.events.comment, { exact: true }).click();
  await bench.getByRole('switch', { name: words.actions.screen }).uncheck();
  await bench.getByRole('button', { name: words.throw.comment, exact: true }).click();
  await expect(status).toContainText(words.arrived.comment.replace('{name}', 'Luna'));
  await expect(status).toContainText(words.results.coins.replace('{points}', '10'));
  await expect(status).not.toContainText(words.results.screen);
  await bench.getByRole('button', { name: words.throw.comment, exact: true }).click();
  await expect(status).toHaveText(new RegExp(words.status.resting.replace('{seconds}', '[1-3]')));
  await expect(status).toHaveText(words.status.ready);
});

test('a bench rule without actions says so instead of pretending to work', async ({ page }) => {
  await page.goto('landing/es/');
  const bench = page.locator('.bench');
  for (const action of await bench.getByRole('switch').all()) await action.uncheck();
  await bench.getByRole('button', { name: copy.bench.throw.gift, exact: true }).click();
  await expect(bench.locator('output')).toHaveText(copy.bench.status.idle);
});

test('bench results stay tied to the submitted event and insert viewer text literally', async ({ page }) => {
  await page.goto('landing/en/');
  const bench = page.locator('.bench');
  const words = storyContent.en.bench;
  const status = bench.locator('output');
  await page.getByRole('textbox', { name: 'Viewer name' }).fill('$&{results}');
  await bench.getByText('0 s', { exact: true }).click();
  await bench.getByRole('button', { name: words.throw.gift }).click();
  await expect(status).toContainText('$&{results} sent a rose');
  await expect(status).toContainText('10 points');
  const previous = await status.innerText();
  await bench.getByText(words.events.follow, { exact: true }).click();
  await bench.getByRole('switch', { name: words.actions.screen }).uncheck();
  await page.getByRole('textbox', { name: 'Viewer name' }).fill('Nova');
  await expect(status).toHaveText(previous);
  await bench.getByRole('button', { name: words.throw.follow }).click();
  await expect(status).toContainText('Nova followed you');
  await expect(status).toContainText('20 points');
  await expect(status).not.toContainText(words.results.screen);
  await expect(bench.getByRole('button', { name: words.sound })).toHaveAttribute('aria-pressed', 'false');
});

test.describe('mobile bench audio', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  for (const legacy of [false, true]) {
    test(`flat rendering plays opted-in effects and respects mute (${legacy ? 'legacy audio APIs' : 'standard audio APIs'})`, async ({ page }) => {
      const errors = trackPageErrors(page);
      await page.addInitScript((legacy) => {
        if (legacy) {
          Object.defineProperty(window, 'webkitAudioContext', { value: window.AudioContext });
          Object.defineProperty(window, 'AudioContext', { value: undefined });
          Object.defineProperty(AbortSignal, 'timeout', { value: undefined });
        }
        let decoded = 0;
        const context = (window.AudioContext ?? (window as any).webkitAudioContext).prototype;
        const decode = context.decodeAudioData;
        context.decodeAudioData = async function (...args: any[]) {
          const buffer = await decode.apply(this, args);
          document.documentElement.dataset.audioDecoded = String(++decoded);
          return buffer;
        };
        let starts = 0;
        const originalStart = AudioBufferSourceNode.prototype.start;
        document.addEventListener('DOMContentLoaded', () => {
          document.documentElement.dataset.audioStarts = '0';
          document.documentElement.dataset.audioDecoded = '0';
        }, { once: true });
        AudioBufferSourceNode.prototype.start = function (...args: Parameters<AudioBufferSourceNode['start']>) {
          originalStart.apply(this, args);
          if (this.buffer && this.buffer.duration > 0) starts++;
          document.documentElement.dataset.audioStarts = String(starts);
        };
      }, legacy);
      await page.goto('landing/es/');
      await expect(page.locator('.story')).toHaveAttribute('data-mode', 'flat');
      const bench = page.locator('.bench');
      const sound = bench.getByRole('button', { name: copy.bench.sound });
      const send = bench.getByRole('button', { name: copy.bench.throw.gift });
      const count = () => page.locator('html').getAttribute('data-audio-starts');
      await bench.getByText('0 s', { exact: true }).tap();
      await send.tap();
      expect(await count()).toBe('0');
      await sound.tap();
      await expect(sound).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('html')).toHaveAttribute('data-audio-decoded', '25');
      await send.tap();
      await expect.poll(count).toBe('15');
      await sound.tap();
      await expect(sound).toHaveAttribute('aria-pressed', 'false');
      await send.tap();
      expect(await count()).toBe('15');
      expect(errors).toEqual([]);
    });
  }
});

test('plugin cartridges are tabs for the keyboard', async ({ page }) => {
  await page.goto('landing/en/');
  const { cartridges } = sectionsContent.en.plugins;
  const tabs = page.locator('.shelf').getByRole('tab');
  const details = page.getByRole('tabpanel');
  await expect(tabs).toHaveCount(cartridgeIds.length);
  await tabs.first().focus();
  for (const [key, id] of [['ArrowRight', 'minecraft'], ['End', 'own'], ['ArrowRight', 'hotkeys'], ['ArrowLeft', 'own'], ['Home', 'hotkeys']] as const) {
    await page.keyboard.press(key);
    const tab = page.locator(`#cartridge-${id}`);
    await expect(tab).toBeFocused();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(details).toContainText(cartridges[id].does);
  }
  await expect(page.locator('.shelf [role="tab"][tabindex="0"]')).toHaveCount(1);
});

test('answers open one by one and stay open', async ({ page }) => {
  await page.goto('landing/es/');
  const [first, second] = sectionsContent.es.questions;
  for (const { question, answer } of [first!, second!]) {
    await expect(page.getByText(answer)).toBeHidden();
    await page.getByText(question).click();
    await expect(page.getByText(answer)).toBeVisible();
  }
  await expect(page.getByText(first!.answer)).toBeVisible();
});

for (const locale of docLocales) {
  test(`${locale}: every guide linked from the landing exists and the page fits a small phone`, async ({ page }) => {
    await page.setViewportSize({ ...viewport.mobile, width: 320 });
    await page.goto(`landing/${locale}/`);
    await expect(page.locator('.story-step')).toHaveCount(STORY_STEPS);
    const provider = page.locator('#providers');
    await expect(provider.getByRole('heading')).toHaveText(providerContent[locale].title);
    await expect(provider.getByRole('link', { name: /TikTok LIVE/ })).toHaveAttribute('href', providers.tiktok);
    await expect(provider.getByRole('link', { name: /Twitch/ })).toHaveAttribute('href', providers.twitch);
    await expect(provider.getByRole('link', { name: new RegExp(providerContent[locale].sdk) })).toHaveAttribute('href', providers.sdk);
    const keys = provider.getByRole('link');
    await expect(keys).toHaveCount(3);
    await expect(provider.getByRole('button')).toHaveCount(0);
    for (const key of await keys.all()) {
      const box = await key.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(321);
    }
    await keys.first().focus();
    await page.keyboard.press('Tab');
    await expect(keys.nth(1)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(keys.nth(2)).toBeFocused();
    await expect(page.locator('[data-fact="missing"] dd')).toContainText('Termux');
    await expect(page.locator('.provider-key.expansion')).toContainText('Provider SDK');
    const origin = new URL(page.url()).origin;
    const links = await page.locator('main a').evaluateAll((nodes) => nodes.map((node) => (node as HTMLAnchorElement).href));
    const guides = [...new Set(links.filter((link) => link.startsWith(origin) && !link.includes('#')))];
    expect(guides.length).toBeGreaterThan(10);
    for (const guide of guides) {
      const response = await page.request.get(guide);
      expect(response.status(), guide).toBe(200);
    }
    const wide = await page.evaluate(() => [...document.querySelectorAll('main *')]
      .filter((node) => node.getBoundingClientRect().right > innerWidth + 1 && !node.closest('[aria-hidden="true"], .heap'))
      .map((node) => node.className || node.tagName));
    expect(wide).toEqual([]);
  });
}


test('switching provider focus restarts its meter animation without new controls', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('landing/en/');
  const provider = page.locator('#providers');
  const tiktok = provider.getByRole('link', { name: /TikTok LIVE/ });
  const twitch = provider.getByRole('link', { name: /Twitch/ });
  const bar = provider.locator('.output-meter i').first();
  await tiktok.focus();
  await expect.poll(() => bar.evaluate(el => getComputedStyle(el).animationName)).toContain('meter-response-tiktok');
  await page.keyboard.press('Tab');
  await expect(twitch).toBeFocused();
  await expect.poll(() => bar.evaluate(el => getComputedStyle(el).animationName)).toContain('meter-response-twitch');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => bar.evaluate(el => getComputedStyle(el).animationName)).toBe('none');
});

test.describe('shared landing audio', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('header and bench share mute, and explicit interactions play effects', async ({ page }) => {
    await page.addInitScript(() => {
      let decoded = 0;
      const decode = AudioContext.prototype.decodeAudioData;
      AudioContext.prototype.decodeAudioData = async function (...args: Parameters<AudioContext['decodeAudioData']>) {
        const buffer = await decode.apply(this, args);
        document.documentElement.dataset.audioDecoded = String(++decoded);
        return buffer;
      };
      let starts = 0;
      const original = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args: Parameters<AudioBufferSourceNode['start']>) {
        original.apply(this, args);
        if (this.buffer?.duration) document.documentElement.dataset.audioStarts = String(++starts);
      };
    });
    await page.goto('landing/es/');
    const header = page.locator('.landing-sound-toggle');
    const bench = page.locator('.bench-sound');
    const hero = page.locator('.alert-replay');
    const count = async () => Number(await page.locator('html').getAttribute('data-audio-starts'));
    await hero.tap();
    expect(await count()).toBe(0);
    await header.tap();
    await expect(header).toHaveAttribute('aria-pressed', 'true');
    await expect(bench).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-audio-decoded', '25');
    await hero.tap();
    await expect.poll(count).toBe(1);
    await page.locator('.sample-scene').tap();
    await expect.poll(count).toBe(2);
    await page.locator('#cartridge-minecraft').tap();
    await expect.poll(count).toBe(3);
    await bench.tap();
    await expect(header).toHaveAttribute('aria-pressed', 'false');
    await hero.tap();
    expect(await count()).toBe(3);
  });
});

for (const width of [320, 390, 540]) {
  test(`mobile points at ${width}px keep ten full stacks below the score`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('landing/es/');
    const section = page.locator('.point-example');
    await section.locator('input[type=range]').first().fill('10');
    await expect(section.locator('output')).toHaveText('100 puntos');
    const layout = await section.evaluate(el => {
      const score = el.querySelector('.score')!.getBoundingClientRect();
      const stage = el.querySelector('.coins-stage')!.getBoundingClientRect();
      const stacks = [...el.querySelectorAll('.flat-stacks i')].map(node => node.getBoundingClientRect());
      const section = el.getBoundingClientRect();
      return { separated: score.bottom <= stage.top, fits: stacks.every(stack => stack.top - 11 >= stage.top && stack.bottom <= stage.bottom && stack.left >= stage.left && stack.right <= stage.right),
        contained: stage.left >= section.left && stage.right <= section.right,
        count: el.querySelectorAll('.flat-stacks i').length };
    });
    expect(layout).toEqual({ separated: true, fits: true, contained: true, count: 10 });
  });
}

test('scroll bursts reuse geometry without remeasuring each story step', async ({ page }) => {
  await page.addInitScript(() => {
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      if (this.classList.contains('story-step')) {
        const { dataset } = document.documentElement;
        dataset.storyReads = String(Number(dataset.storyReads ?? 0) + 1);
      }
      return original.call(this);
    };
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('landing/es/');
  await expect(page.locator('.story-still')).toHaveCount(STORY_STEPS);
  await page.locator('.story-step').nth(2).scrollIntoViewIfNeeded();
  const reads = await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const before = Number(document.documentElement.dataset.storyReads ?? 0);
    for (let i = 0; i < 40; i++) window.dispatchEvent(new Event('scroll'));
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return Number(document.documentElement.dataset.storyReads ?? 0) - before;
  });
  expect(reads).toBeLessThan(STORY_STEPS * 2);
  await expect(page.locator('.story-step[data-active]')).toHaveCount(1);
});

test('one slow or failed optional audio clip does not block mobile opt-in or revive stale cues', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let releaseClip!: () => void;
  const held = new Promise<void>(resolve => { releaseClip = resolve; });
  let requested = false;
  await page.route('**/tiktools-cartridge-*.mp3', async route => { requested = true; await held; await route.abort(); });
  await page.addInitScript(() => {
    let starts = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args: Parameters<AudioBufferSourceNode['start']>) {
      start.apply(this, args);
      document.documentElement.dataset.starts = String(++starts);
    };
    const context = AudioContext.prototype;
    const decode = context.decodeAudioData;
    let decoded = 0;
    context.decodeAudioData = async function (...args: Parameters<AudioContext['decodeAudioData']>) {
      const buffer = await decode.apply(this, args);
      document.documentElement.dataset.decoded = String(++decoded);
      return buffer;
    };
  });
  await page.goto('landing/es/');
  const toggle = page.locator('.landing-sound-toggle');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true', { timeout: 1500 });
  await expect(page.locator('html')).toHaveAttribute('data-decoded', '24');
  await expect.poll(() => requested).toBe(true);
  await page.locator('#cartridge-minecraft').click();
  await expect(page.locator('#cartridge-minecraft')).toHaveAttribute('aria-selected', 'true');
  expect(Number(await page.locator('html').getAttribute('data-starts'))).toBe(0);
  const failed = page.waitForEvent('requestfailed', request => request.url().includes('tiktools-cartridge-'));
  releaseClip();
  await failed;
  expect(Number(await page.locator('html').getAttribute('data-starts'))).toBe(0);
  await page.locator('.alert-replay').click();
  await expect(page.locator('html')).toHaveAttribute('data-starts', '1');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await page.locator('.alert-replay').click();
  await expect(page.locator('html')).toHaveAttribute('data-starts', '1');
});

test('flat points plays one voice for each newly visible coin and none for removals', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    let starts = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args: Parameters<AudioBufferSourceNode['start']>) {
      start.apply(this, args);
      document.documentElement.dataset.starts = String(++starts);
    };
    let decoded = 0;
    const decode = AudioContext.prototype.decodeAudioData;
    AudioContext.prototype.decodeAudioData = async function (...args: Parameters<AudioContext['decodeAudioData']>) {
      const buffer = await decode.apply(this, args);
      document.documentElement.dataset.decoded = String(++decoded);
      return buffer;
    };
  });
  await page.goto('landing/es/');
  await expect(page.locator('.flat-stacks')).toBeVisible();
  await page.locator('.landing-sound-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-decoded', '25');
  const rate = page.locator('.point-example input').first();
  await rate.fill('3');
  await expect(page.locator('.point-example output')).toHaveText('30 puntos');
  await expect(page.locator('html')).toHaveAttribute('data-starts', '10');
  await rate.fill('2');
  await expect(page.locator('html')).toHaveAttribute('data-starts', '10');
});
test('mobile live story plays mechanical cues on actual scroll motion', async ({ page }) => {
  test.slow();
  await pretendGraphicsCard(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    let starts = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args: Parameters<AudioBufferSourceNode['start']>) {
      start.apply(this, args);
      if (this.buffer && this.buffer.duration < .5) document.documentElement.dataset.mechanicalStarts = String(++starts);
    };
    let decoded = 0;
    const decode = AudioContext.prototype.decodeAudioData;
    AudioContext.prototype.decodeAudioData = async function (...args: Parameters<AudioContext['decodeAudioData']>) {
      const buffer = await decode.apply(this, args);
      document.documentElement.dataset.decoded = String(++decoded);
      return buffer;
    };
  });
  await page.goto('landing/es/');
  await expect(page.locator('.story')).toHaveAttribute('data-mode', 'live');
  await page.locator('.landing-sound-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-decoded', '25');
  await page.locator('.story-step').first().scrollIntoViewIfNeeded();
  await expect.poll(() => paintedShare(page, '.story-stage canvas'), { timeout: SOFTWARE_RENDER_TIMEOUT }).toBeGreaterThan(MIN_PAINTED_SHARE);
  const count = async () => Number(await page.locator('html').getAttribute('data-mechanical-starts'));
  // Wait for the first movement to finish, then require a new cue.
  await expect.poll(async () => { const before = await count(); await page.waitForTimeout(500); return (await count()) === before; }, { timeout: 10000 }).toBe(true);
  const before = await count();
  await page.locator('.story-step').nth(2).scrollIntoViewIfNeeded();
  await expect.poll(count).toBeGreaterThan(before);
});


test('a late cartridge decode after mute never starts its earlier cue', async ({ page }) => {
  let releaseClip!: () => void;
  const held = new Promise<void>(resolve => { releaseClip = resolve; });
  await page.route('**/tiktools-cartridge-*.mp3', async route => { await held; await route.continue(); });
  await page.addInitScript(() => {
    let starts = 0, decoded = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args: Parameters<AudioBufferSourceNode['start']>) {
      start.apply(this, args);
      document.documentElement.dataset.starts = String(++starts);
    };
    const decode = AudioContext.prototype.decodeAudioData;
    AudioContext.prototype.decodeAudioData = async function (...args: Parameters<AudioContext['decodeAudioData']>) {
      const buffer = await decode.apply(this, args);
      document.documentElement.dataset.decoded = String(++decoded);
      return buffer;
    };
  });
  await page.goto('landing/es/');
  const toggle = page.locator('.landing-sound-toggle');
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-decoded', '24');
  await page.locator('#cartridge-minecraft').click();
  expect(Number(await page.locator('html').getAttribute('data-starts'))).toBe(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  releaseClip();
  await expect(page.locator('html')).toHaveAttribute('data-decoded', '25');
  expect(Number(await page.locator('html').getAttribute('data-starts'))).toBe(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#cartridge-hotkeys').click();
  await expect(page.locator('html')).toHaveAttribute('data-starts', '1');
});

test('cabinet pause and shared-clip playback do not stop story audio', async ({ page }) => {
  // Simulate only the iframe's acknowledged state via the real parent bridge.
  // Audio starts/stops remain real Web Audio calls, scheduled later to avoid
  // depending on clip duration or wall-clock timing of browser actions.
  await page.route('**/demo/?**', route => route.fulfill({ contentType: 'text/html', body: `<script>
    const instance = new URLSearchParams(location.search).get('instance');
    let paused = true, step = 0;
    const report = () => parent.postMessage({ type: 'tiktools.demo.state', instance, ready: true, paused, busy: false, events: 0, status: paused ? 'paused' : 'playing', connectionCase: 'normal', showcase: { step, count: 4, paused, done: false } }, location.origin);
    addEventListener('message', event => { if (event.source !== parent || event.origin !== location.origin || event.data.instance !== instance) return;
      if (event.data.action === 'showcase-play') paused = false;
      if (event.data.action === 'showcase-pause') paused = true;
      if (event.data.action === 'showcase-goto') step = event.data.value;
      report();
    });
    report();
  </script>` }));
  await page.addInitScript(() => {
    const sources = new Map<AudioBufferSourceNode, number>();
    let started = 0, decoded = 0;
    const stopped: number[] = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args: Parameters<AudioBufferSourceNode['start']>) {
      start.call(this, (args[0] ?? this.context.currentTime) + 60);
      sources.set(this, ++started);
      document.documentElement.dataset.starts = String(started);
    };
    const stop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.stop = function (...args: Parameters<AudioBufferSourceNode['stop']>) {
      stop.apply(this, args);
      const id = sources.get(this);
      if (id !== undefined) { stopped.push(id); document.documentElement.dataset.stopped = JSON.stringify(stopped); }
    };
    const decode = AudioContext.prototype.decodeAudioData;
    AudioContext.prototype.decodeAudioData = async function (...args: Parameters<AudioContext['decodeAudioData']>) {
      const buffer = await decode.apply(this, args);
      document.documentElement.dataset.decoded = String(++decoded);
      return buffer;
    };
  });
  await page.goto('landing/es/');
  const sound = page.locator('.landing-sound-toggle');
  await sound.click();
  await expect(page.locator('html')).toHaveAttribute('data-decoded', '25');
  const toggle = page.locator('#demo .landing-stage__toggle');
  const starts = async () => Number(await page.locator('html').getAttribute('data-starts'));
  const stopped = async () => JSON.parse(await page.locator('html').getAttribute('data-stopped') ?? '[]') as number[];
  await toggle.scrollIntoViewIfNeeded();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(await starts()).toBe(0); // the first paused snapshot is not a transition
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(starts).toBe(1); // cabinet motor
  await page.locator('.bench input[name=event][value=follow]').check();
  await expect.poll(starts).toBe(2); // story wood
  await page.locator('#demo .landing-stage__step').nth(1).click();
  await expect.poll(starts).toBe(4); // cabinet wood and detent
  expect(await stopped()).not.toContain(2); // identical URL, different scene
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(starts).toBe(5);
  expect(await stopped()).toEqual(expect.arrayContaining([1, 3, 4]));
  expect(await stopped()).not.toContain(2);
  await sound.click();
  expect(await stopped()).toEqual(expect.arrayContaining([2, 5]));
});

test.describe('mobile audio recovery', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('opted-in audio recovers after the browser suspends the context', async ({ page }) => {
    await page.addInitScript(() => {
      const resume = AudioContext.prototype.resume;
      AudioContext.prototype.resume = function () {
        Object.assign(window, { landingAudio: this });
        return resume.call(this);
      };
      let decoded = 0;
      const decode = AudioContext.prototype.decodeAudioData;
      AudioContext.prototype.decodeAudioData = async function (...args: Parameters<AudioContext['decodeAudioData']>) {
        const buffer = await decode.apply(this, args);
        document.documentElement.dataset.decoded = String(++decoded);
        return buffer;
      };
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (when = 0) {
        start.call(this, when);
        document.documentElement.dataset.played = this.context.state;
      };
    });
    await page.goto('landing/es/');
    const toggle = page.locator('.landing-sound-toggle');
    await toggle.tap();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-decoded', '25');
    const state = () => page.evaluate(() => (window as unknown as { landingAudio: AudioContext }).landingAudio.state);
    await page.evaluate(() => (window as unknown as { landingAudio: AudioContext }).landingAudio.suspend());
    await expect.poll(state).toBe('suspended');
    await page.locator('.points-copy h2').tap();
    await expect.poll(state).toBe('running');
    await page.locator('.alert-replay').click();
    await expect(page.locator('html')).toHaveAttribute('data-played', 'running');
  });
});

test('the story repaints on re-entry when strict WebGL 2 is rejected', async ({ page }) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, options?: WebGLContextAttributes) {
      if (kind === 'webgl2' && options?.failIfMajorPerformanceCaveat) return null;
      return original.call(this, kind, options);
    } as typeof original;
  });
  await page.goto('landing/en/');
  const canvas = '.story-stage canvas';
  for (const step of [1, 3]) {
    await page.locator('.story-step').nth(step).scrollIntoViewIfNeeded();
    await expect.poll(() => paintedShare(page, canvas), { timeout: SOFTWARE_RENDER_TIMEOUT }).toBeGreaterThan(MIN_PAINTED_SHARE);
    expect(await page.locator(canvas).evaluate(el => (el as HTMLCanvasElement).width)).toBeLessThanOrEqual(800);
    await page.locator('.points-sample').scrollIntoViewIfNeeded();
    await expect(page.locator(canvas)).toHaveAttribute('width', '1');
  }
});

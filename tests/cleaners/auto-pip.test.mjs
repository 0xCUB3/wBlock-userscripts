import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webkit, devices } from 'playwright';

const source = readFileSync(new URL('../../packages/tube-cleaner/dist/tube-cleaner.user.js', import.meta.url), 'utf8');
const playerCleanerSource = readFileSync(new URL('../../packages/player-cleaner/dist/player-cleaner.user.js', import.meta.url), 'utf8');
const browser = await webkit.launch();
try {
  for (const device of [null, devices['iPhone 13']]) {
    // On iPhone, background resume keeps playback going instead of hide-time
    // PiP when Background Playback is on (tests/cleaners/background-resume.test.mjs
    // covers its fallback); turning Background Playback off lets hide-time PiP
    // follow the Picture in Picture toggle directly.
    for (const config of [
      { name: 'app disabled', app: false, expected: false },
      { name: 'site disabled', app: true, site: '0', expected: false },
      { name: 'app overrides site', app: false, site: '1', expected: false },
      { name: 'enabled', app: true, expected: !device },
      { name: 'default', expected: !device },
      { name: 'background playback disabled', background: false, expected: true },
      { name: 'both disabled', app: false, background: false, expected: false },
    ]) {
      const context = await browser.newContext(device || {});
      await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body:
        '<!doctype html><div id="movie_player"><video playsinline></video></div>' }));
      await context.addInitScript(({ app, site, background }) => {
        window.__wblockTubeCleanerFeatures = { pictureInPicture: app, backgroundPlayback: background };
        if (site !== undefined) localStorage.setItem('wblock.tubeCleaner.autoPiP', site);
        // WebKit's YouTube caption bridge expects the site's player API.
        HTMLElement.prototype.getOption = () => [];
        HTMLElement.prototype.isSubtitlesOn = () => false;
        HTMLElement.prototype.setOption = () => {};
        HTMLElement.prototype.loadModule = () => {};
        window.nativeHidden = false;
        Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => window.nativeHidden });
      }, config);
      await context.addInitScript({ content: source });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto('https://music.youtube.com/watch?v=test');
      await page.waitForFunction(() => window.__wblockTubeDebug?.music.state().video);
      const state = await page.evaluate(() => {
        const video = document.querySelector('video');
        Object.defineProperty(video, 'paused', { configurable: true, get: () => false });
        Object.defineProperty(video, 'ended', { configurable: true, get: () => false });
        video.webkitSupportsPresentationMode = () => true;
        video.webkitPresentationMode = 'inline';
        let requests = 0;
        video.webkitSetPresentationMode = mode => { video.webkitPresentationMode = mode; requests++; };
        window.dispatchEvent(new Event('blur'));
        const blurRequests = requests;
        video.webkitPresentationMode = 'inline';
        requests = 0;
        window.nativeHidden = true;
        document.dispatchEvent(new Event('visibilitychange'));
        return { blurRequests, hiddenRequests: requests, backgroundPlayback: document.hidden === false };
      });
      const label = `${device ? 'iPhone' : 'desktop'} ${config.name}`;
      assert.equal(state.hiddenRequests, config.expected ? 1 : 0, `${label}: tab hiding`);
      assert.equal(state.blurRequests, device && config.expected ? 1 : 0, `${label}: blur`);
      assert.equal(state.backgroundPlayback, config.background !== false, `${label}: background playback`);
      assert.deepEqual(errors, [], `${label}: page errors`);
      console.log(`PASS ${label}`);
      await context.close();
    }
  }

  // On iOS/iPadOS, turning Automatic Picture in Picture off must still block
  // hide-time PiP even if Background Playback's play() resume is refused.
  {
    const context = await browser.newContext(devices['iPhone 13']);
    await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body:
      '<!doctype html><div id="movie_player"><video playsinline></video></div>' }));
    await context.addInitScript(() => {
      window.__wblockTubeCleanerFeatures = { pictureInPicture: false, backgroundPlayback: true };
      HTMLElement.prototype.getOption = () => [];
      HTMLElement.prototype.isSubtitlesOn = () => false;
      HTMLElement.prototype.setOption = () => {};
      HTMLElement.prototype.loadModule = () => {};
      window.nativeHidden = false;
      Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => window.nativeHidden });
    });
    await context.addInitScript({ content: source });
    const page = await context.newPage();
    await page.goto('https://music.youtube.com/watch?v=test');
    await page.waitForFunction(() => window.__wblockTubeDebug?.music.state().video);
    const pipRequests = await page.evaluate(async () => {
      const video = document.querySelector('video');
      let paused = false, requests = 0;
      Object.defineProperty(video, 'paused', { configurable: true, get: () => paused });
      Object.defineProperty(video, 'ended', { configurable: true, get: () => false });
      video.play = () => Promise.reject(new DOMException('refused', 'NotAllowedError'));
      video.webkitSupportsPresentationMode = () => true;
      video.webkitPresentationMode = 'inline';
      video.webkitSetPresentationMode = mode => { video.webkitPresentationMode = mode; if (mode === 'picture-in-picture') requests++; };
      // Trigger a refused background resume, then hide again while playing.
      window.nativeHidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      paused = true;
      video.dispatchEvent(new Event('pause'));
      await new Promise(r => setTimeout(r, 50));
      window.nativeHidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      paused = false;
      window.nativeHidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      return requests;
    });
    assert.equal(pipRequests, 0, 'iPhone app disabled stays off after refused background resume');
    console.log('PASS iPhone app disabled stays off after refused background resume');
    await context.close();
  }

  // Live feature toggle via the injected script element updates auto-PiP
  // immediately on an already-open tab without reloading.
  {
    const context = await browser.newContext();
    await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body:
      '<!doctype html><div id="movie_player"><video playsinline></video></div>' }));
    const page = await context.newPage();
    await page.goto('https://music.youtube.com/watch?v=live');
    await page.evaluate((scriptSource) => {
      HTMLElement.prototype.getOption = () => [];
      HTMLElement.prototype.isSubtitlesOn = () => false;
      HTMLElement.prototype.setOption = () => {};
      HTMLElement.prototype.loadModule = () => {};
      window.nativeHidden = false;
      Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => window.nativeHidden });
      window.__wblockTubeCleanerFeatures = { pictureInPicture: true, backgroundPlayback: true };
      const el = document.createElement('script');
      el.textContent = scriptSource;
      window.__bridgeEl = el;
      document.head.appendChild(el);
      el.remove();
    }, source);
    await page.waitForFunction(() => window.__wblockTubeDebug?.music.state().video);
    const live = await page.evaluate(() => {
      const video = document.querySelector('video');
      Object.defineProperty(video, 'paused', { configurable: true, get: () => false });
      Object.defineProperty(video, 'ended', { configurable: true, get: () => false });
      video.webkitSupportsPresentationMode = () => true;
      video.webkitPresentationMode = 'inline';
      let requests = 0;
      video.webkitSetPresentationMode = mode => { video.webkitPresentationMode = mode; if (mode === 'picture-in-picture') requests++; };
      const hideAndShow = () => {
        const before = requests;
        window.nativeHidden = true;
        document.dispatchEvent(new Event('visibilitychange'));
        window.nativeHidden = false;
        document.dispatchEvent(new Event('visibilitychange'));
        video.webkitPresentationMode = 'inline';
        return requests - before;
      };
      const initial = hideAndShow();
      window.__bridgeEl.dispatchEvent(new CustomEvent('wblock-features-update', {
        detail: JSON.stringify({ pictureInPicture: false })
      }));
      const afterOff = hideAndShow();
      window.__bridgeEl.dispatchEvent(new CustomEvent('wblock-features-update', {
        detail: JSON.stringify({ pictureInPicture: true })
      }));
      const afterOn = hideAndShow();
      return { initial, afterOff, afterOn };
    });
    assert.deepEqual(live, { initial: 1, afterOff: 0, afterOn: 1 }, 'desktop live feature toggle updates auto-PiP without reload');
    console.log('PASS desktop live feature toggle updates auto-PiP without reload');
    await context.close();
  }

  // Tube Cleaner hides the inline ::-webkit-media-text-track-container during PiP
  // via transform (which WebKit's TextTrackRepresentation ignores via AppliedTransform)
  // even when Automatic Picture in Picture is disabled (#21).
  {
    const context = await browser.newContext(devices['iPhone 13']);
    await context.route('**/*', route => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><div id="movie_player" class="html5-video-player"><div class="html5-video-container"><video playsinline></video></div></div>'
    }));
    await context.addInitScript(() => {
      window.__wblockTubeCleanerFeatures = { pictureInPicture: false };
      HTMLElement.prototype.getOption = () => [];
      HTMLElement.prototype.isSubtitlesOn = () => false;
      HTMLElement.prototype.setOption = () => {};
      HTMLElement.prototype.loadModule = () => {};
    });
    await context.addInitScript({ content: source });
    const page = await context.newPage();
    await page.goto('https://m.youtube.com/watch?v=pipsubs');
    await page.waitForFunction(() => document.querySelector('#movie_player.wblock-tc-native video'));
    const tc = await page.evaluate(() => {
      const video = document.querySelector('#movie_player video');
      const css = document.getElementById('wblock-tc-style')?.textContent || '';
      const before = video.classList.contains('wblock-tc-pip');
      Object.defineProperty(video, 'webkitPresentationMode', { configurable: true, writable: true, value: 'picture-in-picture' });
      video.dispatchEvent(new Event('webkitpresentationmodechanged'));
      const during = video.classList.contains('wblock-tc-pip');
      video.webkitPresentationMode = 'inline';
      video.dispatchEvent(new Event('webkitpresentationmodechanged'));
      const after = video.classList.contains('wblock-tc-pip');
      return {
        hasRule: /video\.wblock-tc-pip::-webkit-media-text-track-container\s*\{\s*transform:\s*translateY\(-99999px\)\s*!important;?\s*\}/.test(css),
        before, during, after
      };
    });
    assert.deepEqual(tc, { hasRule: true, before: false, during: true, after: false }, 'Tube Cleaner toggles wblock-tc-pip for inline subtitle hiding in PiP');
    console.log('PASS Tube Cleaner hides inline text-track container during PiP');
    await context.close();
  }

  // Player Cleaner mirrors the same PiP inline subtitle hiding attribute (#21).
  {
    const context = await browser.newContext(devices['iPhone 13']);
    await context.route('**/*', route => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><div class="video-js" style="position:relative;width:360px;height:200px"><video playsinline src="https://example.com/v.mp4" style="width:360px;height:200px"></video></div>'
    }));
    await context.addInitScript({ content: playerCleanerSource });
    const page = await context.newPage();
    await page.goto('https://example.com/watch');
    await page.waitForFunction(() => document.querySelector('video[data-wblock-player-cleaner="1"]'));
    const pc = await page.evaluate(() => {
      const video = document.querySelector('video');
      const css = document.getElementById('wblock-pc-hide')?.textContent || '';
      const before = video.hasAttribute('data-wblock-pc-pip');
      Object.defineProperty(video, 'webkitPresentationMode', { configurable: true, writable: true, value: 'picture-in-picture' });
      video.dispatchEvent(new Event('webkitpresentationmodechanged'));
      const during = video.hasAttribute('data-wblock-pc-pip');
      video.webkitPresentationMode = 'inline';
      video.dispatchEvent(new Event('webkitpresentationmodechanged'));
      const after = video.hasAttribute('data-wblock-pc-pip');
      return {
        hasRule: /video\[data-wblock-pc-pip\]::-webkit-media-text-track-container\{transform:translateY\(-99999px\)!important\}/.test(css),
        before, during, after
      };
    });
    assert.deepEqual(pc, { hasRule: true, before: false, during: true, after: false }, 'Player Cleaner toggles data-wblock-pc-pip for inline subtitle hiding in PiP');
    console.log('PASS Player Cleaner hides inline text-track container during PiP');
    await context.close();
  }
} finally {
  await browser.close();
}

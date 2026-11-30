// Aspect-mode players (JWPlayer `.jw-aspect` on IMDb inline trailers,
// Flowplayer `.fp-ratio`, padding-top shims) use an empty static div to give
// the container its height while the video is `position: absolute; inset: 0`,
// and JWPlayer's stylesheet hides Safari's native controls via
// `::-webkit-media-controls* { display: none }`. Hiding the spacer collapses
// the player to 0px tall, and leaving those pseudo-element rules un-reverted
// hides iOS Safari's native controls completely. Runs on real media in WebKit,
// desktop and iPhone.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webkit, devices } from 'playwright';

const script = readFileSync(new URL('../../packages/player-cleaner/dist/player-cleaner.user.js', import.meta.url), 'utf8');
const media = readFileSync(new URL('./media/sound.mp4', import.meta.url));
const fixture = `<!doctype html><html><head><meta name="viewport" content="width=device-width">
<style>
  body { margin: 0; }
  .slate { width: 100%; max-width: 720px; }
  .jwplayer { position: relative; width: 100%; height: auto; overflow: hidden; }
  .jw-aspect { padding-top: 56.25%; }
  .jw-wrapper { position: absolute; inset: 0; }
  .jw-media { position: absolute; inset: 0; }
  .jw-video { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .jw-controls { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.4); }
  .jwplayer video::-webkit-media-controls { display: none; justify-content: flex-start; }
  .jwplayer video::-webkit-media-controls-panel-container { display: none; }
  .jwplayer .jw-media video::-webkit-media-controls-start-playback-button { display: none; }
</style></head><body>
<div class="slate">
  <div class="jwplayer jw-flag-aspect-mode" id="player">
    <div class="jw-aspect jw-reset" id="outer-spacer"></div>
    <div class="jw-wrapper jw-reset">
      <div class="jw-aspect jw-reset" id="inner-spacer"></div>
      <div class="jw-media jw-reset">
        <video class="jw-video jw-reset" id="vid" src="/sound.mp4" preload="auto" muted playsinline></video>
      </div>
      <div class="jw-controls jw-reset" id="chrome"><button>Play</button></div>
    </div>
  </div>
</div>
<div id="shadow-host"></div>
<script>
  const host = document.getElementById('shadow-host');
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<style>.media-player{position:relative;width:320px;height:180px}video{width:100%;height:100%}video::-webkit-media-controls{display:none}</style>' +
    '<div class="media-player"><video id="svid" src="/sound.mp4" preload="auto" muted playsinline></video></div>';
</script>
</body></html>`;

const browser = await webkit.launch();
try {
  for (const [label, device] of [['desktop', {}], ['iPhone', devices['iPhone 13']]]) {
    const context = await browser.newContext(device);
    await context.addInitScript({ content: script });
    await context.route('**/*', route => new URL(route.request().url()).pathname === '/sound.mp4'
      ? route.fulfill({ contentType: 'video/mp4', body: media })
      : route.fulfill({ contentType: 'text/html', body: fixture }));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('https://fixture.test/');
    await page.waitForSelector('#vid[data-wblock-player-cleaner]', { state: 'attached' });
    await page.waitForFunction(() => document.getElementById('vid').readyState >= 2);
    await page.waitForTimeout(300);

    const state = await page.evaluate(() => {
      const player = document.getElementById('player');
      const vid = document.getElementById('vid');
      const outerSpacer = document.getElementById('outer-spacer');
      const innerSpacer = document.getElementById('inner-spacer');
      const chrome = document.getElementById('chrome');
      const pr = player.getBoundingClientRect();
      const vr = vid.getBoundingClientRect();
      const readRevertRules = root => {
        const st = root.getElementById('wblock-pc-hide');
        if (!st || !st.sheet) return [];
        return [...st.sheet.cssRules].map(r => ({
          selector: r.selectorText || '',
          display: r.style ? r.style.getPropertyValue('display') : '',
          displayPriority: r.style ? r.style.getPropertyPriority('display') : '',
          justify: r.style ? r.style.getPropertyValue('justify-content') : ''
        }));
      };
      const shadow = document.getElementById('shadow-host').shadowRoot;
      return {
        playerHeight: Math.round(pr.height),
        videoHeight: Math.round(vr.height),
        videoWidth: Math.round(vr.width),
        outerHidden: outerSpacer.hasAttribute('data-wblock-pc-hidden'),
        innerHidden: innerSpacer.hasAttribute('data-wblock-pc-hidden'),
        chromeHidden: chrome.hasAttribute('data-wblock-pc-hidden'),
        controls: vid.controls,
        docRules: readRevertRules(document),
        shadowEnhanced: !!shadow.getElementById('svid')._wblockEnhanced,
        shadowRules: readRevertRules(shadow)
      };
    });

    assert.equal(state.outerHidden, false, `${label}: outer .jw-aspect spacer stays unhidden`);
    assert.equal(state.innerHidden, false, `${label}: inner .jw-aspect spacer stays unhidden`);
    assert.equal(state.chromeHidden, true, `${label}: player chrome overlay is still hidden`);
    assert.equal(state.controls, true, `${label}: native controls enabled`);
    assert.ok(state.playerHeight >= 180, `${label}: player keeps aspect height (got ${state.playerHeight}px)`);
    assert.ok(state.videoHeight >= 180, `${label}: video keeps aspect height (got ${state.videoHeight}px)`);

    for (const [scopeLabel, rules] of [['document', state.docRules], ['shadowRoot', state.shadowRules]]) {
      for (const pseudo of [
        '::-webkit-media-controls',
        '::-webkit-media-controls-enclosure',
        '::-webkit-media-controls-panel',
        '::-webkit-media-controls-panel-container',
        '::-webkit-media-controls-start-playback-button'
      ]) {
        const match = rules.find(r => r.selector.includes('[data-wblock-player-cleaner]') && r.selector.endsWith(pseudo));
        assert.ok(match, `${label} (${scopeLabel}): parsed CSS rule restores ${pseudo}`);
        assert.equal(match.display, 'revert', `${label} (${scopeLabel}): ${pseudo} reverts display instead of forcing flex/block`);
        assert.equal(match.displayPriority, 'important', `${label} (${scopeLabel}): ${pseudo} revert is !important`);
        assert.equal(match.justify, 'revert', `${label} (${scopeLabel}): ${pseudo} reverts justify-content`);
      }
    }
    assert.equal(state.shadowEnhanced, true, `${label}: shadow DOM video is enhanced`);

    if (label === 'desktop') {
      await page.mouse.move(30, state.videoHeight - 25);
      await page.mouse.click(30, state.videoHeight - 25);
      await page.waitForFunction(() => !document.getElementById('vid').paused && document.getElementById('vid').currentTime > 0.1, null, { timeout: 2000 })
        .catch(() => assert.fail('desktop: native play control must start playback with JWPlayer CSS present'));
    }

    assert.deepEqual(errors, [], `${label}: page errors`);
    console.log(`PASS ${label} aspect spacer + ::-webkit-media-controls revert (${state.videoWidth}x${state.videoHeight})`);
    await context.close();
  }
} finally {
  await browser.close();
}

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webkit } from 'playwright';

const source = readFileSync(new URL('../../packages/tube-cleaner/dist/tube-cleaner.user.js', import.meta.url), 'utf8');
const browser = await webkit.launch();
try {
  for (const hideShorts of [false, true]) {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route('**/*', route => route.fulfill({contentType: 'text/html', body: `
      <!doctype html><html lang="uk"><body>
      <ytd-guide-entry-renderer id="guide"><a title="YouTube Shorts"></a></ytd-guide-entry-renderer>
      <ytd-mini-guide-entry-renderer id="mini"><a href="/shorts/">Короткі відео</a></ytd-mini-guide-entry-renderer>
      <ytd-guide-entry-renderer id="other"><a href="/@shorts" title="My Shorts"></a></ytd-guide-entry-renderer>
      <ytd-browse><yt-tab-shape id="short" tab-title="YouTube Shorts"></yt-tab-shape>
      <yt-tab-shape id="videos" tab-title="Відео"></yt-tab-shape></ytd-browse>
      <div id="player-ads"></div>
      <div id="movie_player" class="wblock-tc-native"><div id="ad-module" class="video-ads ytp-ad-module"><div id="ad-overlay" class="ytp-ad-overlay-container"></div></div></div>
    `}));
    await page.addInitScript({content: 'const __wblockTubeCleanerFeatures = {hideShorts:' + hideShorts + '};\n' + source});
    await page.goto('https://www.youtube.com/@example/videos');
    const baitHidden = await page.evaluate(() => ['player-ads', 'ad-module']
      .filter(id => getComputedStyle(document.getElementById(id)).display === 'none'));
    assert.deepEqual(baitHidden, [], 'YouTube anti-adblock bait containers must stay un-hidden (#1267)');
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('ad-overlay')).display), 'none', 'ad overlay child stays hidden');
    const hidden = () => page.evaluate(() => [...document.querySelectorAll('body [id]')]
      .filter(el => el.id !== 'ad-overlay' && getComputedStyle(el).display === 'none').map(el => el.id));
    const expected = hideShorts ? ['guide', 'mini', 'short'] : [];
    assert.deepEqual(await hidden(), expected, 'Ukrainian navigation');
    await page.evaluate(() => {
      document.querySelector('#guide a').outerHTML = '<a title="ショート"><yt-icon><svg><path d="m13.467 1.19-8 4.7a5 5 0 00-.255 8.46"/></svg></yt-icon></a>';
      document.querySelector('ytd-browse').data = {contents: {twoColumnBrowseResultsRenderer: {tabs: [
        {tabRenderer: {title: 'ショート', endpoint: {commandMetadata: {webCommandMetadata: {url: '/@example/shorts'}}}}}
      ]}}};
      document.dispatchEvent(new Event('yt-navigate-finish'));
      document.querySelector('#short').setAttribute('tab-title', 'ショート');
    });
    assert.deepEqual(await hidden(), expected, 'translated titles after in-page navigation');
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('PASS localized Shorts sidebar and channel tabs');
} finally {
  await browser.close();
}

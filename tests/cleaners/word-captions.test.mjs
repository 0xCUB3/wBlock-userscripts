import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webkit } from 'playwright';

const source = readFileSync(new URL('../../packages/tube-cleaner/dist/tube-cleaner.user.js', import.meta.url), 'utf8');
const fixture = readFileSync(new URL('./fixture.html', import.meta.url), 'utf8');

const AUTO_VTT = [
  'WEBVTT',
  'Kind: captions',
  'Language: en',
  '',
  '00:00:00.240 --> 00:00:02.000 align:start position:0%',
  ' ',
  'sword<00:00:00.560><c> 4000</c><00:00:00.960><c> invited</c><00:00:01.360><c> me</c>',
  '',
  '00:00:02.000 --> 00:00:02.010 align:start position:0%',
  'sword 4000 invited me',
  ' ',
  '',
  '00:00:02.010 --> 00:00:04.200 align:start position:0%',
  'sword 4000 invited me',
  'Hunger<00:00:02.400><c> Games,</c><00:00:02.900><c> an</c><00:00:03.200><c> event</c>',
  '',
  '00:00:05.000 --> 00:00:07.000 align:start position:0%',
  'Manual single cue',
  '',
].join('\n');

const browser = await webkit.launch();
try {
  const context = await browser.newContext();
  await context.route('https://www.youtube.com/watch*', route =>
    route.fulfill({ contentType: 'text/html', body: fixture })
  );
  await context.addInitScript(vtt => {
    window.__wblockTubeCleanerFeatures = { captions: true, chapters: false, sponsorBlock: false, toolbar: false };
    window.ytInitialPlayerResponse = {
      videoDetails: { videoId: 'wordcap123', title: 'Word Captions Test', lengthSeconds: '60' },
      captions: {
        playerCaptionsTracklistRenderer: {
          captionTracks: [{
            baseUrl: 'https://www.youtube.com/api/timedtext?v=wordcap123&lang=en',
            languageCode: 'en',
            name: { simpleText: 'English (auto-generated)' },
            vssId: 'a.en',
          }],
        },
      },
    };
    const origCreateObjectURL = URL.createObjectURL.bind(URL);
    window.__capturedBlobs = {};
    URL.createObjectURL = function (blob) {
      const u = origCreateObjectURL(blob);
      if (blob && blob.type === 'text/vtt') {
        blob.text().then(t => { window.__capturedBlobs[u] = t; });
      }
      return u;
    };
    const origFetch = window.fetch;
    window.fetch = function (input) {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('/api/timedtext')) {
        return Promise.resolve(new Response(vtt, { status: 200, headers: { 'Content-Type': 'text/vtt' } }));
      }
      return origFetch.apply(this, arguments);
    };
  }, AUTO_VTT);
  await context.addInitScript({ content: source });

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.goto('https://www.youtube.com/watch?v=wordcap123');
  await page.waitForSelector('#movie_player video track[data-wblock-native-subtitle]', { state: 'attached' });

  const result = await page.evaluate(async () => {
    const trackEl = document.querySelector('#movie_player video track[data-wblock-native-subtitle]');
    trackEl.track.mode = 'showing';
    const deadline = Date.now() + 5000;
    while ((!trackEl.src || !trackEl.track.cues || trackEl.track.cues.length === 0) && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 50));
    }
    const rawVtt = window.__capturedBlobs[trackEl.src] || '';
    const cues = Array.from(trackEl.track.cues || []).map(c => ({
      start: Number(c.startTime.toFixed(3)),
      end: Number(c.endTime.toFixed(3)),
      text: c.text,
      align: c.align,
    }));
    return { rawVtt, cues };
  });

  assert.deepEqual(errors, [], 'no page errors');
  assert.ok(!/<\d{1,2}:\d{2}:\d{2}\.\d{3}>|<\/?c(?:\.[\w.-]*)?>/.test(result.rawVtt),
    'emitted VTT has no inline timestamp or <c> tags that Safari fullscreen dims');
  assert.ok(!/align:start|position:0%/.test(result.rawVtt), 'cue settings are stripped');

  const texts = result.cues.map(c => `${c.start}-${c.end}:${c.text}`);
  assert.deepEqual(texts, [
    '0.24-0.56:sword',
    '0.56-0.96:sword 4000',
    '0.96-1.36:sword 4000 invited',
    '1.36-2:sword 4000 invited me',
    '2-2.01:sword 4000 invited me\n ',
    '2.01-2.4:sword 4000 invited me\nHunger',
    '2.4-2.9:sword 4000 invited me\nHunger Games,',
    '2.9-3.2:sword 4000 invited me\nHunger Games, an',
    '3.2-4.2:sword 4000 invited me\nHunger Games, an event',
    '5-7:Manual single cue',
  ]);
  console.log('PASS: Tube Cleaner expands word-timed auto captions into plain sequential cues');
} finally {
  await browser.close();
}

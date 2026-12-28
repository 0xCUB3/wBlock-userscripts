// Audio track picker (wBlock #1301): shown only for multi-track videos,
// remembers a dubbed language, and falls back to the original track.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webkit, devices } from 'playwright';

const script = readFileSync(new URL('../../packages/tube-cleaner/dist/tube-cleaner.user.js', import.meta.url), 'utf8');
const fixture = readFileSync(new URL('./fixture.html', import.meta.url), 'utf8');
// Same shape as YouTube's own objects: accessor on the prototype, base64 id.
const mock = `
  class Track {
    constructor(id, name, kind) { this.id = '251;' + btoa('acont ' + kind + ' lang ' + id); this.Ub = { id, name }; }
    getLanguageInfo() { return this.Ub; }
  }
  const all = {
    en: new Track('en-US.4', 'English (US) original', 'original'),
    fr: new Track('fr.3', 'French', 'dubbed'),
    frCA: new Track('fr-CA.10', 'French (Canada)', 'dubbed'),
    frOriginal: new Track('fr.4', 'French original', 'original'),
    es: new Track('es.3', 'Spanish', 'dubbed')
  };
  document.addEventListener('DOMContentLoaded', () => {
    const player = document.getElementById('movie_player');
    const names = (new URLSearchParams(location.search).get('tracks') || '').split(',').filter(Boolean);
    window.__tracks = names.map(name => all[name]);
    let current = window.__tracks[0];
    window.__sets = [];
    player.getAvailableAudioTracks = () => window.__tracks;
    player.getAudioTrack = () => current;
    player.setAudioTrack = track => { current = track; window.__sets.push(track.Ub.id); };
  }, true);
`;
const browser = await webkit.launch();
try {
  for (const [name, options] of [['macOS', {}], ['iPhone', devices['iPhone 13']]]) {
    const page = await (await browser.newContext(options)).newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({ contentType: 'text/html', body: fixture }) : route.abort());
    await page.addInitScript(mock + script);
    await page.clock.install();
    const open = async tracks => {
      await page.goto('https://fixture.test/watch?v=FIRSTVID001&tracks=' + tracks);
      await page.waitForSelector('.wblock-tc-track-button', { state: 'attached' });
      // The fixture has no media, so stand in for the first loaded frame.
      await page.evaluate(() => document.querySelector('#movie_player video').dispatchEvent(new Event('loadeddata')));
      await page.clock.runFor(2100); // the toolbar refreshes its labels every two seconds
    };
    const state = () => page.evaluate(() => ({
      sets: window.__sets,
      saved: localStorage.getItem('wblock.tubeCleaner.audioTrack'),
      label: document.querySelector('.wblock-tc-track-button').textContent,
      shown: document.querySelector('.wblock-tc-track-button').getClientRects().length > 0
    }));
    const menu = '.wblock-tc-track-menu';
    const pick = label => page.evaluate(label => {
      document.querySelector('.wblock-tc-track-button').click();
      Array.from(document.querySelectorAll('.wblock-tc-track-menu > button'))
        .find(button => button.textContent === label).click();
    }, label);

    for (const tracks of ['', 'en']) {
      await open(tracks);
      assert.equal((await state()).shown, false, 'no picker without a choice of tracks');
    }

    await open('es,en,fr');
    assert.deepEqual((await state()).sets, ['en-US.4'], 'the original replaces an automatic dub');
    assert.equal((await state()).shown, true);
    await page.evaluate(() => document.querySelector('.wblock-tc-track-button').click());
    assert.deepEqual(await page.locator(menu + ' > button').allTextContents(), ['Spanish', 'English (US) original', 'French']);
    assert.equal(await page.locator(menu + ' > button[aria-pressed="true"]').textContent(), 'English (US) original');
    await page.evaluate(() => document.querySelector('.wblock-tc-quality-button').click());
    assert.equal(await page.locator(menu).evaluate(el => el.style.display), 'none', 'opening quality closes tracks');
    await page.evaluate(() => { document.querySelector('.wblock-tc-track-button').click(); document.body.click(); });
    assert.equal(await page.locator(menu).evaluate(el => el.style.display), 'none', 'an outside click closes tracks');

    await pick('French');
    assert.deepEqual(await state(), { sets: ['en-US.4', 'fr.3'], saved: 'fr.3', label: 'French', shown: true });

    await open('en,es,fr');
    assert.deepEqual((await state()).sets, ['fr.3'], 'the saved language applies to the next video');
    await open('en,frCA');
    assert.deepEqual((await state()).sets, ['fr-CA.10'], 'a regional track counts as the saved language');
    await open('es,en');
    assert.deepEqual((await state()).sets, ['en-US.4'], 'a missing language falls back to the original');
    assert.equal((await state()).saved, 'fr.3', 'and keeps the preference');
    await open('en,fr,frOriginal');
    await pick('French original');
    assert.equal((await state()).saved, 'fr.3', 'an original in the saved language keeps the preference');

    await open('en,fr');
    await pick('English (US) original');
    assert.equal((await state()).saved, '', 'picking the original clears the preference');
    await open('fr,en');
    assert.deepEqual((await state()).sets, ['en-US.4']);
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS: audio track picker on ' + name);
  }
} finally {
  await browser.close();
}

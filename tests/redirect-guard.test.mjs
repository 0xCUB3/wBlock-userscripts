import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webkit } from 'playwright';

const source = readFileSync(new URL('../packages/redirect-guard/dist/redirect-guard.user.js', import.meta.url), 'utf8');

const HTML = `<!doctype html><html><head><title>Origin</title></head><body>
  <a id="ext" href="https://evil.example/landing">External link</a>
  <button id="asyncPay">Pay</button>
  <div style="height: 2000px"></div>
</body></html>`;

// Harness that installs a spec-faithful window.navigation EventTarget when the
// test browser's WebKit predates Safari 26.2, and intercepts location.assign so
// we can verify Allow / Trust site without leaving the page.
const navShim = `
if (!window.navigation) {
  window.navigation = new EventTarget();
}
window.__navLog = [];
window.__fireNav = ({ url, navigationType = 'push', userInitiated = false, cancelable = true }) => {
  const ev = new Event('navigate', { cancelable });
  ev.destination = { url };
  ev.navigationType = navigationType;
  ev.userInitiated = userInitiated;
  window.navigation.dispatchEvent(ev);
  window.__navLog.push({ url, prevented: ev.defaultPrevented });
  return ev.defaultPrevented;
};
`;

const browser = await webkit.launch();
try {
  // 1. Safari < 26.2 (no window.navigation): clean no-op.
  {
    const context = await browser.newContext();
    await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body: HTML }));
    await context.addInitScript(() => {
      try { delete window.navigation; } catch {}
      try { Object.defineProperty(window, 'navigation', { configurable: true, get: () => undefined }); } catch {}
    });
    await context.addInitScript({ content: source });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('https://news.example.co.uk/article');
    const installed = await page.evaluate(() => !!window.__wblockRedirectGuardInstalled);
    assert.equal(installed, false, 'pre-26.2 Safari cleanly skips installation');
    assert.deepEqual(errors, []);
    console.log('PASS: pre-26.2 Safari without Navigation API no-ops cleanly');
    await context.close();
  }

  // 2. Safari 26.2+ Navigation API + meta refresh + domain/gesture/trust checks.
  {
    const context = await browser.newContext();
    await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body: HTML }));
    await context.addInitScript({ content: navShim });
    await context.addInitScript({ content: source });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('https://news.example.co.uk/article');

    const res = await page.evaluate(() => {
      const dbg = window.__wblockRedirectGuardDebug;
      const sameSub = window.__fireNav({ url: 'https://shop.example.co.uk/checkout' });
      const sameOrigin = window.__fireNav({ url: 'https://news.example.co.uk/page2' });
      const traversal = window.__fireNav({ url: 'https://evil.example/back', navigationType: 'traverse' });
      const userClick = window.__fireNav({ url: 'https://evil.example/clicked', userInitiated: true });

      // Scrolling and untrusted synthetic clicks must NOT arm the gesture grace.
      window.dispatchEvent(new Event('scroll'));
      document.getElementById('asyncPay').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const afterScrollAndFakeClick = window.__fireNav({ url: 'https://evil.example/ad' });
      const afterRepeat = window.__fireNav({ url: 'https://evil.example/ad' });
      const bannerPresent = !!document.querySelector('[data-wblock-redirect-guard]');
      const blockedState = dbg.state();

      // Cross-site <meta http-equiv="refresh"> is stripped and recorded.
      const meta = document.createElement('meta');
      meta.setAttribute('http-equiv', 'refresh');
      meta.setAttribute('content', '0; url=https://phish.example/login');
      document.head.appendChild(meta);

      return {
        installed: !!window.__wblockRedirectGuardInstalled,
        sameSub, sameOrigin, traversal, userClick,
        afterScrollAndFakeClick, afterRepeat,
        bannerPresent,
        blockedCount: blockedState.blockedCount,
        pendingUrl: blockedState.pendingUrl,
        multiPartSame: dbg.isSameSiteUrl('https://sub.example.co.uk/x'),
        multiPartOther: dbg.isSameSiteUrl('https://other.co.uk/x'),
      };
    });

    await page.waitForTimeout(50);
    const afterMeta = await page.evaluate(() => ({
      metaStillInDom: !!document.querySelector('meta[http-equiv="refresh"]'),
      pendingUrl: window.__wblockRedirectGuardDebug.state().pendingUrl,
    }));

    assert.equal(res.installed, true, 'installed when Navigation API exists');
    assert.equal(res.sameSub, false, 'subdomain on same registrable domain is allowed');
    assert.equal(res.sameOrigin, false, 'same-origin is allowed');
    assert.equal(res.traversal, false, 'traversal is allowed');
    assert.equal(res.userClick, false, 'user-initiated navigation is allowed');
    assert.equal(res.afterScrollAndFakeClick, true, 'scroll and untrusted click do not allow cross-site redirect');
    assert.equal(res.afterRepeat, true, 'repeating cross-site redirect stays blocked');
    assert.equal(res.bannerPresent, true, 'blocked banner is shown');
    assert.equal(res.blockedCount, 2, 'repeated redirects to same URL increment count');
    assert.equal(res.pendingUrl, 'https://evil.example/ad');
    assert.equal(res.multiPartSame, true, 'example.co.uk subdomain is same-site');
    assert.equal(res.multiPartOther, false, 'other.co.uk is cross-site');
    assert.equal(afterMeta.metaStillInDom, false, 'cross-site meta refresh is removed');
    assert.equal(afterMeta.pendingUrl, 'https://phish.example/login');

    // Trusted Playwright click arms gesture grace for async payment/OAuth hops.
    await page.click('#asyncPay');
    const afterTrustedClick = await page.evaluate(() => window.__fireNav({ url: 'https://checkout.stripe.example/pay' }));
    assert.equal(afterTrustedClick, false, 'trusted click permits immediate async cross-site redirect');

    // After gesture grace expires, unsolicited redirects are blocked again.
    await page.waitForTimeout(1600);
    const afterGraceExpired = await page.evaluate(() => window.__fireNav({ url: 'https://evil.example/timer' }));
    assert.equal(afterGraceExpired, true, 'timer redirect after gesture grace is blocked');

    // Trusting the site persists across reloads.
    await page.evaluate(() => {
      try { localStorage.setItem('wblock.redirectGuard.trusted', '1'); } catch {}
    });
    await page.reload();
    const afterReloadTrusted = await page.evaluate(() => window.__fireNav({ url: 'https://external.example/ok' }));
    assert.equal(afterReloadTrusted, false, 'trusted site persists across reload');

    assert.deepEqual(errors, []);
    console.log('PASS: Safari 26.2+ Cross-Site Redirect Protection blocks unsolicited redirects and allows legit flows');
    await context.close();
  }

  // 3. Issue #1196: initial-HTML <meta http-equiv="refresh" content="0; url=...">
  // must stay blocked in WebKit (node.remove() alone does not cancel WebKit's
  // already-scheduled NavigationScheduler redirect; window.stop() does).
  for (const [label, contentAttr, expectedDest] of [
    [
      '0-second semicolon url= redirect (kastropolites.com pattern)',
      '0; url=https://evil.pages.dev/help/?123&extra=abc',
      'https://evil.pages.dev/help/?123&extra=abc',
    ],
    [
      'comma-delimited refresh without url= prefix and semicolon in URL',
      '0, https://evil.pages.dev/go?a=1;b=2',
      'https://evil.pages.dev/go?a=1;b=2',
    ],
  ]) {
    const context = await browser.newContext();
    let leakedRequests = [];
    await context.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith('https://compromised.example')) {
        route.fulfill({
          contentType: 'text/html',
          body: `<html><head><meta http-equiv="refresh" content="${contentAttr}"></head><body><p>Origin</p></body></html>`,
        });
      } else {
        leakedRequests.push(url);
        route.fulfill({ contentType: 'text/html', body: '<html><body>EVIL</body></html>' });
      }
    });
    await context.addInitScript({ content: navShim });
    await context.addInitScript({ content: source });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('https://compromised.example/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    const metaResult = await page.evaluate(() => ({
      href: location.href,
      hasMeta: !!document.querySelector('meta[http-equiv="refresh"]'),
      hasBanner: !!document.querySelector('[data-wblock-redirect-guard]'),
      state: window.__wblockRedirectGuardDebug.state(),
    }));
    assert.equal(metaResult.href, 'https://compromised.example/', `${label}: must stay on origin`);
    assert.deepEqual(leakedRequests, [], `${label}: must not navigate to cross-site refresh target`);
    assert.equal(metaResult.hasMeta, false, `${label}: meta tag removed`);
    assert.equal(metaResult.hasBanner, true, `${label}: blocked banner shown`);
    assert.equal(metaResult.state.pendingUrl, expectedDest, `${label}: pendingUrl recorded`);
    assert.equal(metaResult.state.blockedCount, 1, `${label}: counted once without duplicates`);
    assert.deepEqual(errors, []);
    console.log(`PASS: ${label}`);
    await context.close();
  }

  // 4. Client-side outbound bounce pages (e.g. Brave Search /go/v1#<token>,
  // YouTube /redirect?html_redirect=1 app handoff) must not install redirect
  // guard, while normal SERP and watch pages remain protected.
  {
    const context = await browser.newContext();
    await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body: HTML }));
    await context.addInitScript({ content: navShim });
    await context.addInitScript({ content: source });
    const page = await context.newPage();
    for (const bounceUrl of [
      'https://search.brave.com/go/v1#Ae7ihPi-Y-BxaxsHkAHRGvFJZRhd5AEir_JE2Ew5gNz9',
      'https://www.bing.com/ck/a?u=a1aHR0cHM6Ly9leGFtcGxlLmNvbQ',
      'https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com',
      'https://html.duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com',
      'https://www.youtube.com/redirect?event=video_description&q=https%3A%2F%2Fstore.steampowered.com%2F&html_redirect=1',
      'https://m.youtube.com/redirect?q=https%3A%2F%2Fstore.steampowered.com%2F&html_redirect=1',
      'https://youtube.com/redirect?q=https%3A%2F%2Fstore.steampowered.com%2F',
      'https://t.co/fvPnva7p4Y',
    ]) {
      await page.goto(bounceUrl, { waitUntil: 'domcontentloaded' });
      const installed = await page.evaluate(() => !!window.__wblockRedirectGuardInstalled);
      assert.equal(installed, false, `bounce page skipped: ${bounceUrl}`);
    }
    for (const protectedUrl of [
      'https://search.brave.com/search?q=wikipedia',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://x.com/home',
      'https://not-t.co/fvPnva7p4Y',
    ]) {
      await page.goto(protectedUrl, { waitUntil: 'domcontentloaded' });
      const installed = await page.evaluate(() => !!window.__wblockRedirectGuardInstalled);
      assert.equal(installed, true, `normal page remains protected: ${protectedUrl}`);
    }
    console.log('PASS: outbound bounce pages (including YouTube /redirect and t.co) skip redirect guard');
    await context.close();
  }

  // 5. Blocked-redirect banner compensates for zoomed-out non-viewport pages
  // (e.g. 980px desktop layout on iOS Safari where visualViewport.scale < 1).
  {
    const context = await browser.newContext();
    await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body: HTML }));
    await context.addInitScript(() => {
      const vv = new EventTarget();
      let scale = 0.4;
      Object.defineProperty(vv, 'scale', { configurable: true, get: () => scale });
      window.__setMockScale = next => {
        scale = next;
        vv.dispatchEvent(new Event('resize'));
      };
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
    });
    await context.addInitScript({ content: navShim });
    await context.addInitScript({ content: source });
    const page = await context.newPage();
    await page.goto('https://desktop-only.example/', { waitUntil: 'domcontentloaded' });
    const scaled = await page.evaluate(() => {
      window.__fireNav({ url: 'https://evil.example/ad' });
      const host = document.querySelector('[data-wblock-redirect-guard]');
      const zoomedLeft = host ? host.style.left : '';
      window.__setMockScale(1);
      const normalLeft = host ? host.style.left : '';
      return { zoomedLeft, normalLeft };
    });
    assert.equal(scaled.zoomedLeft, '40px', 'banner margin scales inversely with visualViewport.scale (16 * 2.5)');
    assert.equal(scaled.normalLeft, '16px', 'banner margin resets when visualViewport.scale returns to 1');
    console.log('PASS: blocked-redirect banner scales up on zoomed-out viewports');
    await context.close();
  }
} finally {
  await browser.close();
}

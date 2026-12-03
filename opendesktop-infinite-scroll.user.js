// ==UserScript==
// @name         OpenDesktop Infinite Scroll
// @namespace    gridmannn
// @author       gridmannn
// @homepageURL  https://github.com/gridmannn/userscripts
// @updateURL    https://raw.githubusercontent.com/gridmannn/userscripts/main/opendesktop-infinite-scroll.user.js
// @downloadURL  https://raw.githubusercontent.com/gridmannn/userscripts/main/opendesktop-infinite-scroll.user.js
// @version      1.4
// @description  Auto-loads the next page of opendesktop.org browse results as you scroll
// @match        https://www.opendesktop.org/browse*
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  let enabled = GM_getValue('enabled', true);
  GM_registerMenuCommand((enabled ? 'Disable' : 'Enable') + ' infinite scroll', () => {
    GM_setValue('enabled', !enabled); location.reload();
  });
  if (!enabled) return;

  const CARD = '.product-browse-list-item'; // one wrapper per product
  const PAGER = 'ul.pagination';
  const TRIGGER_PX = 1200; // start loading when this close to the bottom

  let loading = false;
  let done = false;

  const nextUrl = doc => {
    const a = doc.querySelector(PAGER + ' li.active + li a[href]');
    return a ? new URL(a.getAttribute('href'), location.href).href : null;
  };
  const cardKey = c => (c.querySelector('a[href*="/p/"]') || {}).href;

  // Cards render via React, so wait for them on first load
  function waitFor(doc, sel, ms = 15000) {
    return new Promise(resolve => {
      const t0 = Date.now();
      (function poll() {
        const els = doc.querySelectorAll(sel);
        if (els.length) return resolve(els);
        if (Date.now() - t0 > ms) return resolve(null);
        setTimeout(poll, 250);
      })();
    });
  }

  // Get the next page's cards: plain fetch first, hidden iframe if the
  // HTML comes back without rendered cards (client-side rendering)
  async function getPage(url) {
    try {
      const res = await fetch(url, { credentials: 'include' });
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      const cards = doc.querySelectorAll(CARD);
      if (cards.length) return { cards: [...cards], doc };
    } catch (e) { console.warn('[OD-IS] fetch failed, trying iframe', e); }

    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:absolute;width:1200px;height:800px;left:-9999px;top:0;visibility:hidden;';
    frame.src = url;
    document.body.appendChild(frame);
    await new Promise(r => frame.addEventListener('load', r, { once: true }));
    const doc = frame.contentDocument;
    const cards = await waitFor(doc, CARD);
    await waitFor(doc, PAGER, 3000);
    const out = { cards: cards ? [...cards] : [], doc, frame };
    return out;
  }

  async function init() {
    const first = await waitFor(document, CARD);
    if (!first) { console.warn('[OD-IS] no product cards found'); return; }

    const grid = first[0].parentElement;
    const seen = new Set([...first].map(cardKey));
    const lastIdx = first[first.length - 1].querySelector('.rownum .index');
    let num = lastIdx ? parseInt(lastIdx.textContent, 10) || 0 : 0;
    let next = nextUrl(document);

    const status = document.createElement('div');
    status.style.cssText = 'text-align:center;padding:16px;opacity:.7;';
    grid.after(status);

    async function loadNext() {
      if (loading || done) return;
      if (!next) { done = true; status.textContent = '— end of results —'; return; }
      loading = true;
      status.textContent = 'Loading…';
      status.onclick = null;
      try {
        const { cards, doc, frame } = await getPage(next);
        if (!cards.length) throw new Error('no cards in next page');

        let added = 0;
        for (const c of cards) {
          const k = cardKey(c);
          if (!k || seen.has(k)) continue;
          seen.add(k);
          const row = document.importNode(c, true);
          const idx = row.querySelector('.rownum .index');
          if (idx) idx.textContent = ++num;
          grid.appendChild(row);
          added++;
        }

        const oldPager = document.querySelector(PAGER);
        const newPager = doc.querySelector(PAGER);
        if (oldPager && newPager) oldPager.replaceWith(document.importNode(newPager, true));

        history.replaceState(history.state, '', next);
        next = nextUrl(doc);
        if (frame) frame.remove();

        status.textContent = added ? '' : 'No new items';
        if (!next) { done = true; status.textContent = '— end of results —'; }
      } catch (e) {
        console.error('[OD-IS]', e);
        status.textContent = 'Load failed — click to retry';
        status.style.cursor = 'pointer';
        status.onclick = loadNext;
      }
      loading = false;
      if (!status.onclick) check();
    }

    function check() {
      const remaining = document.documentElement.scrollHeight - (window.scrollY + window.innerHeight);
      if (remaining < TRIGGER_PX) loadNext();
    }

    window.addEventListener('scroll', check, { passive: true });
    check();
  }

  init();
})();
